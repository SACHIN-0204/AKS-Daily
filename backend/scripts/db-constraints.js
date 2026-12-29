// Adds the database rules. Safe to run again. Needs a database user allowed to run collMod
// (on MongoDB Atlas: the dbAdmin role).   npm run db:constraints
require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const mongoose = require("mongoose");
const { applyConstraints } = require("../utils/dbConstraints");

(async () => {
    await mongoose.connect(process.env.MONGO_URI);
    const invalid = await applyConstraints(mongoose.connection.db);
    for (const [name, count] of Object.entries(invalid)) {
        console.log(`${name}: rules applied${count ? `; ${count} existing document(s) break them, please review` : ""}`);
    }
    await require("../models/Order").createIndexes(); // fails loudly if two orders share a payment
    console.log("orders: unique payment indexes in place");
    await mongoose.disconnect();
})().catch((error) => {
    console.error("Could not apply database rules:", error.message);
    process.exit(1);
});
