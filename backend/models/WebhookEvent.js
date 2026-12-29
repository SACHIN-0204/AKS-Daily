const mongoose = require("mongoose");

// Webhook messages already handled. Razorpay repeats deliveries; a repeat must do nothing.
// The id is a hash of the signed body, so it cannot be forged through an unsigned header.
const schema = new mongoose.Schema({
    _id: String,
    event: String,
    createdAt: { type: Date, default: Date.now, expires: 30 * 24 * 60 * 60 },
});

module.exports = mongoose.model("WebhookEvent", schema);
