const express = require("express");
const router = express.Router();
const { registerUser, verifyOtp, resendOtp, loginUser, getUser, requestPhoneOtp, verifyPhoneOtp } = require("../controllers/authController.js");
const { forgotPassword, resetPassword, googleLogin } = require("../controllers/recoveryController.js");
const { protect } = require("../middleware/authMiddleware.js");
const { admin } = require("../middleware/adminMiddleware.js");
const validate = require("../middleware/validate.js");
const { authLimiter, otpEmailLimiter, phoneOtpLimiter } = require("../middleware/rateLimiters.js");

router.post("/register", otpEmailLimiter, validate.register, registerUser);
router.post("/verify-otp", authLimiter, validate.verifyEmailOtp, verifyOtp);
router.post("/resend-otp", otpEmailLimiter, validate.emailOnly, resendOtp);
router.post("/login", authLimiter, validate.login, loginUser);
router.post("/otp/request", phoneOtpLimiter, validate.phoneBody, requestPhoneOtp);
router.post("/otp/verify", authLimiter, validate.phoneBody, verifyPhoneOtp);
router.post("/forgot-password", otpEmailLimiter, validate.emailOnly, forgotPassword);
router.post("/reset-password", authLimiter, validate.resetPassword, resetPassword);
router.post("/google", authLimiter, googleLogin);
router.get("/users", protect, admin, getUser);

module.exports = router;
