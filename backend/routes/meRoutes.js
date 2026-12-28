const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { getMe, updateMe, deleteMe, listAddresses, addAddress, updateAddress, deleteAddress } = require("../controllers/meController");
const { getStudentStatus, requestStudentCode, verifyStudentCode } = require("../controllers/studentController");
const { otpEmailLimiter, authLimiter } = require("../middleware/rateLimiters");

const router = express.Router();

router.use(protect);
router.route("/").get(getMe).put(updateMe).delete(deleteMe);
router.route("/addresses").get(listAddresses).post(addAddress);
router.route("/addresses/:id").put(updateAddress).delete(deleteAddress);

router.route("/student").get(getStudentStatus).post(otpEmailLimiter, requestStudentCode);
router.post("/student/verify", authLimiter, verifyStudentCode);

module.exports = router;
