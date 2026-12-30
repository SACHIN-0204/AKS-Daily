const mongoose = require("mongoose");
const Order = require("../models/Order");
const { ORDER_STATUSES } = require("../models/Order");
const Product = require("../models/Product");
const User = require("../models/User");
const Counter = require("../models/Counter");
const settings = require("../config/settings");
const { readKey } = require("../utils/idempotency");
const { MAX_QUANTITY_PER_ITEM } = require("../config/limits");
const { calculateTotals, sumLines } = require("../utils/pricing");
const { verifiedStudentEmail } = require("../utils/student");
const {
    FLOW, CUSTOMER_CANCELLABLE, ADMIN_CANCELLABLE,
    historyEntry, restoreStock, cancelOrder,
} = require("../utils/orderService");
const { isServiceable, slotsEnabled, resolveSlot } = require("../utils/deliverySlots");
const { getRazorpay } = require("../utils/razorpay");
const { sendOrderEmailById } = require("../utils/orderEmail");
const { notifyOrderSms } = require("../utils/notify");

const MAX_SAVED_ADDRESSES = 5;

// Customers may cancel until packing starts AND within the store's time window
const cancelDeadline = (order) =>
    new Date(new Date(order.createdAt || order.timestamp).getTime() + settings.CANCEL_WINDOW_HOURS * 3600 * 1000);
const withinCancelWindow = (order) => Date.now() < cancelDeadline(order).getTime();
const customerCanCancel = (order) => CUSTOMER_CANCELLABLE.includes(order.status) && withinCancelWindow(order);

const stockMessage = (unavailable) =>
    "Some items are not available in the quantity you chose: " +
    unavailable
        .map((u) => (u.available > 0 ? `${u.name} (only ${u.available} left)` : `${u.name} (unavailable)`))
        .join(", ");

const loadPopulated = (id) =>
    Order.findById(id).populate("user", "username email").populate("orderItems.productId", "name");

// Merges duplicate products and sums their quantities (input was already validated by validate.js)
const mergeItems = (orderItems) => {
    const wanted = new Map();
    for (const item of orderItems) {
        const id = String(item.productId?._id || item.productId);
        wanted.set(id, (wanted.get(id) || 0) + Number(item.quantity));
    }
    return wanted;
};

// Returns the products that cannot be bought in the requested quantity
const findUnavailable = (wanted, productMap) => {
    const unavailable = [];
    for (const [id, quantity] of wanted) {
        const product = productMap.get(id);
        if (!product || product.isActive === false) {
            unavailable.push({ productId: id, name: product?.name || "A product", available: 0 });
        } else if (product.stock < quantity) {
            unavailable.push({ productId: id, name: product.name, available: product.stock });
        }
    }
    return unavailable;
};

// Remember the delivery address for next time and, for phone-only accounts, learn the customer's name.
// Never allowed to fail an order that is already saved.
const rememberCustomer = async (userId, address, phone) => {
    try {
        const user = await User.findById(userId);
        if (!user) return;
        let changed = false;

        if (!user.username || user.username === "Customer") {
            user.username = address.fullName;
            changed = true;
        }
        const known = user.addresses.some(
            (a) => a.street.toLowerCase() === address.street.toLowerCase() && a.zipCode === address.zipCode
        );
        if (!known && user.addresses.length < MAX_SAVED_ADDRESSES) {
            user.addresses.push({ ...address, phone, isDefault: user.addresses.length === 0 });
            changed = true;
        }
        if (changed) await user.save();
    } catch (error) {
        console.error("Could not remember customer details:", error.message);
    }
};

// Answers a repeated request with the order it already created. Returns false if there is none.
const replay = async (req, res, { key, hash }) => {
    if (!key) return false;
    const earlier = await Order.findOne({ user: req.user._id, idempotencyKey: key }).select("+requestHash");
    if (!earlier) return false;
    if (earlier.requestHash !== hash) {
        res.status(409).json({ message: "This checkout was already used for a different order. Please refresh and try again." });
    } else {
        const order = earlier.toObject();
        delete order.requestHash;
        res.status(200).json({ message: "Order already created", order });
    }
    return true;
};

