// Object-level authorization: WHOSE record is this? (accessGate only answers who may call the endpoint.)
// Handlers behind requireOrder use req.order and never look an order up by a raw client id.
const mongoose = require("mongoose");
const Order = require("../models/Order");

const requireOrder = ({ adminMayRead = false, idFrom = (req) => req.params.id } = {}) => {
    const guard = async (req, res, next) => {
        const id = idFrom(req);
        if (typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: "Invalid order id" });
        }
        try {
            const filter = { _id: id };
            if (!(adminMayRead && req.user.role === "admin")) filter.user = req.user._id;
            const order = await Order.findOne(filter);
            // Someone else's order looks exactly like one that does not exist
            if (!order) return res.status(404).json({ message: "Order not found" });
            req.order = order;
        } catch (error) {
            console.error("Order access check failed:", error.message);
            return res.status(500).json({ message: "Something went wrong. Please try again." });
        }
        next();
    };
    guard.objectRule = adminMayRead ? "owner-or-admin" : "owner"; // read by the tests
    return guard;
};

module.exports = { requireOrder };
