const jwt = require('jsonwebtoken');
const User = require('../models/User');

const protect = async (req, res, next) => {
    // Already verified earlier in this request (middleware/accessGate.js). Only server code sets req.user.
    if (req.user) return next();

    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Not authorized, no token' });
    }

    let decoded;
    try {
        decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
        return res.status(401).json({ message: 'Not authorized, token failed' });
    }

    let user;
    try {
        // Read on every request, so a demoted or deleted account loses access immediately
        user = await User.findById(decoded.id);
    } catch (error) {
        if (error.name === 'CastError') return res.status(401).json({ message: 'Not authorized, token failed' });
        // A database problem still denies access, but must not look like "you are signed out"
        console.error('Auth lookup failed:', error.message);
        return res.status(503).json({ message: 'Please try again in a moment.' });
    }
    if (!user || user.deletedAt) {
        return res.status(401).json({ message: 'Not authorized, user no longer exists' });
    }

    if (user.isStaleToken(decoded.iat)) {
        return res.status(401).json({ message: 'Your password was changed. Please log in again.' });
    }

    req.user = user;
    // Private responses must not be kept by browsers or shared caches
    res.setHeader('Cache-Control', 'no-store');
    next();
};

module.exports = { protect };
