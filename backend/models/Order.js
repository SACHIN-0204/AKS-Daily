const mongoose = require("mongoose");
const { MAX_QUANTITY_PER_ITEM } = require("../config/limits");

// Fulfilment status: what the store is doing with the order
const ORDER_STATUSES = ["pending", "confirmed", "packed", "shipped", "delivered", "cancelled"];

// Payment status: what has happened to the money (kept separate from fulfilment status)
//   cod_pending     Cash on Delivery, cash not collected yet
//   payment_pending online order waiting for the customer to pay
//   paid            money received (a COD order becomes paid when it is delivered)
//   failed          online payment never completed (order cancelled / expired)
//   refund_pending  customer paid, then the order was cancelled: refund still to be sent
//   refunded        refund sent through Razorpay
const PAYMENT_STATUSES = ["cod_pending", "payment_pending", "paid", "failed", "refund_pending", "refunded"];

const HISTORY_ACTORS = ["customer", "admin", "system"];

const orderSchema = new mongoose.Schema(
    {
        orderNumber: { type: String, unique: true, sparse: true }, // short, human friendly: AB-10432
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
        orderItems: [
            {
                productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
                quantity: { type: Number, required: true, min: 1, max: MAX_QUANTITY_PER_ITEM, validate: Number.isInteger },
                price: { type: Number, required: true, min: 0 },
            },
        ],

        // Pricing breakdown, always computed on the server (utils/pricing.js)
        itemsTotal: { type: Number, default: 0 },
        deliveryFee: { type: Number, default: 0 },
        discount: { type: Number, default: 0 },
        studentEmail: { type: String, default: "" },
        totalPrice: { type: Number, required: true },

        address: {
            fullName: { type: String, required: true },
            street: { type: String, required: true },
            city: { type: String, required: true },
            state: { type: String, required: true },
            zipCode: { type: String, required: true },
        },
        contactPhone: { type: String, default: "" },
        deliverySlot: {
            date: { type: String },
            start: { type: String },
            end: { type: String },
            label: { type: String },
        },

        paymentMethod: { type: String, enum: ["Cash on Delivery", "Razorpay", "UPI QR"], default: "Cash on Delivery" },
        paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "cod_pending" },
        status: { type: String, enum: ORDER_STATUSES, default: "pending", index: true },

        statusHistory: [
            {
                _id: false,
                status: { type: String, enum: ORDER_STATUSES },
                at: { type: Date, default: Date.now },
                by: { type: String, enum: HISTORY_ACTORS, default: "system" },
                note: { type: String, default: "" },
            },
        ],

        // Razorpay bookkeeping. razorpayOrderId is how a payment is tied back to this order.
        razorpayOrderId: { type: String, default: null },
        razorpayPaymentId: { type: String, default: null },
        razorpayRefundId: { type: String, default: null },
        paidAt: { type: Date },
        // Set from the Idempotency-Key header (utils/idempotency.js)
        idempotencyKey: { type: String, select: false },
        requestHash: { type: String, select: false },
        // An unpaid online order releases its reserved stock after this moment
        expiresAt: { type: Date },

        cancelledAt: { type: Date },
        cancelReason: { type: String, default: "" },
    },
    {
        timestamps: true,
        id: false,
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    }
);

// Older code and screens read `timestamp`; it is now a read-only alias of createdAt
orderSchema.virtual("timestamp").get(function () {
    return this.createdAt;
});

// One Razorpay order and one payment can belong to only one of our orders
const text = { $type: "string" };
orderSchema.index({ razorpayOrderId: 1 }, { unique: true, name: "unique_razorpay_order", partialFilterExpression: { razorpayOrderId: text } });
orderSchema.index({ razorpayPaymentId: 1 }, { unique: true, name: "unique_razorpay_payment", partialFilterExpression: { razorpayPaymentId: text } });
orderSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true, name: "unique_checkout", partialFilterExpression: { idempotencyKey: text } });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ paymentMethod: 1, paymentStatus: 1, status: 1, expiresAt: 1 }); // abandoned-payment sweep

const Order = mongoose.model("Order", orderSchema);

module.exports = Order;
module.exports.ORDER_STATUSES = ORDER_STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
