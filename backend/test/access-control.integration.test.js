// Access control against a real database: wrong role, someone else's data, revoked accounts.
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

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "access-test-jwt-secret-access-test-jwt-secret-1234";
process.env.RAZORPAY_KEY_SECRET = "rzp_secret_for_tests";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SMS_PROVIDER = "console";
process.env.DELIVERY_SLOTS = "off";
process.env.SERVICE_PINCODES = "";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../index");
const User = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const PhoneOtp = require("../models/PhoneOtp");
const { RULES, ADMIN } = require("../config/accessPolicy");

let server, base, admin, owner, intruder, product, hidden, order, addressId;
const tokenFor = (user) => jwt.sign({ id: user._id }, process.env.JWT_SECRET);
const address = { fullName: "Riya Sharma", street: "12 MG Road", city: "Indore", state: "Madhya Pradesh", zipCode: "452001" };
const call = async (method, path, { as, body } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${tokenFor(as)}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
};
const snapshot = async () => JSON.stringify({
    users: await User.find().sort({ _id: 1 }).lean(),
    products: await Product.find().sort({ _id: 1 }).lean(),
    orders: await Order.find().sort({ _id: 1 }).lean(),
});

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await User.syncIndexes();
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;

    admin = await User.create({ username: "boss", email: "boss@shop.in", role: "admin", verified: true });
    owner = await User.create({ username: "Riya", email: "riya@shop.in", verified: true, addresses: [address] });
    intruder = await User.create({ username: "Mallory", email: "m@shop.in", verified: true });
    addressId = String(owner.addresses[0]._id);
    product = await Product.create({ name: "Atta", description: "Flour", category: "Staples", price: 100, stock: 50, imageUrl: "x", imagePublicId: "secret-id" });
    hidden = await Product.create({ name: "Unreleased", description: "Soon", category: "Staples", price: 777, stock: 5, imageUrl: "x", isActive: false });
    order = await Order.create({
        user: owner._id, orderItems: [{ productId: product._id, quantity: 1, price: 100 }], totalPrice: 100,
        address, paymentMethod: "Razorpay", paymentStatus: "payment_pending", razorpayOrderId: "order_owner",
    });
});

test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("a normal customer gets 403 on every admin endpoint and nothing changes", async () => {
    const before = await snapshot();
    for (const [method, path] of RULES.filter(([, , a]) => a === ADMIN)) {
        const target = path.startsWith("/products") ? product._id : order._id;
        const res = await call(method, path.replace(":id", target), {
            as: intruder, body: method === "GET" ? undefined : { status: "delivered", price: 1, role: "admin" },
        });
        assert.equal(res.status, 403, `${method} ${path}`);
    }
    assert.equal(await snapshot(), before);
});

test("the admin can use admin endpoints, and private answers are not cacheable", async () => {
    for (const path of ["/analytics", "/orders", "/auth/users", "/products/admin/all"]) {
        const res = await call("GET", path, { as: admin });
        assert.equal(res.status, 200, path);
        assert.equal(res.headers.get("cache-control"), "no-store");
    }
});

test("another customer cannot read or act on someone's order", async () => {
    const before = await snapshot();
    const id = order._id;
    for (const [method, path] of [["GET", `/orders/${id}`], ["PUT", `/orders/${id}/cancel`], ["POST", `/orders/${id}/cancel`], ["POST", `/orders/${id}/reorder`]]) {
        assert.equal((await call(method, path, { as: intruder })).status, 404, `${method} ${path}`);
    }
    assert.equal((await call("POST", "/payments/order", { as: intruder, body: { orderId: String(id) } })).status, 404);

    const signature = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update("order_owner|pay_1").digest("hex");
    const paid = await call("POST", "/payments/verify", { as: intruder, body: { razorpay_order_id: "order_owner", razorpay_payment_id: "pay_1", razorpay_signature: signature } });
    assert.equal(paid.status, 404);

    assert.deepEqual((await call("GET", "/orders/myorders", { as: intruder })).data.orders, []);
    assert.equal(await snapshot(), before);
});

test("another customer cannot touch someone's saved address", async () => {
    const before = await snapshot();
    assert.equal((await call("PUT", `/me/addresses/${addressId}`, { as: intruder, body: address })).status, 404);
    assert.equal((await call("DELETE", `/me/addresses/${addressId}`, { as: intruder })).status, 404);
    assert.equal(await snapshot(), before);
});

test("a customer cannot give themselves the admin role", async () => {
    assert.equal((await call("PUT", "/me", { as: intruder, body: { username: "M", role: "admin" } })).status, 200);
    assert.equal((await User.findById(intruder._id)).role, "user");
});

test("hidden products are invisible to the public but editable by the admin", async () => {
    assert.equal((await call("GET", `/products/${hidden._id}`)).status, 404);
    assert.equal((await call("GET", `/products/${hidden._id}`, { as: intruder })).status, 404);
    assert.equal((await call("GET", `/products/admin/${hidden._id}`, { as: admin })).data.name, "Unreleased");

    const quote = await call("POST", "/orders/quote", { body: { orderItems: [{ productId: String(hidden._id), quantity: 1 }] } });
    assert.equal(quote.data.itemsTotal, 0);
    assert.ok(!JSON.stringify(quote.data).includes("Unreleased"));

    const visible = await call("GET", `/products/${product._id}`);
    assert.equal(visible.status, 200);
    assert.equal(visible.data.imagePublicId, undefined);
});

test("a demoted or deleted account loses access with its old token", async () => {
    const temp = await User.create({ username: "temp", email: "t@shop.in", role: "admin", verified: true });
    assert.equal((await call("GET", "/analytics", { as: temp })).status, 200);
    await User.updateOne({ _id: temp._id }, { role: "user" });
    assert.equal((await call("GET", "/analytics", { as: temp })).status, 403);
    await User.updateOne({ _id: temp._id }, { deletedAt: new Date() });
    assert.equal((await call("GET", "/me", { as: temp })).status, 401);
});

// Fire many guesses at once: only 5 may ever be compared with the code
const burst = async (path, body) => {
    // Open the connections and database pool first, so the guesses really do arrive together
    await Promise.all(Array.from({ length: 25 }, () => call("GET", "/products")));
    const results = await Promise.all(Array.from({ length: 25 }, () => call("POST", path, { body })));
    return results.filter((r) => r.status === 400).length;
};

test("parallel guesses cannot exceed the phone code attempt limit", async () => {
    await PhoneOtp.create({ phone: "9876543210", otpHash: "x", expiresAt: new Date(Date.now() + 60000) });
    assert.equal(await burst("/auth/otp/verify", { phone: "9876543210", otp: "000000" }), 5);
});

test("parallel guesses cannot exceed the email code attempt limit", async () => {
    await User.create({ username: "new", email: "new@shop.in", otp: "x", otpExpires: new Date(Date.now() + 60000) });
    assert.equal(await burst("/auth/verify-otp", { email: "new@shop.in", otp: "000000", password: "Passw0rd1" }), 5);
});
