// Who gets the student discount. Decided ONLY from what the server has proven: the customer
// received a code at a college email address. An address typed at checkout proves nothing.
const { isStudentEmail, normalizeEmail } = require("./pricing");

const VALID_DAYS = 365;

// name+anything@college.ac.in is the same inbox as name@college.ac.in
const canonicalStudentEmail = (email) => normalizeEmail(email).replace(/\+[^@]*@/, "@");

// The verified college address this account may use today, or "" if none
const verifiedStudentEmail = (user, now = Date.now()) => {
    if (!user) return "";
    // Signed up with a college email: already proven by the registration code
    if (user.verified && user.email && isStudentEmail(user.email)) return user.email;
    const fresh = user.studentVerifiedAt && now - user.studentVerifiedAt.getTime() < VALID_DAYS * 864e5;
    return fresh && isStudentEmail(user.studentEmail) ? user.studentEmail : "";
};

module.exports = { verifiedStudentEmail, canonicalStudentEmail, VALID_DAYS };
