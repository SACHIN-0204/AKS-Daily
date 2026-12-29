const crypto = require("crypto");
const Order = require("../models/Order");
const WebhookEvent = require("../models/WebhookEvent");
const { getRazorpay } = require("../utils/razorpay");
const { confirmOnlinePayment, paymentProblem, captureIfAuthorized } = require("../utils/orderService");
const { sendOrderEmailById } = require("../utils/orderEmail");
const { notifyOrderSms } = require("../utils/notify");

const hmacHex = (secret, data) => crypto.createHmac("sha256", String(secret)).update(data).digest("hex");

// Constant-time string comparison (a normal === leaks how many characters matched)
const safeEqual = (a, b) => {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const announcePaid = (order) => {
    sendOrderEmailById(order._id, "payment-success");
    notifyOrderSms(order, "payment-success");
};

// @desc    Start an online payment for an order that already exists
// @route   POST /api/payments/order        body: { orderId }
// @access  Private (owner only)
// The amount is taken from the saved order (which the server priced), never from the browser.
const createOrder = async (req, res) => {
    try {
        const { order } = req; // ownership already checked (middleware/ownership.js)

        if (order.paymentMethod !== "Razorpay") {
            return res.status(400).json({ message: "This order is not an online payment order" });
        }
        if (order.status !== "pending" || order.paymentStatus !== "payment_pending") {
            return res.status(409).json({ message: "This order can no longer be paid. Please place a new order." });
        }

        const amount = Math.round(order.totalPrice * 100); // paise
        const respond = (rzpOrderId) =>
            res.status(200).json({
                id: rzpOrderId,
                amount,
                currency: "INR",
                keyId: process.env.RAZORPAY_KEY_ID, // the React checkout reads `keyId`
                key: process.env.RAZORPAY_KEY_ID,   // kept for older clients
                orderId: order._id,
            });

        // Retrying the same order reuses its Razorpay order instead of creating another
        if (order.razorpayOrderId) return respond(order.razorpayOrderId);

        const rzpOrder = await getRazorpay().orders.create({
            amount,
            currency: "INR",
            receipt: String(order.orderNumber || order._id),
            notes: { orderId: String(order._id) },
        });

        // Link the two orders. If a parallel request linked one first, use that one.
        const linked = await Order.findOneAndUpdate(
            { _id: order._id, razorpayOrderId: null },
            { $set: { razorpayOrderId: rzpOrder.id } },
            { new: true }
        );
        return respond(linked ? linked.razorpayOrderId : (await Order.findById(order._id)).razorpayOrderId);
    } catch (error) {
        console.error("Razorpay order creation failed:", error?.error?.description || error.message);
        res.status(500).json({ message: "Could not start the payment. Please try again." });
    }
};

// @desc    Verify the signature Razorpay returns after payment, then mark the order paid
// @route   POST /api/payments/verify       body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }
// @access  Private (owner only)
const verifyPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
        if (![razorpay_order_id, razorpay_payment_id, razorpay_signature].every((v) => typeof v === "string" && v)) {
            return res.status(400).json({ message: "Missing payment details" });
        }

        // Razorpay signs "<order_id>|<payment_id>": exactly that, with no spaces around the pipe
        const expected = hmacHex(process.env.RAZORPAY_KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
        if (!safeEqual(expected, razorpay_signature)) {
            return res.status(400).json({ message: "Payment verification failed" });
        }

        // Find OUR order through the Razorpay order id, and only if it belongs to this user
        const order = await Order.findOne({ razorpayOrderId: razorpay_order_id, user: req.user._id });
        if (!order) return res.status(404).json({ message: "No order found for this payment" });

        // Already recorded (double click, or the webhook got here first)
        if (order.paymentStatus === "paid" && order.razorpayPaymentId === razorpay_payment_id) {
            return res.status(200).json({ message: "Payment verified successfully!", order });
        }

        let payment;
        try {
            payment = await captureIfAuthorized(order, await getRazorpay().payments.fetch(razorpay_payment_id));
        } catch (error) {
            console.error(`Could not check payment ${razorpay_payment_id}:`, error?.error?.description || error.message);
            // Nothing is marked paid. The webhook or the sweep will confirm it.
            return res.status(503).json({ message: "We are still confirming your payment. Please check My Orders in a few minutes before paying again." });
        }
        const problem = paymentProblem(order, payment);
        if (problem) {
            console.error(`Order ${order._id}: payment ${razorpay_payment_id} ${problem}`);
            return res.status(409).json({ message: "We could not confirm this payment. Please contact the store before paying again." });
        }

        const result = await confirmOnlinePayment(order, razorpay_payment_id);

        if (result.outcome === "paid") {
            announcePaid(result.order);
            return res.status(200).json({ message: "Payment verified successfully!", order: result.order });
        }
        if (result.outcome === "duplicate") {
            // Same payment submitted twice (double click, retry): succeed without doing it again
            return res.status(200).json({ message: "Payment verified successfully!", order: result.order });
        }
        if (result.outcome === "refunded") {
            return res.status(409).json({
                message: "This order was cancelled before your payment completed. Your payment will be refunded by the store.",
            });
        }
        return res.status(409).json({ message: "This order has already been paid" });
    } catch (error) {
        console.error("Payment verification error:", error);
        res.status(500).json({ message: "Something went wrong. Please try again." });
    }
};

