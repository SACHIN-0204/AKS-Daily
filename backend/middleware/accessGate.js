// Mounted on /api in front of every route. The per-route protect/admin middleware stays in place
// as a second layer.
const { accessFor, PUBLIC, ADMIN } = require("../config/accessPolicy");
const { protect } = require("./authMiddleware");
const { admin } = require("./adminMiddleware");

const accessGate = (req, res, next) => {
    const access = accessFor(req.method, req.path);
    // Unlisted: answer like any unknown URL
    if (!access) return res.status(404).json({ message: "Not found" });
    if (access === PUBLIC) return next();

    return protect(req, res, () => (access === ADMIN ? admin(req, res, next) : next()));
};

module.exports = { accessGate };
