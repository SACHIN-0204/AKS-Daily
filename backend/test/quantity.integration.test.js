// Boundary values for quantities and stock, at the API and in the database itself.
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
    NODE_ENV: "test", JWT_SECRET: "quantity-test-jwt-secret-quantity-test-12", DISABLE_RATE_LIMIT: "true",
    DELIVERY_SLOTS: "off", SERVICE_PINCODES: "",
});

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../index");
const User = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { applyConstraints } = require("../utils/dbConstraints");

let server, base, buyer, admin, product;
const address = { fullName: "Riya", street: "12 MG Road", city: "Indore", state: "MP", zipCode: "452001" };
const call = async (method, path, { as, body } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${jwt.sign({ id: as._id }, process.env.JWT_SECRET)}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const line = (quantity) => ({ productId: String(product._id), quantity });
const place = (orderItems) => call("POST", "/orders", { as: buyer, body: { orderItems, address, contactPhone: "9876543210" } });
const quote = (orderItems) => call("POST", "/orders/quote", { body: { orderItems } });
const stock = async () => (await Product.findById(product._id)).stock;
const newProduct = (extra = {}) => Product.create({ name: "Atta", description: "Flour", category: "Staples", price: 10, stock: 500, imageUrl: "x", ...extra });

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await applyConstraints(mongoose.connection.db);
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
    buyer = await User.create({ username: "B", email: "b@shop.in", verified: true });
    admin = await User.create({ username: "A", email: "a@shop.in", verified: true, role: "admin" });
});
test.beforeEach(async () => {
    await Order.deleteMany({});
    await Product.deleteMany({});
    product = await newProduct();
});
test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("anything but a whole number from 1 to 99 is refused by quote and order", async () => {
    for (const quantity of [0, -1, 100, 1.5, 0.999, 1e308, "2", "", true, false, null, [2], {}, undefined]) {
        for (const res of [await quote([line(quantity)]), await place([line(quantity)])]) {
            assert.equal(res.status, 400, JSON.stringify(quantity));
        }
    }
    assert.equal(await Order.countDocuments(), 0);
    assert.equal(await stock(), 500);
});

test("1 and 99 are accepted", async () => {
    for (const quantity of [1, 99]) assert.equal((await place([line(quantity)])).status, 201, String(quantity));
    assert.equal(await stock(), 400);
});

test("repeating a product cannot get past the limit, whatever the letter case of its id", async () => {
    const upper = { productId: String(product._id).toUpperCase(), quantity: 50 };
    assert.equal((await place([line(50), line(50)])).status, 400);
    assert.equal((await place([line(50), upper])).status, 400);
    const ok = await place([line(50), { ...upper, quantity: 49 }]);
    assert.equal(ok.status, 201);
    assert.deepEqual(ok.data.order.orderItems.map((i) => i.quantity), [99]);
});

test("an order holds 1 to 50 lines", async () => {
    const many = await Promise.all(Array.from({ length: 51 }, () => newProduct()));
    const lines = many.map((p) => ({ productId: String(p._id), quantity: 1 }));
    assert.equal((await place([])).status, 400);
    assert.equal((await place(lines)).status, 400);
    assert.equal((await place(lines.slice(0, 50))).status, 201);
});

test("exactly the remaining stock can be bought, one more cannot", async () => {
    await Product.updateOne({ _id: product._id }, { stock: 5 });
    assert.equal((await place([line(6)])).status, 409);
    assert.equal((await place([line(5)])).status, 201);
    assert.equal(await stock(), 0);
    assert.equal((await place([line(1)])).status, 409);
});

test("cancelling returns the stock exactly once, even when requested many times together", async () => {
    const id = (await place([line(10)])).data.order._id;
    await Promise.all(Array.from({ length: 8 }, () => call("POST", `/orders/${id}/cancel`, { as: buyer })));
    assert.equal(await stock(), 500);
});

test("reorder never offers more than the limit", async () => {
    const id = (await place([line(99)])).data.order._id;
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { "orderItems.0.quantity": 150 } }, { bypassDocumentValidation: true });
    const res = await call("POST", `/orders/${id}/reorder`, { as: buyer });
    assert.equal(res.data.items[0].quantity, 99);
});

test("a refund record takes no amount or quantity", async () => {
    const id = (await place([line(1)])).data.order._id;
    await Order.updateOne({ _id: id }, { paymentStatus: "refund_pending" });
    for (const body of [{ amount: 1 }, { quantity: -1 }, { refundId: "r", amount: 1e9 }]) {
        assert.equal((await call("PUT", `/orders/${id}/refunded`, { as: admin, body })).status, 400);
    }
    assert.equal((await call("PUT", `/orders/${id}/refunded`, { as: admin })).status, 200);
    assert.equal((await call("PUT", `/orders/${id}/refunded`, { as: admin })).status, 400); // only once
});

test("admin stock must be a plain whole number from 0 to 1000000", async () => {
    const put = (body) => call("PUT", `/products/${product._id}`, { as: admin, body });
    for (const value of ["-1", "1.5", "1e3", "0x10", " ", "abc", "1000001", -1, 2.5]) {
        assert.equal((await put({ stock: value })).status, 400, JSON.stringify(value));
    }
    for (const value of ["0", "1000000"]) assert.equal((await put({ stock: value })).status, 200, value);
});

test("saving an out-of-date stock figure does not undo a sale", async () => {
    await place([line(3)]); // the admin's screen still shows 500
    const put = (body) => call("PUT", `/products/${product._id}`, { as: admin, body });
    assert.equal((await put({ stock: "600", expectedStock: "500" })).status, 409);
    assert.equal(await stock(), 497);
    assert.equal((await put({ stock: "600", expectedStock: "497" })).status, 200);
});

test("the database itself rejects impossible stock and quantities", async () => {
    const products = mongoose.connection.db.collection("products");
    for (const change of [{ $inc: { stock: -501 } }, { $set: { stock: 1.5 } }, { $set: { stock: "5" } }, { $set: { price: -1 } }]) {
        await assert.rejects(products.updateOne({ _id: product._id }, change), /validation/i, JSON.stringify(change));
    }
    const orders = mongoose.connection.db.collection("orders");
    const item = (quantity) => ({ productId: product._id, quantity, price: 10 });
    for (const orderItems of [[item(0)], [item(-1)], [item(1.5)], [item(100)], [item("1")], [], Array(51).fill(item(1))]) {
        await assert.rejects(orders.insertOne({ orderItems, totalPrice: 10 }), /validation/i);
    }
    await orders.insertOne({ orderItems: [item(1)], totalPrice: 10 });
    await orders.insertOne({ orderItems: [item(99)], totalPrice: 990 });
});
