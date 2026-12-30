const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { admin } = require("../middleware/adminMiddleware");
const validate = require("../middleware/validate");
const { optionalAuth } = require("../middleware/optionalAuth");
const { requireOrder } = require("../middleware/ownership");
const { orderLimiter, quoteLimiter } = require("../middleware/rateLimiters");
const {
    createOrder, quoteOrder, getOrders, myOrders, getOrderById, cancelMyOrder, updateOrderStatus, markPaid, markRefunded, reorder,
} = require("../controllers/orderController");

const router = express.Router();

router.route("/").post(protect, orderLimiter, validate.order, createOrder).get(protect, admin, getOrders);

// Fixed paths first, so "quote" and "myorders" are never mistaken for an order id
router.post("/quote", quoteLimiter, optionalAuth, validate.quote, quoteOrder);
router.get("/myorders", protect, myOrders);

router.get("/:id", protect, validate.objectIdParam(), requireOrder({ adminMayRead: true }), getOrderById);
router.route("/:id/cancel").put(protect, validate.objectIdParam(), requireOrder(), cancelMyOrder).post(protect, validate.objectIdParam(), requireOrder(), cancelMyOrder);
router.post("/:id/reorder", protect, validate.objectIdParam(), requireOrder(), reorder);
router.put("/:id/paid", protect, admin, validate.objectIdParam(), markPaid);
router.put("/:id/refunded", protect, admin, validate.objectIdParam(), markRefunded);
router.put("/:id/status", protect, admin, validate.objectIdParam(), validate.orderStatus, updateOrderStatus);

module.exports = router;
