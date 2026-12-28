const crypto = require("crypto");
const Order = require("../models/Order");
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

// @desc    Razorpay tells us a payment succeeded (works even if the customer closed the tab)
// @route   POST /api/payments/webhook      (mounted with express.raw, BEFORE express.json)
// @access  Public, but only accepted with a valid signature
// Dashboard setup: Settings > Webhooks > URL https://<domain>/api/payments/webhook,
// events payment.captured and order.paid, secret = RAZORPAY_WEBHOOK_SECRET.
const webhook = async (req, res) => {
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        const signature = req.get("x-razorpay-signature");
        const raw = Buffer.isBuffer(req.body) ? req.body : null;

        if (!secret || !signature || !raw || !safeEqual(hmacHex(secret, raw), signature)) {
            return res.status(400).json({ message: "Invalid signature" });
        }

        const event = JSON.parse(raw.toString("utf8"));
        if (["payment.captured", "order.paid"].includes(event.event)) {
            const payment = event.payload?.payment?.entity;
            const razorpayOrderId = payment?.order_id || event.payload?.order?.entity?.id;
            if (payment?.id && razorpayOrderId) {
                const order = await Order.findOne({ razorpayOrderId });
                const problem = order && paymentProblem(order, payment);
                if (problem) console.error(`Webhook: order ${order._id}, payment ${payment.id} ${problem}`);
                if (order && !problem) {
                    const result = await confirmOnlinePayment(order, payment.id);
                    if (result.outcome === "paid") announcePaid(result.order);
                }
            }
        }
        // Always answer 200 for a correctly signed event, or Razorpay keeps retrying
        res.status(200).json({ received: true });
    } catch (error) {
        console.error("Razorpay webhook error:", error);
        res.status(500).json({ message: "Webhook error" });
    }
};

module.exports = { createOrder, verifyPayment, webhook, hmacHex, safeEqual };
