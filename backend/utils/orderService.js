const Order = require("../models/Order");
const Product = require("../models/Product");
const { getRazorpay } = require("./razorpay");

// ---------------------------------------------------------------- status rules
// The normal journey of an order. An admin may only move an order FORWARD along this list.
const FLOW = ["pending", "confirmed", "packed", "shipped", "delivered"];
// A customer can cancel until the store starts packing.
const CUSTOMER_CANCELLABLE = ["pending", "confirmed"];
// An admin can cancel until the order is delivered. Cancelled and delivered are final.
const ADMIN_CANCELLABLE = ["pending", "confirmed", "packed", "shipped"];

const historyEntry = (status, by, note = "") => ({ status, at: new Date(), by, note });

// ---------------------------------------------------------------- stock
const restoreStock = async (items) => {
    await Promise.all(
        items.map((item) => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } }))
    );
};

// ---------------------------------------------------------------- refunds
// Marks the order refund_pending BEFORE calling Razorpay, so a crash half-way never leaves a
// cancelled-but-paid order looking settled. If the refund cannot be sent automatically it stays
// refund_pending: visible to the admin, who can refund it from the Razorpay dashboard.
const refundOrder = async (order) => {
    await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: "refund_pending" } });
    if (!order.razorpayPaymentId) return "refund_pending";

    try {
        const refund = await getRazorpay().payments.refund(order.razorpayPaymentId, {
            amount: Math.round(order.totalPrice * 100),
            speed: "normal",
            notes: { orderId: String(order._id), reason: order.cancelReason || "Order cancelled" },
        });
        await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: "refunded", razorpayRefundId: refund.id } });
        return "refunded";
    } catch (error) {
        console.error(`Refund failed for order ${order._id}:`, error?.error?.description || error.message);
        return "refund_pending";
    }
};

// ---------------------------------------------------------------- cancellation
// The status change is ONE atomic update that only matches an order in an allowed state.
// That guarantees stock is returned exactly once, even if two cancels (or a cancel and a
// payment confirmation) arrive at the same moment.
// Returns the cancelled order, or null if it could not be cancelled from its current state.
const cancelOrder = async (filter, { allowedFrom = ["pending"], reason = "", by = "system" } = {}) => {
    const order = await Order.findOneAndUpdate(
        { ...filter, status: { $in: allowedFrom } },
        {
            $set: { status: "cancelled", cancelledAt: new Date(), cancelReason: reason },
            $push: { statusHistory: historyEntry("cancelled", by, reason) },
        },
        { new: true }
    );
    if (!order) return null;

    await restoreStock(order.orderItems);

    if (order.paymentMethod !== "Cash on Delivery") {
        if (order.paymentStatus === "paid") {
            order.paymentStatus = await refundOrder(order);
        } else if (order.paymentMethod === "Razorpay" && order.paymentStatus === "payment_pending") {
            // Only if still unpaid: a payment may have landed (and been refunded) since we cancelled
            const failed = await Order.updateOne({ _id: order._id, paymentStatus: "payment_pending" }, { $set: { paymentStatus: "failed" } });
            order.paymentStatus = failed.modifiedCount ? "failed" : (await Order.findById(order._id)).paymentStatus;
        }
    }
    return order;
};

// ---------------------------------------------------------------- confirming an online payment
// Used by BOTH the browser verification and the Razorpay webhook so they behave identically.
// A payment id already used by another order is refused by a unique index (outcome "conflict").
// Outcomes: "paid" (newly marked paid), "duplicate" (same payment seen again), "refunded" (the order
// was cancelled while the customer was paying, so the money is being returned), "conflict".
const confirmOnlinePayment = async (order, paymentId) => {
    try {
        return await recordPayment(order, paymentId);
    } catch (error) {
        if (error.code !== 11000) throw error;
        console.error(`Payment ${paymentId} is already recorded on another order (order ${order._id})`);
        return { outcome: "conflict", order };
    }
};

