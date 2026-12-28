// Transaction integrity: nothing a browser sends can change what is charged or what counts as paid.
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
    NODE_ENV: "test", JWT_SECRET: "pricing-test-jwt-secret-pricing-test-12345", DISABLE_RATE_LIMIT: "true",
    RAZORPAY_KEY_ID: "rzp_test_key", RAZORPAY_KEY_SECRET: "rzp_secret_for_tests", RAZORPAY_WEBHOOK_SECRET: "whsec_for_tests",
    DELIVERY_SLOTS: "off", SERVICE_PINCODES: "", DELIVERY_FEE: "40", FREE_DELIVERY_ABOVE: "0", STUDENT_DISCOUNT_PERCENT: "10",
});

// Capture outgoing mail instead of sending it
const inbox = [];
const mailer = require.resolve("../utils/sendEmail");
require.cache[mailer] = { id: mailer, filename: mailer, loaded: true, exports: async (to, subject, html) => inbox.push({ to, html }) };

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../index");
const User = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { getRazorpay } = require("../utils/razorpay");
const { expireUnpaidOrders, cancelOrder, confirmOnlinePayment } = require("../utils/orderService");

let server, base, product, payments;
const address = { fullName: "Riya", street: "12 MG Road", city: "Indore", state: "MP", zipCode: "452001" };
const call = async (method, path, { as, body, headers = {}, raw } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${jwt.sign({ id: as._id }, process.env.JWT_SECRET)}` } : {}), ...headers },
        body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const newUser = (extra = {}) => User.create({ username: "U", email: `${crypto.randomUUID()}@shop.in`, verified: true, ...extra });
const cart = (quantity = 2) => [{ productId: String(product._id), quantity }];
const place = (as, extra = {}) => call("POST", "/orders", { as, body: { orderItems: cart(), address, contactPhone: "9876543210", ...extra } });
const stock = async () => (await Product.findById(product._id)).stock;

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await User.syncIndexes();
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
    const rzp = getRazorpay();
    rzp.payments.fetch = async (id) => { if (!payments.has(id)) throw new Error("gateway down"); return payments.get(id); };
    rzp.payments.capture = async (id, amount) => { const p = { ...payments.get(id), status: "captured", amount }; payments.set(id, p); return p; };
    rzp.payments.refund = async () => ({ id: "rfnd_1" });
    rzp.orders.fetchPayments = async (orderId) => ({ items: [...payments.values()].filter((p) => p.order_id === orderId) });
});
test.beforeEach(async () => {
    payments = new Map();
    await Order.deleteMany({});
    await Product.deleteMany({});
    product = await Product.create({ name: "Atta", description: "Flour", category: "Staples", price: 100, stock: 20, imageUrl: "x" });
});
test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("any attempt to send a price, total, discount, tax or payment state is refused", async () => {
    const buyer = await newUser();
    for (const field of ["price", "totalPrice", "itemsTotal", "discount", "deliveryFee", "tax", "amount", "paymentStatus", "status"]) {
        assert.equal((await place(buyer, { [field]: 1 })).status, 400, field);
        assert.equal((await place(buyer, { orderItems: [{ ...cart()[0], [field]: 1 }] })).status, 400, `item ${field}`);
        assert.equal((await call("POST", "/orders/quote", { body: { orderItems: cart(), [field]: 1 } })).status, 400, `quote ${field}`);
    }
    assert.equal(await Order.countDocuments(), 0);
    assert.equal(await stock(), 20);
});

test("negative, fractional or huge quantities never create an order", async () => {
    const buyer = await newUser();
    for (const quantity of [-1, 0, 1.5, 100, "abc", null]) {
        assert.equal((await place(buyer, { orderItems: cart(quantity) })).status, 400, String(quantity));
    }
    assert.equal(await stock(), 20);
});

test("a price change between the screen and the order is not charged silently", async () => {
    const buyer = await newUser();
    await Product.updateOne({ _id: product._id }, { price: 150 });
    const stale = await place(buyer, { expectedTotal: 240 });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.priceChanged, true);
    assert.equal(await stock(), 20);
    // and a made-up expectation cannot lower the price
    assert.equal((await place(buyer, { expectedTotal: 1 })).status, 409);
    const fresh = await place(buyer, { expectedTotal: 340 });
    assert.equal(fresh.data.order.totalPrice, 340);
});

test("money adds up to the paisa", async () => {
    await Product.updateOne({ _id: product._id }, { price: 0.1 });
    const o = (await place(await newUser(), { orderItems: cart(3) })).data.order;
    assert.equal(o.itemsTotal, 0.3);
    assert.equal(o.totalPrice, 40.3);
});

test("the database refuses impossible product prices and stock", async () => {
    for (const patch of [{ price: -1 }, { price: Infinity }, { price: 9.999 }, { mrp: 2e6 }, { stock: 1.5 }]) {
        await assert.rejects(Object.assign(await Product.findById(product._id), patch).save(), JSON.stringify(patch));
    }
});

test("two buyers cannot both buy the last items", async () => {
    await Product.updateOne({ _id: product._id }, { stock: 2 });
    const buyers = await Promise.all([newUser(), newUser(), newUser()]);
    const results = await Promise.all(buyers.map((b) => place(b)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await stock(), 0);
});

test("the student discount needs a code received at the college address", async () => {
    const buyer = await newUser();
    const claim = { studentBypass: true, studentEmail: "typed@iet.ac.in" };
    assert.equal((await place(buyer, claim)).status, 400);
    assert.equal((await call("POST", "/orders/quote", { body: { orderItems: cart(), studentBypass: true } })).data.discount, 0);
    assert.equal((await call("POST", "/me/student", { as: buyer, body: { email: "me@gmail.com" } })).status, 400);

    assert.equal((await call("POST", "/me/student", { as: buyer, body: { email: "Riya+x@IET.ac.in" } })).status, 200);
    assert.equal(inbox.at(-1).to, "riya@iet.ac.in");
    const code = inbox.at(-1).html.match(/\d{6}/)[0];
    const wrong = code === "111111" ? "222222" : "111111";
    assert.equal((await call("POST", "/me/student/verify", { as: buyer, body: { otp: wrong } })).status, 400);
    assert.equal((await call("POST", "/me/student/verify", { as: buyer, body: { otp: code } })).data.eligible, true);

    const order = (await place(buyer, { studentBypass: true })).data.order;
    assert.equal(order.discount, 20);
    assert.equal(order.studentEmail, "riya@iet.ac.in");

    // The same inbox cannot unlock a second account
    const second = await newUser();
    await call("POST", "/me/student", { as: second, body: { email: "riya+y@iet.ac.in" } });
    const otp = inbox.at(-1).html.match(/\d{6}/)[0];
    assert.equal((await call("POST", "/me/student/verify", { as: second, body: { otp } })).status, 409);

    // Proof expires after a year
    await User.updateOne({ _id: buyer._id }, { studentVerifiedAt: new Date(Date.now() - 366 * 864e5) });
    assert.equal((await place(buyer, { studentBypass: true })).status, 400);
});

test("student code guesses are limited, even in parallel", async () => {
    const buyer = await newUser();
    await call("POST", "/me/student", { as: buyer, body: { email: "g@iet.ac.in" } });
    const code = inbox.at(-1).html.match(/\d{6}/)[0];
    const wrong = code === "111111" ? "222222" : "111111";
    const results = await Promise.all(Array.from({ length: 20 }, () => call("POST", "/me/student/verify", { as: buyer, body: { otp: wrong } })));
    assert.equal(results.filter((r) => r.data.message === "That code is not correct.").length, 5);
    assert.equal((await call("POST", "/me/student/verify", { as: buyer, body: { otp: code } })).status, 400);
});

const onlineOrder = async () => {
    const buyer = await newUser();
    const { data } = await place(buyer, { paymentMethod: "Razorpay" });
    const rzp = `order_${data.order._id}`;
    await Order.updateOne({ _id: data.order._id }, { razorpayOrderId: rzp });
    const good = { id: "pay_1", order_id: rzp, currency: "INR", status: "captured", amount: 24000 };
    const sig = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${rzp}|pay_1`).digest("hex");
    const verify = () => call("POST", "/payments/verify", { as: buyer, body: { razorpay_order_id: rzp, razorpay_payment_id: "pay_1", razorpay_signature: sig } });
    const hook = (entity) => {
        const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity } } });
        return call("POST", "/payments/webhook", { raw, headers: { "x-razorpay-signature": crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest("hex") } });
    };
    const state = async () => (await Order.findById(data.order._id)).paymentStatus;
    return { id: data.order._id, rzp, good, verify, hook, state };
};

