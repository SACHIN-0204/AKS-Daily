// Quantity and stock limits, used by request validation, the models and the database constraints.
// After changing one, run `npm run db:constraints` again. Mirrored in frontend/src/redux/cartSlice.js.
module.exports = {
    MAX_QUANTITY_PER_ITEM: 99, // of one product in one order
    MAX_ITEMS_PER_ORDER: 50,   // different lines in one order
    MAX_STOCK: 1000000,
};
