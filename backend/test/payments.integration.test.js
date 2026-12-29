// Payments: only what Razorpay itself reports counts, and repeating anything changes nothing.
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/apna-basket-test npm run test:integration
// It DELETES data in that database, so never point it at real data.
if (!process.env.TEST_MONGO_URI) {
    console.log("Skipping integration tests: set TEST_MONGO_URI to run them.");
    process.exit(0);
}
if (!/test/i.test(process.env.TEST_MONGO_URI)) {
    console.error("TEST_MONGO_URI must contain the word 'test' (safety check).");
    process.exit(1);
}
Object.assign(process.env, {
    NODE_ENV: "test", JWT_SECRET: "payments-test-jwt-secret-payments-test-12", DISABLE_RATE_LIMIT: "true",
    RAZORPAY_KEY_ID: "rzp_test_key", RAZORPAY_KEY_SECRET: "rzp_secret_for_tests", RAZORPAY_WEBHOOK_SECRET: "whsec_for_tests",
    DELIVERY_SLOTS: "off", SERVICE_PINCODES: "", DELIVERY_FEE: "40", FREE_DELIVERY_ABOVE: "0",
});

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../index");
const User = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const WebhookEvent = require("../models/WebhookEvent");
const { getRazorpay } = require("../utils/razorpay");