// ---------------------------------------------------------------- webhook
// The signature shows the message came from Razorpay. What we act on is still what the Razorpay API
// says NOW: a message can be old, repeated or out of order.
const ID = /^(pay|rfnd)_[A-Za-z0-9_]+$/;

const onPaid = async (paymentId) => {
    const payment = await getRazorpay().payments.fetch(paymentId);
    if (typeof payment?.order_id !== "string") return;
    const order = await Order.findOne({ razorpayOrderId: payment.order_id });
    if (!order) return;
    const problem = paymentProblem(order, payment);
    if (problem) return console.error(`Webhook: order ${order._id}, payment ${paymentId} ${problem}`);
    const result = await confirmOnlinePayment(order, payment.id);
    if (result.outcome === "paid") announcePaid(result.order);
};

// A refund sent from the Razorpay dashboard: stop treating the order as paid
const onRefund = async (paymentId, refundId) => {
    const order = await Order.findOne({ razorpayPaymentId: paymentId });
    if (!order) return;
    const payment = await getRazorpay().payments.fetch(paymentId);
    if (!(payment.amount_refunded >= Math.round(order.totalPrice * 100))) {
        return console.error(`Order ${order._id}: partial refund on ${paymentId}, please review it`);
    }
    await Order.updateOne(
        { _id: order._id, paymentStatus: { $in: ["paid", "refund_pending"] } },
        { $set: { paymentStatus: "refunded", razorpayRefundId: refundId } }
    );
};

// @route   POST /api/payments/webhook      (mounted with express.raw, BEFORE express.json)
// @access  Public, but only accepted with a valid signature
// Dashboard setup: Settings > Webhooks > URL https://<domain>/api/payments/webhook,
// events payment.captured, order.paid and refund.processed, secret = RAZORPAY_WEBHOOK_SECRET.
const webhook = async (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.get("x-razorpay-signature");
    const raw = Buffer.isBuffer(req.body) ? req.body : null;
    if (!secret || !signature || !raw || !safeEqual(hmacHex(secret, raw), signature)) {
        return res.status(400).json({ message: "Invalid signature" });
    }

    let event;
    try {
        event = JSON.parse(raw.toString("utf8"));
    } catch {
        return res.status(400).json({ message: "Invalid body" });
    }

    try {
        const eventKey = crypto.createHash("sha256").update(raw).digest("hex");
        if (await WebhookEvent.exists({ _id: eventKey })) return res.status(200).json({ received: true, duplicate: true });

        const payment = event.payload?.payment?.entity;
        const refund = event.payload?.refund?.entity;
        if (["payment.captured", "order.paid"].includes(event.event) && ID.test(payment?.id)) {
            await onPaid(payment.id);
        } else if (event.event === "refund.processed" && ID.test(refund?.payment_id) && ID.test(refund?.id)) {
            await onRefund(refund.payment_id, refund.id);
        }

        // Remembered only after it was handled, so a failed delivery is processed again
        await WebhookEvent.updateOne({ _id: eventKey }, { $setOnInsert: { event: String(event.event) } }, { upsert: true });
        res.status(200).json({ received: true });
    } catch (error) {
        console.error("Razorpay webhook error:", error?.error?.description || error.message);
        res.status(503).json({ message: "Webhook error" }); // Razorpay retries
    }
};

module.exports = { createOrder, verifyPayment, webhook, hmacHex, safeEqual };
