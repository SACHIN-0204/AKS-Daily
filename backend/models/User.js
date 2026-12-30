const mongoose = require('mongoose');

const addressSchema = new mongoose.Schema(
    {
        label: { type: String, enum: ['Home', 'Work', 'Other'], default: 'Home' },
        fullName: { type: String, required: true, trim: true, maxlength: 100 },
        phone: { type: String, default: '' },
        street: { type: String, required: true, trim: true, maxlength: 250 },
        city: { type: String, required: true, trim: true, maxlength: 100 },
        state: { type: String, required: true, trim: true, maxlength: 100 },
        zipCode: { type: String, required: true, trim: true },
        isDefault: { type: Boolean, default: false },
    },
    { timestamps: true }
);

const userSchema = new mongoose.Schema({
    username : {
        type : String,
        default : 'Customer'
    },
    // Email and password are optional: customers can sign in with a verified phone number only.
    // sparse + unique lets many phone-only customers exist without an email.
    email : {
        type : String,
        unique : true,
        sparse : true,
        trim : true,
        lowercase : true   // logins are not case-sensitive
    },
    password : {
        type : String,
        select : false     // never returned unless a query asks for it with .select('+password')
    },
    phone : {
        type : String,
        unique : true,
        sparse : true
    },
    addresses : {
        type : [addressSchema],
        default : []
    },
    lastLoginAt : {
        type : Date
    },
    role : {
        type : String,
        enum : ['user', 'admin'],
        default : 'user'
    },
    verified : {
        type : Boolean,
        default : false
    },
    // A college email proven with an emailed code (utils/student.js). One account per address.
    studentEmail : { type : String, unique : true, sparse : true, lowercase : true },
    studentVerifiedAt : { type : Date },
    studentPending : {
        type : new mongoose.Schema({ email : String, hash : String, expiresAt : Date, sentAt : Date, attempts : Number }, { _id : false }),
        select : false
    },
    // Stores a HASH of the email OTP, never the code itself
    otp : {
        type : String,
        default : null,
        select : false
    },
    otpExpires : {
        type : Date,
        default : null,
        select : false
    },
    // Wrong guesses for the current OTP. Locked at MAX_OTP_ATTEMPTS until a new OTP is sent.
    // Set when the customer deletes their account. The row stays (orders point at it) but holds no personal data.
    deletedAt : {
        type : Date,
        default : null
    },
    // Google account id, set the first time the customer signs in with Google
    googleId : { type : String, unique : true, sparse : true, select : false },
    // Tokens issued before this moment are refused (middleware/authMiddleware.js)
    passwordChangedAt : { type : Date },
    // Password reset code (hashed) and its limits
    resetHash : { type : String, select : false },
    resetExpires : { type : Date, select : false },
    resetAttempts : { type : Number, select : false },
    resetSentAt : { type : Date, select : false },
    resetSendCount : { type : Number, select : false },
    resetWindowStart : { type : Date, select : false },
    otpAttempts : {
        type : Number,
        default : 0,
        select : false
    }
}, {
    timestamps : true,
    id : false,
    toJSON : {
        virtuals : true,
        // Last line of defence: even if a query selected them, these never leave the server
        transform(doc, ret) {
            delete ret.password;
            delete ret.otp;
            delete ret.otpExpires;
            delete ret.otpAttempts;
            delete ret.studentPending;
            delete ret.googleId;
            delete ret.resetHash;
            delete ret.resetExpires;
            delete ret.resetAttempts;
            return ret;
        }
    },
    toObject : { virtuals : true }
});

// The frontend reads `name`; the database stores `username`. One field, two names.
userSchema.virtual('name').get(function () {
    return this.username;
});

// True when a login token was issued before the password was last changed
userSchema.methods.isStaleToken = function (issuedAt) {
    return Boolean(this.passwordChangedAt) && issuedAt < Math.floor(this.passwordChangedAt.getTime() / 1000);
};

module.exports = mongoose.model('User', userSchema);