// @desc    Create a new order
// @route   POST /api/orders
// @access  Private
// The browser only says WHAT it wants (product ids + quantities), WHERE to send it, WHEN, and HOW
// to pay. Prices, delivery fee, discount and total are all calculated here from the database.
// Online (Razorpay) orders are created unpaid and hold their stock for a short time; the customer
// then pays through /api/payments.
const createOrder = async (req, res) => {
    const reserved = [];
    let orderSaved = false;
    const idempotency = readKey(req);

    try {
        if (idempotency.error) return res.status(400).json({ message: idempotency.error });
        if (await replay(req, res, idempotency)) return;
        const { orderItems, address, contactPhone, deliverySlot, paymentMethod, studentBypass, expectedTotal } = req.body;

        // Only deliver inside our service area (SERVICE_PINCODES in config/settings.js)
        if (!isServiceable(address.zipCode)) {
            return res.status(400).json({
                message: `Sorry, we do not deliver to PIN code ${address.zipCode} yet. Please call the store.`,
            });
        }

        // Delivery time: required when slots are switched on, and must still be bookable right now
        let slot;
        if (slotsEnabled()) {
            if (!deliverySlot) return res.status(400).json({ message: "Please choose a delivery time. The one you picked may have just closed." });
            slot = resolveSlot(deliverySlot);
            if (!slot) return res.status(400).json({ message: "Please choose a delivery time. The one you picked may have just closed." });
        }

        // From the account record, never from the request
        const studentEmail = studentBypass ? verifiedStudentEmail(req.user) : "";
        if (studentBypass && !studentEmail) {
            return res.status(400).json({ message: "Please verify your college email to get the student discount." });
        }

        // 1. Load the real products (real prices and stock) from the database
        const wanted = mergeItems(orderItems);
        // Hidden products are not loaded, so neither their name nor their price can be read back
        const products = await Product.find({ _id: { $in: [...wanted.keys()] }, isActive: { $ne: false } });
        const productMap = new Map(products.map((p) => [String(p._id), p]));

        // 2. Check availability
        const unavailable = findUnavailable(wanted, productMap);
        if (unavailable.length) return res.status(409).json({ message: stockMessage(unavailable), unavailable });

        // 3. Price the order from DATABASE prices
        const items = [...wanted].map(([id, quantity]) => ({ productId: id, quantity, price: productMap.get(id).price }));
        const totals = calculateTotals(sumLines(items), { studentEmail });
        if (expectedTotal !== undefined && Math.round(expectedTotal * 100) !== Math.round(totals.totalPrice * 100)) {
            return res.status(409).json({ message: "Prices have changed. Please check the new total and order again.", priceChanged: true });
        }

        // 4. Reserve stock atomically. The condition stock >= quantity means two customers can
        //    never both buy the last item.
        for (const [id, quantity] of wanted) {
            const updated = await Product.findOneAndUpdate(
                { _id: id, isActive: { $ne: false }, stock: { $gte: quantity } },
                { $inc: { stock: -quantity } },
                { new: true }
            );
            if (!updated) {
                await restoreStock(reserved); // undo what we reserved so far
                reserved.length = 0;
                const fresh = await Product.findById(id).select("name stock");
                const problem = [{ productId: id, name: fresh?.name || "A product", available: fresh?.stock || 0 }];
                return res.status(409).json({ message: stockMessage(problem), unavailable: problem });
            }
            reserved.push({ productId: id, quantity });
        }

        const online = paymentMethod === "Razorpay";
        const order = await Order.create({
            orderNumber: `AB-${await Counter.next("order")}`,
            user: req.user._id,
            orderItems: items,
            itemsTotal: totals.itemsTotal,
            deliveryFee: totals.deliveryFee,
            discount: totals.discount,
            studentEmail: totals.studentDiscountApplied ? studentEmail : "",
            totalPrice: totals.totalPrice,
            address,
            contactPhone,
            ...(slot ? { deliverySlot: slot } : {}),
            paymentMethod,
            ...(idempotency.key ? { idempotencyKey: idempotency.key, requestHash: idempotency.hash } : {}),
            paymentStatus: paymentMethod === "Cash on Delivery" ? "cod_pending" : "payment_pending",
            status: "pending",
            expiresAt: online ? new Date(Date.now() + settings.PAYMENT_HOLD_MINUTES * 60 * 1000) : undefined,
            statusHistory: [historyEntry("pending", "customer", online ? "Order placed, waiting for payment" : "Order placed")],
        });
        orderSaved = true;

        await rememberCustomer(req.user._id, address, contactPhone);

        // Cash on delivery is confirmed straight away. Online orders are confirmed once the payment is
        // verified (paymentController). Email/SMS problems never fail the order.
        if (!online) {
            sendOrderEmailById(order._id, "order-confirmed");
            notifyOrderSms(order, "order-confirmed");
        }

        const saved = order.toObject();
        delete saved.idempotencyKey;
        delete saved.requestHash;
        res.status(201).json({ message: "Order created successfully", order: saved });
    } catch (error) {
        if (!orderSaved && reserved.length) {
            await restoreStock(reserved).catch((e) => console.error("Stock rollback failed:", e));
        }
        // The same request arrived twice at once and the other copy saved first
        if (error.code === 11000 && !orderSaved && (await replay(req, res, idempotency).catch(() => false))) return;
        console.error("Create order failed:", error);
        res.status(error.status || 500).json({ message: error.status ? error.message : "Something went wrong. Please try again." });
    }
};

