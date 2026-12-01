const mongoose = require("mongoose");

// Simple atomic counters (used for short order numbers like AB-10432)
const counterSchema = new mongoose.Schema({
    _id: { type: String },
    seq: { type: Number, default: 0 },
});

const Counter = mongoose.model("Counter", counterSchema);

Counter.next = async (name, start = 10000) => {
    // Two requests creating the very first counter at the same moment can both try to insert it;
    // one gets a duplicate-key error, and retrying simply increments the row that now exists.
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            const doc = await Counter.findOneAndUpdate(
                { _id: name },
                { $inc: { seq: 1 } },
                { new: true, upsert: true }
            );
            // First call returns 1; shift so numbers start at `start + 1`
            return start + doc.seq;
        } catch (error) {
            if (error.code !== 11000 || attempt === 4) throw error;
        }
    }
};

module.exports = Counter;
