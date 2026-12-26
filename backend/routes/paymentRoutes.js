const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { requireOrder } = require("../middleware/ownership");
const { paymentLimiter } = require("../middleware/rateLimiters");
const { createOrder, verifyPayment } = require("../controllers/paymentController");

// The webhook is mounted separately in index.js (it needs the raw request body).
const router = express.Router();

router.post("/order", protect, paymentLimiter, requireOrder({ idFrom: (req) => req.body?.orderId }), createOrder);
router.post("/verify", protect, paymentLimiter, verifyPayment);

module.exports = router;
