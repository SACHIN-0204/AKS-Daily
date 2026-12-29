// Rules MongoDB itself enforces, so that not even a script or a bug can store impossible numbers.
const { MAX_QUANTITY_PER_ITEM, MAX_ITEMS_PER_ORDER } = require("../config/limits");

const number = ["int", "long", "double", "decimal"];
const whole = (minimum, maximum) => ({ bsonType: number, minimum, multipleOf: 1, ...(maximum ? { maximum } : {}) });
const amount = { bsonType: number, minimum: 0 };

const SCHEMAS = {
    // No stock ceiling here: returning a cancelled order's stock must never fail
    products: { required: ["price", "stock"], properties: { price: amount, stock: whole(0) } },
    orders: {
        required: ["orderItems", "totalPrice"],
        properties: {
            totalPrice: amount,
            orderItems: {
                bsonType: "array", minItems: 1, maxItems: MAX_ITEMS_PER_ORDER,
                items: { bsonType: "object", required: ["productId", "quantity", "price"], properties: { quantity: whole(1, MAX_QUANTITY_PER_ITEM), price: amount } },
            },
        },
    },
};

// "moderate": every new document is checked, and old documents that already break a rule can still
// be updated (for example, cancelled). Returns how many such old documents exist per collection.
const applyConstraints = async (db) => {
    const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
    const invalid = {};
    for (const [name, schema] of Object.entries(SCHEMAS)) {
        const validator = { $jsonSchema: { bsonType: "object", ...schema } };
        if (!existing.has(name)) await db.createCollection(name);
        await db.command({ collMod: name, validator, validationLevel: "moderate", validationAction: "error" });
        invalid[name] = await db.collection(name).countDocuments({ $nor: [validator] });
    }
    return invalid;
};

module.exports = { applyConstraints };
