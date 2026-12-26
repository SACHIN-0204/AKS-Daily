// Cross-account isolation: two real customers, and each tries to reach the other's records.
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
process.env.JWT_SECRET = "isolation-test-jwt-secret-isolation-test-1234";
process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_secret_for_tests";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.DELIVERY_SLOTS = "off";
process.env.SERVICE_PINCODES = "";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../index");
const User = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");

let server, base, admin, product;
const people = {}; // { A: { user, order, addressId }, B: ... }
const PAIRS = [["A", "B"], ["B", "A"]]; // [attacker, victim]
const missing = String(new mongoose.Types.ObjectId());
const sign = (text) => crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(text).digest("hex");

const call = async (method, path, { as, body } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${jwt.sign({ id: as._id }, process.env.JWT_SECRET)}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const snapshot = async () => JSON.stringify([
    await User.find().sort({ _id: 1 }).lean(),
    await Order.find().sort({ _id: 1 }).lean(),
    await Product.find().sort({ _id: 1 }).lean(),
]);
const addressFor = (name) => ({ fullName: name, street: `${name} Road`, city: "Indore", state: "Madhya Pradesh", zipCode: "452001" });

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await User.syncIndexes();
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;

    admin = await User.create({ username: "boss", email: "boss@shop.in", role: "admin", verified: true });
    product = await Product.create({ name: "Atta", description: "Flour", category: "Staples", price: 100, stock: 50, imageUrl: "x" });
    for (const key of ["A", "B"]) {
        const user = await User.create({ username: key, email: `${key}@shop.in`, verified: true, addresses: [addressFor(key)] });
        const order = await Order.create({
            user: user._id, orderItems: [{ productId: product._id, quantity: 1, price: 100 }], totalPrice: 100,
            address: addressFor(key), contactPhone: "9876543210",
            paymentMethod: "Razorpay", paymentStatus: "payment_pending", razorpayOrderId: `order_${key}`,
        });
        people[key] = { user, order: String(order._id), addressId: String(user.addresses[0]._id) };
    }
});

test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

const ORDER_REQUESTS = (id) => [
    ["GET", `/orders/${id}`],
    ["PUT", `/orders/${id}/cancel`],
    ["POST", `/orders/${id}/cancel`],
    ["POST", `/orders/${id}/reorder`],
    ["POST", "/payments/order", { orderId: id }],
];

for (const [me, them] of PAIRS) {
    test(`${me} cannot reach ${them}'s order, and cannot tell that it exists`, async () => {
        const before = await snapshot();
        const real = ORDER_REQUESTS(people[them].order);
        const fake = ORDER_REQUESTS(missing);
        for (let i = 0; i < real.length; i++) {
            const [method, path, body] = real[i];
            const foreign = await call(method, path, { as: people[me].user, body });
            const nothing = await call(fake[i][0], fake[i][1], { as: people[me].user, body: fake[i][2] });
            assert.equal(foreign.status, 404, `${method} ${path}`);
            assert.deepEqual(foreign, nothing, `${method} ${path}`);
        }
        assert.equal(await snapshot(), before);
    });

    test(`${me} cannot change ${them}'s address`, async () => {
        const before = await snapshot();
        const path = `/me/addresses/${people[them].addressId}`;
        assert.equal((await call("PUT", path, { as: people[me].user, body: addressFor("Hacked") })).status, 404);
        assert.equal((await call("DELETE", path, { as: people[me].user })).status, 404);
        assert.equal(await snapshot(), before);
    });

    test(`${me}'s lists contain only ${me}'s records, whatever the query says`, async () => {
        const other = people[them].user._id;
        const orders = await call("GET", `/orders/myorders?user=${other}&userId=${other}`, { as: people[me].user });
        assert.deepEqual(orders.data.orders.map((o) => o._id), [people[me].order]);
        const addresses = await call("GET", `/me/addresses?userId=${other}`, { as: people[me].user });
        assert.deepEqual(addresses.data.addresses.map((a) => a._id), [people[me].addressId]);
        assert.equal((await call("GET", `/me?id=${other}`, { as: people[me].user })).data.username, me);
    });

    test(`${me} cannot confirm payment on ${them}'s order, even with a correct signature`, async () => {
        const before = await snapshot();
        const body = { razorpay_order_id: `order_${them}`, razorpay_payment_id: "pay_x", razorpay_signature: sign(`order_${them}|pay_x`) };
        assert.equal((await call("POST", "/payments/verify", { as: people[me].user, body })).status, 404);
        // A signature issued for my own order cannot be moved onto theirs
        const moved = { ...body, razorpay_signature: sign(`order_${me}|pay_x`) };
        assert.equal((await call("POST", "/payments/verify", { as: people[me].user, body: moved })).status, 400);
        assert.equal(await snapshot(), before);
    });
}

