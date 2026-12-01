// Creates (or promotes) the store owner's admin account WITHOUT touching any other data.
//   node scripts/create-admin.js owner@example.com "Owner Name"
// The password is read from ADMIN_PASSWORD (not the command line, so it stays out of shell history).
//   ADMIN_PASSWORD='a-long-password' node scripts/create-admin.js owner@example.com "Owner Name"
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");

(async () => {
    const [email, name = "Owner"] = process.argv.slice(2);
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('Usage: ADMIN_PASSWORD=... node scripts/create-admin.js email@example.com "Name"');
    if (!password || password.length < 10) throw new Error("Set ADMIN_PASSWORD (at least 10 characters) in the environment");
    if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set in backend/.env");

    await mongoose.connect(process.env.MONGO_URI);
    const hash = await bcrypt.hash(password, 10);
    const user = await User.findOneAndUpdate(
        { email: email.toLowerCase() },
        { $set: { username: name, password: hash, role: "admin", verified: true } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    console.log(`Admin ready: ${user.email} (${user.role})`);
    await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