for (const [name, patch] of [["too little money", { amount: 100 }], ["another currency", { currency: "USD" }], ["another order", { order_id: "order_other" }], ["a failed payment", { status: "failed" }]]) {
    test(`a validly signed payment with ${name} does not mark the order paid`, async () => {
        const o = await onlineOrder();
        payments.set("pay_1", { ...o.good, ...patch });
        assert.equal((await o.verify()).status, 409);
        assert.equal((await o.hook({ ...o.good, ...patch })).status, 200);
        assert.equal(await o.state(), "payment_pending");
    });
}

test("if Razorpay cannot be asked, nothing is marked paid", async () => {
    const o = await onlineOrder();
    assert.equal((await o.verify()).status, 503);
    assert.equal(await o.state(), "payment_pending");
});

test("an authorized payment is captured before the order counts as paid", async () => {
    const o = await onlineOrder();
    payments.set("pay_1", { ...o.good, status: "authorized" });
    assert.equal((await o.verify()).status, 200);
    assert.equal(payments.get("pay_1").status, "captured");
    assert.equal(await o.state(), "paid");
});

test("the clean-up job neither accepts a wrong amount nor cancels an order holding money", async () => {
    const o = await onlineOrder();
    await Order.updateOne({ _id: o.id }, { expiresAt: new Date(Date.now() - 1000) });
    payments.set("pay_1", { ...o.good, amount: 100 });
    assert.equal(await expireUnpaidOrders(), 0);
    assert.equal(await o.state(), "payment_pending");
    payments.set("pay_1", o.good);
    await expireUnpaidOrders();
    assert.equal(await o.state(), "paid");
});

test("a payment landing during cancellation keeps its refund record", async () => {
    const o = await onlineOrder();
    const restore = Product.updateOne;
    // The payment arrives after the order is marked cancelled, while its stock is being returned
    Product.updateOne = async function (...args) {
        Product.updateOne = restore;
        await confirmOnlinePayment(await Order.findById(o.id), "pay_1");
        return restore.apply(this, args);
    };
    try {
        await cancelOrder({ _id: o.id }, { allowedFrom: ["pending"] });
    } finally {
        Product.updateOne = restore;
    }
    assert.equal(await o.state(), "refunded");
});
