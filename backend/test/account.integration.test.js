// Integration tests: admin "refund done" and customer account deletion.
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/apna-basket-test npm run test:integration
if (!process.env.TEST_MONGO_URI) {
    console.log("Skipping integration tests: set TEST_MONGO_URI to run them.");
    process.exit(0);
}
if (!/test/i.test(process.env.TEST_MONGO_URI)) {
    console.error("TEST_MONGO_URI must contain the word 'test' (safety check).");
    process.exit(1);
}

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "integration-secret";
process.env.SMS_PROVIDER = "console";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const sentSms = [];
const origLog = console.log;
console.log = (...a) => {
    const line = a.join(" ");
    if (line.startsWith("[SMS to")) sentSms.push(line);
    else origLog(...a);
};

const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");

let server, base, ipSeed = 1;
const call = async (method, path, { token, body } = {}) => {
    const ip = `10.9.${(ipSeed >> 8) & 255}.${ipSeed++ & 255}`;
    const res = await fetch(base + path, {
        method,
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const phoneLogin = async (phone) => {
    await call("POST", "/api/auth/otp/request", { body: { phone } });
    const otp = sentSms.filter((l) => /login code/.test(l)).pop().match(/\] (\d{6}) is your/)[1];
    return (await call("POST", "/api/auth/otp/verify", { body: { phone, otp } })).data;
};

const address = { fullName: "Riya Sharma", street: "12 MG Road", city: "Indore", state: "Madhya Pradesh", zipCode: "452001" };
const makeOrder = (userId, extra = {}) =>
    Order.create({
        user: userId, orderItems: [{ productId: new mongoose.Types.ObjectId(), quantity: 1, price: 100 }],
        totalPrice: 100, address, contactPhone: "9876543210", studentEmail: "riya@iet.ac.in", ...extra,
    });

let adminToken;
test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use("/api/auth", require("../routes/authRoutes"));
    app.use("/api/me", require("../routes/meRoutes"));
    app.use("/api/orders", require("../routes/orderRoutes"));
    server = http.createServer(app).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    await User.create({ username: "Owner", email: "owner@shop.in", password: await bcrypt.hash("Owner@12345", 10), role: "admin", verified: true });
    adminToken = (await call("POST", "/api/auth/login", { body: { email: "owner@shop.in", password: "Owner@12345" } })).data.token;
});

test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("admin can mark a refund_pending order as refunded, once, and customers cannot", async () => {
    const customer = await phoneLogin("9111111111");
    const order = await makeOrder(customer._id, { paymentMethod: "Razorpay", paymentStatus: "refund_pending", status: "cancelled" });

    assert.equal((await call("PUT", `/api/orders/${order._id}/refunded`, { token: customer.token })).status, 403);
    assert.equal((await call("PUT", `/api/orders/${order._id}/refunded`)).status, 401);

    const done = await call("PUT", `/api/orders/${order._id}/refunded`, { token: adminToken, body: { refundId: " rfnd_ABC123 " } });
    assert.equal(done.status, 200);
    assert.equal(done.data.order.paymentStatus, "refunded");
    const saved = await Order.findById(order._id);
    assert.equal(saved.razorpayRefundId, "rfnd_ABC123");

    assert.equal((await call("PUT", `/api/orders/${order._id}/refunded`, { token: adminToken })).status, 400); // already done
    const paid = await makeOrder(customer._id, { paymentStatus: "paid" });
    assert.equal((await call("PUT", `/api/orders/${paid._id}/refunded`, { token: adminToken })).status, 400); // nothing to refund
    assert.equal((await call("PUT", `/api/orders/${new mongoose.Types.ObjectId()}/refunded`, { token: adminToken })).status, 404);
    assert.equal((await Order.findById(paid._id)).paymentStatus, "paid");
});

test("account deletion: needs confirmation, blocked while an order is active, then removes personal data", async () => {
    const me = await phoneLogin("9222222222");
    await User.updateOne({ _id: me._id }, { $set: { email: "riya@example.com", addresses: [{ ...address, phone: "9222222222", isDefault: true }] } });
    const active = await makeOrder(me._id, { status: "shipped" });

    assert.equal((await call("DELETE", "/api/me", { token: me.token })).status, 400);                         // no confirmation
    assert.equal((await call("DELETE", "/api/me", { token: me.token, body: { confirm: "delete" } })).status, 400); // must be exact
    const blocked = await call("DELETE", "/api/me", { token: me.token, body: { confirm: "DELETE" } });
    assert.equal(blocked.status, 409);                                                                        // order still on its way
    assert.match(blocked.data.message, /order in progress/i);
    assert.equal((await User.findById(me._id)).deletedAt, null);

    await Order.updateOne({ _id: active._id }, { $set: { status: "delivered" } });
    const done = await call("DELETE", "/api/me", { token: me.token, body: { confirm: "DELETE" } });
    assert.equal(done.status, 200);

    // the account row is emptied, but still there for the order history
    const row = await User.findById(me._id).select("+password").lean();
    assert.equal(row.username, "Deleted user");
    assert.equal(row.email, undefined);
    assert.equal(row.phone, undefined);
    assert.equal(row.password, undefined);
    assert.deepEqual(row.addresses, []);
    assert.ok(row.deletedAt);

    // the order is kept for accounting but no longer identifies the person
    const kept = await Order.findById(active._id);
    assert.equal(kept.totalPrice, 100);
    assert.equal(kept.address.fullName, "Deleted user");
    assert.equal(kept.address.street, "Removed");
    assert.equal(kept.contactPhone, "");
    assert.equal(kept.studentEmail, "");

    // the old login token stops working immediately
    assert.equal((await call("GET", "/api/me", { token: me.token })).status, 401);

    // the same phone number can sign up again as a brand-new customer
    const again = await phoneLogin("9222222222");
    assert.notEqual(String(again._id), String(me._id));
    assert.equal((await call("GET", "/api/me", { token: again.token })).status, 200);
});

test("admin accounts cannot be deleted through the customer endpoint", async () => {
    const res = await call("DELETE", "/api/me", { token: adminToken, body: { confirm: "DELETE" } });
    assert.equal(res.status, 400);
    assert.equal((await call("GET", "/api/me", { token: adminToken })).status, 200);
});
