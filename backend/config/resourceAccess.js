// Every endpoint that accepts an identifier from the client, and what protects that record.
// test/access-control.test.js fails when a ":param" route is missing here, or when an
// "owner" / "owner-or-admin" route does not have the matching requireOrder guard.
// Identifiers sent in a body or query string cannot be detected automatically: list them by hand.
//
//   owner            only the account the record belongs to
//   owner-or-admin   that account, or an admin (read only)
//   admin            admins act on any record (role enforced by accessPolicy.js)
//   self             looked up inside the signed-in user's own document
//   signed           needs a valid Razorpay signature
//   public           public data only (hidden records are filtered out)
module.exports = {
    "GET /orders/:id": "owner-or-admin",
    "PUT /orders/:id/cancel": "owner",
    "POST /orders/:id/cancel": "owner",
    "POST /orders/:id/reorder": "owner",
    "PUT /orders/:id/paid": "admin",
    "PUT /orders/:id/refunded": "admin",
    "PUT /orders/:id/status": "admin",
    "POST /payments/order": "owner",                 // body.orderId
    "POST /payments/verify": "signed",               // body.razorpay_order_id, also scoped to the owner
    "POST /payments/webhook": "signed",              // razorpay order id in the signed body

    "PUT /me/addresses/:id": "self",
    "DELETE /me/addresses/:id": "self",

    "GET /products/:id": "public",
    "GET /products": "public",                       // query.ids
    "POST /orders": "public",                        // body.orderItems[].productId
    "POST /orders/quote": "public",                  // body.orderItems[].productId
    "GET /products/admin/:id": "admin",
    "PUT /products/:id": "admin",
    "DELETE /products/:id": "admin",

    "GET /store/pincode/:pin": "public",
    "POST /auth/verify-otp": "public",               // body.email: needs the emailed code AND the password
};
