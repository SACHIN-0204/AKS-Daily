// For public endpoints whose answer depends on who is asking (the price quote). A missing or bad
// token simply means "guest": it never unlocks anything.
const jwt = require("jsonwebtoken");
const User = require("../models/User");

const optionalAuth = async (req, res, next) => {
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
        try {
            const { id, iat } = jwt.verify(header.slice(7), process.env.JWT_SECRET, { algorithms: ["HS256"] });
            const user = await User.findById(id);
            if (user && !user.deletedAt && !user.isStaleToken(iat)) req.user = user;
        } catch {
            // guest
        }
    }
    next();
};

module.exports = { optionalAuth };