// @desc    Price a cart on the server (no login needed, nothing is reserved)
// @route   POST /api/orders/quote
const quoteOrder = async (req, res) => {
    try {
        const { orderItems, studentBypass } = req.body;
        const studentEmail = studentBypass ? verifiedStudentEmail(req.user) : "";
        const wanted = mergeItems(orderItems);
        // Hidden products are not loaded, so neither their name nor their price can be read back
        const products = await Product.find({ _id: { $in: [...wanted.keys()] }, isActive: { $ne: false } });
        const productMap = new Map(products.map((p) => [String(p._id), p]));

        const unavailable = findUnavailable(wanted, productMap);
        const itemsTotal = sumLines([...wanted].map(([id, quantity]) => ({ price: productMap.get(id)?.price || 0, quantity })));
        const totals = calculateTotals(itemsTotal, { studentEmail });

        res.json({ ...totals, unavailable });
    } catch (error) {
        console.error("Quote failed:", error);
        res.status(500).json({ message: "Could not calculate the total" });
    }
};

const myOrders = async (req, res) => {
    try {
        const orders = await Order.find({ user: req.user._id })
            .sort({ createdAt: -1 })
            .populate("orderItems.productId", "name price imageUrl");
        res.status(200).json({
            orders: orders.map((order) => ({ ...order.toJSON(), canCancel: customerCanCancel(order), cancelUntil: cancelDeadline(order) })),
        });
    } catch (error) {
        console.error("myOrders failed:", error);
        res.status(500).json({ message: "Could not load your orders" });
    }
};

const getOrders = async (req, res) => {
    try {
        const orders = await Order.find()
            .sort({ createdAt: -1 })
            .populate("user", "username email phone")
            .populate("orderItems.productId", "name");
        res.status(200).json({ orders });
    } catch (error) {
        console.error("getOrders failed:", error);
        res.status(500).json({ message: "Could not load orders" });
    }
};

// @desc    One order (the owner, or an admin)
// @route   GET /api/orders/:id
const getOrderById = async (req, res) => {
    try {
        const order = await req.order.populate([
            { path: "user", select: "username email phone" },
            { path: "orderItems.productId", select: "name imageUrl unit" },
        ]);

        const isOwner = String(order.user?._id || order.user) === String(req.user._id);
        res.json({ order, canCancel: isOwner && customerCanCancel(order) });
    } catch (error) {
        console.error("getOrderById failed:", error);
        res.status(500).json({ message: "Could not load the order" });
    }
};

