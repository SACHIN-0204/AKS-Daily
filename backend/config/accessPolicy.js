// The ONE list of who may call what under /api. Deny by default: a request that matches no rule
// here never reaches a route handler. When you add an endpoint, add it here too
// (test/access-control.test.js fails if the two drift apart).
//
//   public  anyone
//   user    a signed-in account (ownership is still checked inside the controller)
//   admin   a signed-in account whose role in the DATABASE is "admin"
const PUBLIC = "public";
const USER = "user";
const ADMIN = "admin";

// First match wins, so fixed paths come before ":param" paths.
const RULES = [
    ["GET", "/health", PUBLIC],

    ["POST", "/auth/register", PUBLIC],
    ["POST", "/auth/verify-otp", PUBLIC],
    ["POST", "/auth/resend-otp", PUBLIC],
    ["POST", "/auth/login", PUBLIC],
    ["POST", "/auth/otp/request", PUBLIC],
    ["POST", "/auth/otp/verify", PUBLIC],
    ["POST", "/auth/forgot-password", PUBLIC],
    ["POST", "/auth/reset-password", PUBLIC],
    ["POST", "/auth/google", PUBLIC],
    ["GET", "/auth/users", ADMIN],

    ["GET", "/me", USER],
    ["PUT", "/me", USER],
    ["DELETE", "/me", USER],
    ["GET", "/me/addresses", USER],
    ["POST", "/me/addresses", USER],
    ["PUT", "/me/addresses/:id", USER],
    ["DELETE", "/me/addresses/:id", USER],

    ["GET", "/me/student", USER],
    ["POST", "/me/student", USER],
    ["POST", "/me/student/verify", USER],

    ["GET", "/store/config", PUBLIC],
    ["GET", "/store/slots", PUBLIC],
    ["GET", "/store/pincode/:pin", PUBLIC],

    ["POST", "/contact", PUBLIC],

    ["GET", "/products/admin/all", ADMIN],
    ["GET", "/products/admin/:id", ADMIN],
    ["GET", "/products/categories", PUBLIC],
    ["GET", "/products", PUBLIC],
    ["GET", "/products/:id", PUBLIC],
    ["POST", "/products", ADMIN],
    ["PUT", "/products/:id", ADMIN],
    ["DELETE", "/products/:id", ADMIN],

    ["POST", "/orders/quote", PUBLIC],
    ["GET", "/orders/myorders", USER],
    ["GET", "/orders", ADMIN],
    ["POST", "/orders", USER],
    ["GET", "/orders/:id", USER],
    ["PUT", "/orders/:id/cancel", USER],
    ["POST", "/orders/:id/cancel", USER],
    ["POST", "/orders/:id/reorder", USER],
    ["PUT", "/orders/:id/paid", ADMIN],
    ["PUT", "/orders/:id/refunded", ADMIN],
    ["PUT", "/orders/:id/status", ADMIN],

    ["POST", "/payments/order", USER],
    ["POST", "/payments/verify", USER],
    // No login: the controller only accepts a body signed with RAZORPAY_WEBHOOK_SECRET
    ["POST", "/payments/webhook", PUBLIC],

    ["GET", "/analytics", ADMIN],
];

// Same leniency as Express's default router: case-insensitive, optional trailing slash
const toRegex = (path) => new RegExp(`^${path.replace(/:[A-Za-z]+/g, "[^/]+")}/?$`, "i");
const COMPILED = RULES.map(([method, path, access]) => ({ method, access, regex: toRegex(path) }));

// Returns "public" | "user" | "admin", or null when nothing allows the request
const accessFor = (method, path) => {
    const verb = method === "HEAD" ? "GET" : method;
    return COMPILED.find((r) => r.method === verb && r.regex.test(path))?.access ?? null;
};

module.exports = { RULES, PUBLIC, USER, ADMIN, accessFor };
