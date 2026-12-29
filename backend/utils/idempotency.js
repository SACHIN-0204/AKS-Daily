// "Place order" sent twice (lost connection, double tap) must create one order.
// The browser sends an Idempotency-Key header and repeats it when it retries the same request.
const crypto = require("crypto");

const KEY = /^[A-Za-z0-9_-]{16,100}$/;

const readKey = (req) => {
    const key = req.get("Idempotency-Key");
    if (key === undefined) return {};
    if (!KEY.test(key)) return { error: "Invalid Idempotency-Key" };
    // req.body is already normalised by validate.order
    return { key, hash: crypto.createHash("sha256").update(JSON.stringify(req.body)).digest("hex") };
};

module.exports = { readKey };