let server, base, buyer, admin, product, payments, gatewayDown;
const address = { fullName: "Riya", street: "12 MG Road", city: "Indore", state: "MP", zipCode: "452001" };
const call = async (method, path, { as, body, raw, headers = {} } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${jwt.sign({ id: as._id }, process.env.JWT_SECRET)}` } : {}), ...headers },
        body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const sign = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
const hook = (event, payload, signature) => {
    const raw = JSON.stringify({ event, payload });
    return call("POST", "/payments/webhook", { raw, headers: { "x-razorpay-signature": signature ?? sign(process.env.RAZORPAY_WEBHOOK_SECRET, raw) } });
};
const captured = (id) => hook("payment.captured", { payment: { entity: { id } } });
const place = (extra = {}, headers = {}) => call("POST", "/orders", {
    as: buyer, headers,
    body: { orderItems: [{ productId: String(product._id), quantity: 2 }], address, contactPhone: "9876543210", ...extra },
});
const onlineOrder = async (paymentId = "pay_1") => {
    const id = (await place({ paymentMethod: "Razorpay" })).data.order._id;
    const rzp = `order_${id}`;
    await Order.updateOne({ _id: id }, { razorpayOrderId: rzp });
    payments.set(paymentId, { id: paymentId, order_id: rzp, currency: "INR", status: "captured", amount: 24000, amount_refunded: 0 });
    return { id, rzp };
};
const get = (id) => Order.findById(id);

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await Order.init(); // the unique indexes are part of what is tested
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
    buyer = await User.create({ username: "B", email: "b@shop.in", verified: true });
    admin = await User.create({ username: "A", email: "a@shop.in", verified: true, role: "admin" });
    getRazorpay().payments.fetch = async (id) => {
        if (gatewayDown || !payments.has(id)) throw new Error("gateway unavailable");
        return payments.get(id);
    };
});
test.beforeEach(async () => {
    payments = new Map();
    gatewayDown = false;
    await Promise.all([Order.deleteMany({}), Product.deleteMany({}), WebhookEvent.deleteMany({})]);
    product = await Product.create({ name: "Atta", description: "Flour", category: "Staples", price: 100, stock: 20, imageUrl: "x" });
});
test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("an unsigned or wrongly signed webhook changes nothing", async () => {
    const o = await onlineOrder();
    for (const signature of ["", "abc", sign("wrong", "x")]) {
        assert.equal((await hook("payment.captured", { payment: { entity: { id: "pay_1" } } }, signature)).status, 400);
    }
    assert.equal((await get(o.id)).paymentStatus, "payment_pending");
});

test("the webhook believes Razorpay's API, not its own message", async () => {
    const o = await onlineOrder();
    const claim = { ...payments.get("pay_1") };
    for (const real of [{ status: "failed" }, { amount: 100 }, { currency: "USD" }, { amount_refunded: 24000 }, { order_id: "order_other" }]) {
        payments.set("pay_1", { ...claim, ...real });
        // a different body each time, so it is not treated as a repeat
        assert.equal((await hook("payment.captured", { payment: { entity: claim } , note: JSON.stringify(real) })).status, 200);
        assert.equal((await get(o.id)).paymentStatus, "payment_pending", JSON.stringify(real));
    }
});

test("a failed check asks Razorpay to retry, and the retry then works", async () => {
    const o = await onlineOrder();
    gatewayDown = true;
    assert.equal((await captured("pay_1")).status, 503);
    assert.equal((await get(o.id)).paymentStatus, "payment_pending");
    gatewayDown = false;
    assert.equal((await captured("pay_1")).status, 200);
    assert.equal((await get(o.id)).paymentStatus, "paid");
});

test("repeated and simultaneous deliveries record the payment once", async () => {
    const o = await onlineOrder();
    await Promise.all(Array.from({ length: 6 }, () => captured("pay_1")));
    const paidAt = (await get(o.id)).paidAt.getTime();
    assert.equal((await captured("pay_1")).data.duplicate, true);
    assert.equal((await get(o.id)).paidAt.getTime(), paidAt);
});

test("one payment cannot pay for two orders", async () => {
    const first = await onlineOrder();
    await captured("pay_1");
    const second = await onlineOrder("pay_2");
    await assert.rejects(Order.updateOne({ _id: second.id }, { razorpayPaymentId: "pay_1" }), /duplicate key/);
    await assert.rejects(Order.updateOne({ _id: second.id }, { razorpayOrderId: first.rzp }), /duplicate key/);
});

test("nothing is packed or shipped until payment is confirmed", async () => {
    const o = await onlineOrder();
    const move = (status, id = o.id) => call("PUT", `/orders/${id}/status`, { as: admin, body: { status } });
    for (const status of ["confirmed", "packed", "shipped", "delivered"]) assert.equal((await move(status)).status, 400, status);
    // QR orders saved earlier are held to the same rule
    await Order.updateOne({ _id: o.id }, { paymentMethod: "UPI QR" });
    assert.equal((await move("packed")).status, 400);
    await Order.updateOne({ _id: o.id }, { paymentMethod: "Razorpay" });
    await captured("pay_1");
    assert.equal((await move("packed")).status, 200);
});

test("an admin cannot mark a Razorpay refund done unless Razorpay shows it", async () => {
    const o = await onlineOrder();
    await Order.updateOne({ _id: o.id }, { paymentStatus: "refund_pending", razorpayPaymentId: "pay_1" });
    const mark = () => call("PUT", `/orders/${o.id}/refunded`, { as: admin });
    assert.equal((await mark()).status, 409);
    gatewayDown = true;
    assert.equal((await mark()).status, 503);
    gatewayDown = false;
    payments.get("pay_1").amount_refunded = 24000;
    assert.equal((await mark()).status, 200);
});

test("a full refund from the Razorpay dashboard stops the order; a partial one does not change it", async () => {
    const o = await onlineOrder();
    await captured("pay_1");
    const refunded = (note) => hook("refund.processed", { refund: { entity: { id: "rfnd_1", payment_id: "pay_1" } }, note });
    payments.get("pay_1").amount_refunded = 100;
    await refunded(1);
    assert.equal((await get(o.id)).paymentStatus, "paid");
    payments.get("pay_1").amount_refunded = 24000;
    await refunded(2);
    assert.equal((await get(o.id)).paymentStatus, "refunded");
    assert.equal((await call("PUT", `/orders/${o.id}/status`, { as: admin, body: { status: "packed" } })).status, 400);
});

const key = { "Idempotency-Key": "checkout-0123456789" };

test("sending the same order again returns the first one", async () => {
    const first = await place({}, key);
    const again = await place({}, key);
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.data.order._id, first.data.order._id);
    assert.equal(again.data.order.requestHash, undefined);
    assert.equal((await Product.findById(product._id)).stock, 18);
});

test("simultaneous copies create one order and reserve stock once", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => place({}, key)));
    assert.equal(await Order.countDocuments(), 1);
    assert.equal((await Product.findById(product._id)).stock, 18);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 200).length, 5);
});

test("a key cannot be reused for a different order, and must be well formed", async () => {
    await place({}, key);
    assert.equal((await place({ orderItems: [{ productId: String(product._id), quantity: 3 }] }, key)).status, 409);
    assert.equal((await place({}, { "Idempotency-Key": "short" })).status, 400);
});