const recordPayment = async (order, paymentId) => {
    const paid = await Order.findOneAndUpdate(
        { _id: order._id, paymentStatus: "payment_pending", status: { $ne: "cancelled" } },
        { $set: { paymentStatus: "paid", razorpayPaymentId: paymentId, paidAt: new Date() } },
        { new: true }
    );
    if (paid) return { outcome: "paid", order: paid };

    const current = await Order.findById(order._id);
    if (!current) return { outcome: "conflict", order: null };

    if (current.paymentStatus === "paid" && current.razorpayPaymentId === paymentId) {
        return { outcome: "duplicate", order: current };
    }

    // Cancelled (by the customer, an admin or the expiry job) while the customer was paying.
    // The money is real, so claim it and give it back.
    if (current.status === "cancelled" && ["payment_pending", "failed"].includes(current.paymentStatus)) {
        const claimed = await Order.findOneAndUpdate(
            { _id: current._id, paymentStatus: { $in: ["payment_pending", "failed"] } },
            { $set: { paymentStatus: "paid", razorpayPaymentId: paymentId, paidAt: new Date() } },
            { new: true }
        );
        if (claimed) {
            await refundOrder(claimed);
            return { outcome: "refunded", order: claimed };
        }
    }

    if (current.paymentStatus === "paid" && current.razorpayPaymentId && current.razorpayPaymentId !== paymentId) {
        console.error(`Order ${current._id} received a second payment (${paymentId}); refund it from the Razorpay dashboard.`);
    }
    return { outcome: "conflict", order: current };
};

// ---------------------------------------------------------------- is this payment really for this order?
// A signature only proves that an order id and a payment id belong together. Money counts only when
// Razorpay reports it CAPTURED, in rupees, for exactly the saved total.
const paymentProblem = (order, payment) => {
    if (!payment?.id || payment.order_id !== order.razorpayOrderId) return "belongs to another order";
    if (payment.currency !== "INR") return "wrong currency";
    if (payment.amount !== Math.round(order.totalPrice * 100)) return "wrong amount";
    if (payment.status !== "captured") return `not captured (${payment.status})`;
    if (payment.amount_refunded > 0) return "already refunded";
    return null;
};

// An authorized payment is only held on the customer's card or account: collect it
const captureIfAuthorized = async (order, payment) => {
    const amount = Math.round(order.totalPrice * 100);
    if (payment.status !== "authorized" || payment.order_id !== order.razorpayOrderId || payment.amount !== amount) return payment;
    try {
        return await getRazorpay().payments.capture(payment.id, amount, "INR");
    } catch (error) {
        // Often means it was captured in the meantime: ask again
        return getRazorpay().payments.fetch(payment.id);
    }
};

// ---------------------------------------------------------------- abandoned payments
// An online order reserves stock the moment it is created. If the customer closes the tab
// without paying, release it once expiresAt passes. Before cancelling, ask Razorpay whether a
// payment actually landed (the customer may have paid and then lost connection).
// Returns how many orders were cancelled.
const expireUnpaidOrders = async () => {
    const stale = await Order.find({
        paymentMethod: "Razorpay",
        paymentStatus: "payment_pending",
        status: "pending",
        expiresAt: { $lt: new Date() },
    }).limit(50);

    let cancelled = 0;
    for (const order of stale) {
        try {
            if (order.razorpayOrderId) {
                const { items = [] } = await getRazorpay().orders.fetchPayments(order.razorpayOrderId);
                let payment = items.find((p) => p.status === "captured") || items.find((p) => p.status === "authorized");
                if (payment) {
                    payment = await captureIfAuthorized(order, payment);
                    const problem = paymentProblem(order, payment);
                    if (!problem) await confirmOnlinePayment(order, payment.id);
                    // Money is involved, so never cancel silently: leave it for the store to check
                    else console.error(`Order ${order._id}: payment ${payment.id} ${problem}`);
                    continue;
                }
            }
            const done = await cancelOrder(
                { _id: order._id, paymentStatus: "payment_pending" },
                { reason: "Payment not completed in time", by: "system" }
            );
            if (done) cancelled++;
        } catch (error) {
            // Could not ask Razorpay (network, keys): leave the order alone and try again next time
            console.error(`Could not reconcile order ${order._id}:`, error?.error?.description || error.message);
        }
    }
    return cancelled;
};

module.exports = {
    FLOW,
    CUSTOMER_CANCELLABLE,
    ADMIN_CANCELLABLE,
    historyEntry,
    restoreStock,
    refundOrder,
    cancelOrder,
    confirmOnlinePayment,
    paymentProblem,
    captureIfAuthorized,
    expireUnpaidOrders,
};