test("owner ids sent in a request body are ignored", async () => {
    const { A, B } = people;
    const spoof = { _id: String(B.user._id), id: String(B.user._id), user: String(B.user._id), userId: String(B.user._id) };
    const bBefore = JSON.stringify([await User.findById(B.user._id).lean(), await Order.find({ user: B.user._id }).lean()]);

    assert.equal((await call("PUT", "/me", { as: A.user, body: { ...spoof, username: "A2" } })).status, 200);
    assert.equal((await call("POST", "/me/addresses", { as: A.user, body: { ...spoof, ...addressFor("Second") } })).status, 201);
    const placed = await call("POST", "/orders", {
        as: A.user,
        body: { ...spoof, orderItems: [{ productId: String(product._id), quantity: 1 }], address: addressFor("A"), contactPhone: "9876543210" },
    });
    assert.equal(placed.status, 201);
    assert.equal(placed.data.order.user, String(A.user._id));
    assert.equal(JSON.stringify([await User.findById(B.user._id).lean(), await Order.find({ user: B.user._id }).lean()]), bBefore);
});

test("owners still reach their own records, and an admin can read but not act as the customer", async () => {
    const { A } = people;
    assert.equal((await call("GET", `/orders/${A.order}`, { as: A.user })).data.canCancel, true);
    const seen = await call("GET", `/orders/${A.order}`, { as: admin });
    assert.equal(seen.status, 200);
    assert.equal(seen.data.canCancel, false);
    assert.equal((await call("PUT", `/orders/${A.order}/cancel`, { as: admin })).status, 404);
    assert.equal((await call("POST", "/payments/order", { as: admin, body: { orderId: A.order } })).status, 404);
    // Reuses the stored Razorpay order, so no call leaves the machine
    assert.equal((await call("POST", "/payments/order", { as: A.user, body: { orderId: A.order } })).data.id, "order_A");
    assert.equal((await call("POST", "/payments/order", { as: A.user, body: { orderId: { $ne: null } } })).status, 400);
    assert.equal((await call("POST", `/orders/${A.order}/reorder`, { as: A.user })).status, 200);
    assert.equal((await call("PUT", `/orders/${A.order}/cancel`, { as: A.user })).status, 200);
});

test("re-registering someone's unverified email cannot choose their password", async () => {
    const hash = (p) => bcrypt.hash(p, 4);
    const code = (otp) => crypto.createHmac("sha256", process.env.JWT_SECRET).update(otp).digest("hex");
    // The state after the victim signed up and someone else then re-registered the same email:
    // the stored password is the other person's, and the newest code is in the victim's inbox.
    await User.create({ username: "v", email: "v@shop.in", password: await hash("Attacker123"), otp: code("123456"), otpExpires: new Date(Date.now() + 60000) });
    const verify = (body) => call("POST", "/auth/verify-otp", { body: { email: "v@shop.in", otp: "123456", ...body } });

    assert.equal((await verify({})).status, 400);
    const res = await verify({ password: "Victim12345" });
    assert.equal(res.status, 400);
    assert.equal(res.data.token, undefined);
    assert.equal((await User.findOne({ email: "v@shop.in" })).verified, false);

    await User.updateOne({ email: "v@shop.in" }, { password: await hash("Victim12345") });
    assert.ok((await verify({ password: "Victim12345" })).data.token);
});
