// Integration tests: forgot password (email code) and Google sign-in.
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
process.env.DISABLE_RATE_LIMIT = "true";
process.env.GOOGLE_CLIENT_ID = "test-client-id";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

// Stand in for the mail server before the controller loads it
const mail = [];
const mailPath = require.resolve("../utils/sendEmail");
require.cache[mailPath] = { id: mailPath, filename: mailPath, loaded: true, exports: async (to, subject, html) => mail.push({ to, html }) };

const User = require("../models/User");
const recovery = require("../controllers/recoveryController");

let server, base;
const call = async (path, body, token) => {
    const res = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const requestCode = async (email) => {
    mail.length = 0;
    const res = await call("/api/auth/forgot-password", { email });
    await pause(200);
    return { ...res, code: mail[0]?.html.match(/>(\d{6})</)[1] };
};
const makeUser = async (email, extra = {}) =>
    User.create({ email, password: await bcrypt.hash("Oldpass123", 10), verified: true, ...extra });
const google = (profile) => {
    recovery.verifier.verify = async () => ({ email_verified: true, ...profile });
    return call("/api/auth/google", { credential: "token" });
};

test.before(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
    await mongoose.connection.dropDatabase();
    await User.init();
    const app = express();
    app.use(express.json());
    app.use("/api/auth", require("../routes/authRoutes"));
    app.use("/api/me", require("../routes/meRoutes"));
    await new Promise((r) => { server = app.listen(0, r); });
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
});

test("reset: new password works, old one and old sessions do not, code is single use", async () => {
    await makeUser("riya@gmail.com");
    const oldToken = (await call("/api/auth/login", { email: "riya@gmail.com", password: "Oldpass123" })).data.token;
    await pause(1100); // token times are whole seconds
    const { code } = await requestCode("riya@gmail.com");
    const body = { email: "riya@gmail.com", otp: code, password: "Newpass123" };

    const done = await call("/api/auth/reset-password", body);
    assert.equal(done.status, 200);
    assert.equal((await call("/api/me", undefined, done.data.token)).status, 200);
    assert.equal((await call("/api/me", undefined, oldToken)).status, 401);
    assert.equal((await call("/api/auth/login", { email: body.email, password: "Oldpass123" })).status, 401);
    assert.equal((await call("/api/auth/login", { email: body.email, password: "Newpass123" })).status, 200);
    assert.equal((await call("/api/auth/reset-password", body)).status, 400);
});

test("reset: unknown and admin emails get the same reply and no email", async () => {
    await makeUser("boss@shop.in", { role: "admin" });
    for (const email of ["nobody@x.com", "boss@shop.in"]) {
        const res = await requestCode(email);
        assert.equal(res.status, 200);
        assert.equal(res.code, undefined);
    }
});

test("reset: five wrong guesses lock the code; a second request within a minute sends nothing", async () => {
    await makeUser("amit@gmail.com");
    const { code } = await requestCode("amit@gmail.com");
    assert.equal((await requestCode("amit@gmail.com")).code, undefined);
    const wrong = code === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) await call("/api/auth/reset-password", { email: "amit@gmail.com", otp: wrong, password: "Newpass123" });
    assert.equal((await call("/api/auth/reset-password", { email: "amit@gmail.com", otp: code, password: "Newpass123" })).status, 400);
});

test("google: creates an account once, then reuses it", async () => {
    const first = await google({ sub: "g1", email: "new@gmail.com", name: "New" });
    const second = await google({ sub: "g1", email: "new@gmail.com" });
    assert.equal(first.status, 200);
    assert.equal(first.data._id, second.data._id);
});

test("google: links Gmail accounts, drops the password of an unverified sign-up", async () => {
    const user = await makeUser("squat@gmail.com", { verified: false });
    const res = await google({ sub: "g2", email: "squat@gmail.com" });
    assert.equal(res.data._id, String(user._id));
    assert.equal((await call("/api/auth/login", { email: "squat@gmail.com", password: "Oldpass123" })).status, 401);
});

test("google: refuses admins, unverified Google emails and non-authoritative linking", async () => {
    await makeUser("chef@gmail.com", { role: "admin" });
    await makeUser("dev@company.in");
    assert.equal((await google({ sub: "g3", email: "chef@gmail.com" })).status, 403);
    assert.equal((await google({ sub: "g4", email: "dev@company.in" })).status, 403);
    assert.equal((await google({ sub: "g5", email: "x@gmail.com", email_verified: false })).status, 401);
});