// @desc    Customer cancels their own order
// @route   PUT|POST /api/orders/:id/cancel
// Allowed until the store starts packing. Stock goes back on the shelf and an already-paid online
// order is refunded (or flagged refund_pending if the automatic refund could not be sent).
const cancelMyOrder = async (req, res) => {
    try {
        const { order } = req;

        if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
            return res.status(400).json({
                message: order.status === "cancelled" ? "This order is already cancelled" : "Your order is already being packed or delivered. Please call the store if you need help.",
            });
        }

        if (!withinCancelWindow(order)) {
            return res.status(400).json({
                message: `Orders can be cancelled only within ${settings.CANCEL_WINDOW_HOURS} hours of ordering. Please call the store if you need help.`,
            });
        }

        // The filter also pins the payment status we just read. If a payment landed in the meantime
        // the update matches nothing, so we never cancel (and wrongly "fail") a paid order.
        const cancelled = await cancelOrder(
            { _id: order._id, user: req.user._id, paymentStatus: order.paymentStatus },
            { allowedFrom: CUSTOMER_CANCELLABLE, reason: "Cancelled by the customer", by: "customer" }
        );
        if (!cancelled) {
            return res.status(409).json({ message: "Your order just changed. Please refresh and try again." });
        }

        sendOrderEmailById(cancelled._id, "order-cancelled");
        notifyOrderSms(cancelled, "order-cancelled");

        const refunding = ["refunded", "refund_pending"].includes(cancelled.paymentStatus);
        res.json({
            message: refunding ? "Order cancelled. Your payment will be refunded by the store." : "Order cancelled.",
            order: cancelled,
        });
    } catch (error) {
        console.error("cancelMyOrder failed:", error);
        res.status(500).json({ message: "Could not cancel the order" });
    }
};

// @desc    Admin moves an order forward (or cancels it)
// @route   PUT /api/orders/:id/status
const updateOrderStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const existing = await Order.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: "Order not found" });

        if (existing.status === status) {
            return res.json({ message: "Order status unchanged", order: await loadPopulated(existing._id) });
        }
        if (existing.status === "cancelled") return res.status(400).json({ message: "A cancelled order cannot be reopened" });
        if (existing.status === "delivered") return res.status(400).json({ message: "A delivered order cannot be changed" });

        if (status === "cancelled") {
            if (!ADMIN_CANCELLABLE.includes(existing.status)) {
                return res.status(400).json({ message: "This order can no longer be cancelled" });
            }
            const cancelled = await cancelOrder(
                { _id: existing._id },
                { allowedFrom: ADMIN_CANCELLABLE, reason: "Cancelled by the store", by: "admin" }
            );
            if (!cancelled) return res.status(409).json({ message: "Order changed in the meantime. Please refresh." });

            sendOrderEmailById(cancelled._id, "order-cancelled");
            notifyOrderSms(cancelled, "order-cancelled");
            return res.json({ message: "Order cancelled", order: await loadPopulated(cancelled._id) });
        }

        // Only forward moves along pending > confirmed > packed > shipped > delivered
        if (FLOW.indexOf(status) <= FLOW.indexOf(existing.status)) {
            return res.status(400).json({ message: `An order cannot move back from ${existing.status} to ${status}` });
        }
        // Don't send out goods that haven't been paid for
        if (existing.paymentMethod !== "Cash on Delivery" && existing.paymentStatus !== "paid") {
            return res.status(400).json({ message: "This order is still awaiting online payment" }); // includes QR
        }

        const set = { status };
        // Cash is collected at the door, so delivery is the moment a COD order becomes paid
        if (status === "delivered" && existing.paymentMethod === "Cash on Delivery") {
            set.paymentStatus = "paid";
            set.paidAt = new Date();
        }

        const updated = await Order.findOneAndUpdate(
            { _id: existing._id, status: existing.status, paymentStatus: existing.paymentStatus },   // fails if someone changed it meanwhile
            { $set: set, $push: { statusHistory: historyEntry(status, "admin") } },
            { new: true }
        );
        if (!updated) return res.status(409).json({ message: "Order changed in the meantime. Please refresh." });

        sendOrderEmailById(updated._id, "status-updated");
        notifyOrderSms(updated, status);

        res.json({ message: "Order status updated", order: await loadPopulated(updated._id) });
    } catch (error) {
        console.error("updateOrderStatus failed:", error);
        res.status(500).json({ message: "Error updating order status" });
    }
};

