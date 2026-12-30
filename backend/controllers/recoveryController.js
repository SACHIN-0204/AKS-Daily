// Getting back in after forgetting a password:
//   1. email code  -> choose a new password -> signed in
//   2. Google      -> signed in (also works as a normal sign-in)
// Admin accounts can use neither: they are reset with scripts/create-admin.js.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const sendEmail = require('../utils/sendEmail');

const CODE_VALID_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;

const googleClient = new OAuth2Client();

// The purpose and email are part of the hash, so this code is useless anywhere else
const hashCode = (email, code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET || '').update(`reset:${email}:${code}`).digest('hex');

const session = (user) => ({
  _id: user._id,
  username: user.username,
  name: user.username,
  email: user.email,
  phone: user.phone,
  role: user.role,
  token: jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '30d' }),
});

const sendResetCode = async (email) => {
  const user = await User.findOne({ email }).select('+resetSentAt +resetSendCount +resetWindowStart');
  if (!user || user.deletedAt || user.role === 'admin') return;

  // Limits per account, so changing IP address does not buy more emails or more guesses
  const now = Date.now();
  if (user.resetSentAt && now - user.resetSentAt.getTime() < RESEND_COOLDOWN_MS) return;
  const sameWindow = user.resetWindowStart && now - user.resetWindowStart.getTime() < 60 * 60 * 1000;
  if (sameWindow && user.resetSendCount >= MAX_SENDS_PER_HOUR) return;

  const code = crypto.randomInt(100000, 1000000).toString();
  await User.updateOne({ _id: user._id }, {
    $set: {
      resetHash: hashCode(email, code),
      resetExpires: new Date(now + CODE_VALID_MS),
      resetAttempts: 0,
      resetSentAt: new Date(now),
      resetSendCount: sameWindow ? user.resetSendCount + 1 : 1,
      resetWindowStart: sameWindow ? user.resetWindowStart : new Date(now),
    },
  });

  // No username in this email: anyone can set it at sign-up, so it must not be placed into HTML
  await sendEmail(email, 'Reset your password - AKS Daily', `
    <p>Your AKS Daily password reset code is:</p>
    <p style="font-size:32px;font-weight:bold;letter-spacing:8px">${code}</p>
    <p>It expires in <strong>10 minutes</strong>. If you did not ask for this, ignore this email.</p>
  `);
};

// @route POST /api/auth/forgot-password   body: { email }
const forgotPassword = (req, res) => {
  // Same reply, sent at once, whether or not the account exists, so emails cannot be probed
  res.status(200).json({ message: 'If an account exists for this email, a reset code has been sent.' });
  sendResetCode(req.body.email).catch((e) => console.error('Password reset email failed:', e.message));
};

// @route POST /api/auth/reset-password   body: { email, otp, password }
const resetPassword = async (req, res) => {
  const { email, otp, password } = req.body;
  const invalid = () => res.status(400).json({ message: 'Invalid or expired code. Please request a new one.' });

  try {
    const user = await User.findOne({ email }).select('+resetHash +resetExpires');
    if (!user || user.deletedAt || user.role === 'admin' || !user.resetHash || user.resetExpires < new Date()) return invalid();

    // Count the attempt before checking it, atomically, so parallel guesses cannot pass the limit
    const claimed = await User.updateOne(
      { _id: user._id, resetAttempts: { $not: { $gte: MAX_ATTEMPTS } } },
      { $inc: { resetAttempts: 1 } }
    );
    if (claimed.modifiedCount !== 1) return invalid();

    const given = hashCode(email, otp);
    if (!crypto.timingSafeEqual(Buffer.from(user.resetHash), Buffer.from(given))) return invalid();

    // Filtering on the hash makes the code single use
    const updated = await User.findOneAndUpdate(
      { _id: user._id, resetHash: given },
      {
        $set: {
          password: await bcrypt.hash(password, 10),
          passwordChangedAt: new Date(),
          verified: true, // the code proved the email belongs to them
          lastLoginAt: new Date(),
        },
        $unset: { resetHash: 1, resetExpires: 1, resetAttempts: 1, otp: 1, otpExpires: 1 },
      },
      { returnDocument: 'after' }
    );
    if (!updated) return invalid();

    res.status(200).json(session(updated));
  } catch (error) {
    console.error('resetPassword error:', error.message);
    res.status(500).json({ message: 'Something went wrong. Please try again.' });
  }
};

// Returns the verified contents of a Google ID token. Throws if it was not issued by Google for this site.
const verifyGoogleToken = async (idToken) => {
  const ticket = await googleClient.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID });
  return ticket.getPayload();
};

// @route POST /api/auth/google   body: { credential }
const googleLogin = async (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) {
    return res.status(503).json({ message: 'Google sign-in is not available right now.' });
  }
  const { credential } = req.body || {};
  if (typeof credential !== 'string' || !credential || credential.length > 5000) {
    return res.status(400).json({ message: 'Google sign-in failed. Please try again.' });
  }

  let profile;
  try {
    profile = await module.exports.verifier.verify(credential);
  } catch (error) {
    console.error('Google token rejected:', error.message);
    return res.status(401).json({ message: 'Google sign-in failed. Please try again.' });
  }
  if (!profile?.sub || !profile.email || profile.email_verified !== true) {
    return res.status(401).json({ message: 'Google sign-in failed. Please try again.' });
  }

  try {
    const email = profile.email.toLowerCase();
    let user = await User.findOne({ googleId: profile.sub });

    if (!user) {
      user = await User.findOne({ email }).select('+password');
      if (user) {
        // Google is only the authority for Gmail and Workspace addresses. For others it may have
        // checked the mailbox long ago, so that is not enough to open an existing account.
        if (!email.endsWith('@gmail.com') && !profile.hd) {
          return res.status(403).json({ message: 'For this email address, please use "Forgot password" to get a code.' });
        }
        if (user.role === 'admin') return res.status(403).json({ message: 'Admin accounts sign in with email and password.' });
        // An unverified sign-up may have been started by someone else: drop the password they chose
        if (!user.verified) {
          user.password = undefined;
          user.otp = undefined;
          user.otpExpires = undefined;
          user.passwordChangedAt = new Date();
        }
        user.googleId = profile.sub;
        user.verified = true;
      } else {
        user = new User({ username: String(profile.name || 'Customer').slice(0, 60), email, googleId: profile.sub, verified: true });
      }
    }

    if (user.deletedAt || user.role === 'admin') {
      return res.status(403).json({ message: 'Admin accounts sign in with email and password.' });
    }
    user.lastLoginAt = new Date();
    await user.save();
    res.status(200).json(session(user));
  } catch (error) {
    console.error('googleLogin error:', error.message);
    res.status(500).json({ message: 'Something went wrong. Please try again.' });
  }
};

// `verifier` is an object so tests can stand in for Google
module.exports = { forgotPassword, resetPassword, googleLogin, verifier: { verify: verifyGoogleToken } };
