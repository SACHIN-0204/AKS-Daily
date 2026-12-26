// Every API router and where it is mounted. index.js and the access-control tests both read this.
module.exports = [
    ["/auth", require("./authRoutes")],
    ["/me", require("./meRoutes")],
    ["/store", require("./storeRoutes")],
    ["/contact", require("./contactRoutes")],
    ["/products", require("./productRoutes")],
    ["/orders", require("./orderRoutes")],
    ["/payments", require("./paymentRoutes")],
    ["/analytics", require("./analyticsRoutes")],
];