// @desc    Admin records that a refund_pending order was refunded by hand (Razorpay dashboard)
// @route   PUT /api/orders/:id/refunded        body: { refundId? }
const markPaid = async (req, res) => {
    try {
        const filter = { _id: req.params.id, paymentMethod: "UPI QR", paymentStatus: "payment_pending" };
        const waiting = await Order.findOne(filter);
        if (!waiting) return res.status(409).json({ message: "This order is not waiting for a QR payment." });

        // Money received for a cancelled order has to go back
        const paymentStatus = waiting.status === "cancelled" ? "refund_pending" : "paid";
        const order = await Order.findOneAndUpdate(
            { ...filter, status: waiting.status },
            { $set: { paymentStatus, paidAt: new Date() } },
            { returnDocument: "after" }
        );
        if (!order) return res.status(409).json({ message: "The order just changed. Please refresh and try again." });
        res.json({ order });
    } catch (error) {
        console.error("markPaid failed:", error);
        res.status(500).json({ message: "Something went wrong. Please try again." });
    }
};

// @desc    Admin records a refund
const markRefunded = async (req, res) => {
    try {
        // Refunds are always for the whole order: refuse an amount or quantity rather than ignore it
        if (Object.keys(req.body || {}).some((key) => key !== "refundId")) {
            return res.status(400).json({ message: "Only a refund reference can be recorded. Partial refunds are not supported." });
        }
        const refundId = typeof req.body?.refundId === "string" ? req.body.refundId.trim().slice(0, 60) : "";
        // For Razorpay orders, ask Razorpay whether the money really went back
        const waiting = await Order.findOne({ _id: req.params.id, paymentStatus: "refund_pending" });
        if (waiting?.razorpayPaymentId) {
            let payment;
            try {
                payment = await getRazorpay().payments.fetch(waiting.razorpayPaymentId);
            } catch (error) {
                console.error("Refund check failed:", error?.error?.description || error.message);
                return res.status(503).json({ message: "Could not check the refund with Razorpay. Please try again." });
            }
            if (!(payment.amount_refunded >= Math.round(waiting.totalPrice * 100))) {
                return res.status(409).json({ message: "Razorpay does not show this payment as fully refunded yet." });
            }
        }

        const order = await Order.findOneAndUpdate(
            { _id: req.params.id, paymentStatus: "refund_pending" },
            { $set: { paymentStatus: "refunded", ...(refundId ? { razorpayRefundId: refundId } : {}) } },
            { new: true }
        );
        if (!order) {
            const exists = await Order.exists({ _id: req.params.id });
            return res.status(exists ? 400 : 404).json({ message: exists ? "This order is not waiting for a refund" : "Order not found" });
        }
        res.json({ message: "Refund marked as done", order: await loadPopulated(order._id) });
    } catch (error) {
        console.error("markRefunded failed:", error);
        res.status(500).json({ message: "Something went wrong. Please try again." });
    }
};

// @desc    Re-fill the cart from a past order using today's prices and stock
// @route   POST /api/orders/:id/reorder
const reorder = async (req, res) => {
    try {
        const { order } = req;

        const items = [];
        const skipped = [];
        for (const line of order.orderItems) {
            const product = await Product.findById(line.productId);
            const base = { productId: String(line.productId), name: product?.name || "A product", requested: line.quantity };

            if (!product || product.isActive === false) {
                skipped.push({ ...base, reason: "no longer available", available: 0 });
            } else if (product.stock < 1) {
                skipped.push({ ...base, reason: "no longer available", available: 0 });
            } else {
                const quantity = Math.min(line.quantity, Math.floor(product.stock), MAX_QUANTITY_PER_ITEM);
                if (product.stock < line.quantity) skipped.push({ ...base, reason: `only ${product.stock} left`, available: product.stock });
                items.push({ ...product.toObject(), quantity });
            }
        }
        res.json({ items, skipped });
    } catch (error) {
        console.error("reorder failed:", error);
        res.status(500).json({ message: "Could not prepare your reorder" });
    }
};

module.exports = {
    createOrder, quoteOrder, myOrders, getOrders, getOrderById,
    cancelMyOrder, updateOrderStatus, markPaid,
    markRefunded, reorder,
    ORDER_STATUSES,
};
