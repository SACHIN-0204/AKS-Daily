const crypto = require("crypto");
const User = require("../models/User");
const sendEmail = require("../utils/sendEmail");
const { isStudentEmail } = require("../utils/pricing");
const { verifiedStudentEmail, canonicalStudentEmail } = require("../utils/student");

const CODE_VALID_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const hash = (email, code) => crypto.createHmac("sha256", process.env.JWT_SECRET).update(`student:${email}:${code}`).digest("hex");
const fail = (res, status, message) => res.status(status).json({ message });
const status = (user) => ({ eligible: Boolean(verifiedStudentEmail(user)), email: verifiedStudentEmail(user) });

// GET /api/me/student
const getStudentStatus = (req, res) => res.json(status(req.user));

// POST /api/me/student   body: { email }
const requestStudentCode = async (req, res) => {
    try {
        const typed = typeof req.body?.email === "string" ? req.body.email.trim() : "";
        if (typed.length > 254 || !isStudentEmail(typed)) return fail(res, 400, "Please enter a college email address.");
        const email = canonicalStudentEmail(typed);

        const { studentPending } = await User.findById(req.user._id).select("+studentPending");
        if (studentPending?.sentAt && Date.now() - studentPending.sentAt.getTime() < RESEND_AFTER_MS) {
            return fail(res, 429, "Please wait a minute before asking for another code.");
        }

        const code = String(crypto.randomInt(100000, 1000000));
        await User.updateOne({ _id: req.user._id }, {
            $set: { studentPending: { email, hash: hash(email, code), expiresAt: new Date(Date.now() + CODE_VALID_MS), sentAt: new Date(), attempts: 0 } },
        });
        await sendEmail(email, "Your AKS Daily student discount code", `<p>Your code is <strong>${code}</strong>. It is valid for 10 minutes.</p><p>If you did not ask for it, ignore this email.</p>`);
        res.json({ message: "We sent a code to your college email." });
    } catch (error) {
        console.error("requestStudentCode failed:", error.message);
        fail(res, 500, "We could not send the code right now. Please try again in a moment.");
    }
};

// POST /api/me/student/verify   body: { otp }
const verifyStudentCode = async (req, res) => {
    try {
        const code = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";
        if (!/^\d{6}$/.test(code)) return fail(res, 400, "Please enter the 6-digit code.");

        // Count the attempt before comparing, atomically, so parallel guesses cannot pass the limit
        const claimed = await User.findOneAndUpdate(
            { _id: req.user._id, "studentPending.attempts": { $lt: MAX_ATTEMPTS }, "studentPending.expiresAt": { $gt: new Date() } },
            { $inc: { "studentPending.attempts": 1 } },
            { new: true }
        ).select("+studentPending");
        if (!claimed) return fail(res, 400, "This code has expired. Please request a new one.");

        const { email, hash: expected } = claimed.studentPending;
        if (!crypto.timingSafeEqual(Buffer.from(hash(email, code)), Buffer.from(expected))) {
            return fail(res, 400, "That code is not correct.");
        }

        // One college inbox, one account. Checked only after ownership is proven, so it leaks nothing.
        const taken = await User.exists({ _id: { $ne: req.user._id }, $or: [{ studentEmail: email }, { email, verified: true }] });
        if (taken) return fail(res, 409, "This college email is already used by another account.");

        const user = await User.findByIdAndUpdate(
            req.user._id,
            { $set: { studentEmail: email, studentVerifiedAt: new Date() }, $unset: { studentPending: 1 } },
            { new: true }
        );
        res.json(status(user));
    } catch (error) {
        if (error.code === 11000) return fail(res, 409, "This college email is already used by another account.");
        console.error("verifyStudentCode failed:", error.message);
        fail(res, 500, "Something went wrong. Please try again.");
    }
};

module.exports = { getStudentStatus, requestStudentCode, verifyStudentCode };
