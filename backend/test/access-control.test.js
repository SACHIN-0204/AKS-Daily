// Access control without a database: the policy matches the real routes, and requests without a
// valid login are turned away before any handler runs.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "access-test-jwt-secret-access-test-jwt-secret-1234";
process.env.DISABLE_RATE_LIMIT = "true";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const app = require("../index");
const mounts = require("../routes");
const { RULES, PUBLIC, accessFor } = require("../config/accessPolicy");
const OBJECT_RULES = require("../config/resourceAccess");

const ID = "0123456789abcdef01234567";
const concrete = (path) => path.replace(":pin", "452001").replace(":id", ID);
const PRIVATE = RULES.filter(([, , access]) => access !== PUBLIC);

let server, base;
test.before(async () => {
    await new Promise((resolve) => { server = app.listen(0, resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const status = async (method, path, headers = {}) =>
    (await fetch(`${base}/api${path}`, { method, headers })).status;

// Every route Express will really serve under /api
const mountedRoutes = () => {
    const list = [];
    const add = (route, prefix) => {
        for (const method of Object.keys(route.methods)) {
            const path = route.path === "/" && prefix ? prefix : prefix + route.path;
            list.push(`${method.toUpperCase()} ${path}`);
        }
    };
    for (const layer of app.router.stack) {
        if (layer.route?.path.startsWith("/api/")) add({ ...layer.route, methods: layer.route.methods, path: layer.route.path.slice(4) }, "");
    }
    for (const [prefix, router] of mounts) {
        for (const layer of router.stack) if (layer.route) add(layer.route, prefix);
    }
    return [...new Set(list)].sort();
};

test("every mounted API route is in the access policy, and nothing else is", () => {
    assert.deepEqual(mountedRoutes(), RULES.map(([m, p]) => `${m} ${p}`).sort());
});

test("the public endpoints are exactly this list (change it only on purpose)", () => {
    assert.deepEqual(RULES.filter(([, , a]) => a === PUBLIC).map(([m, p]) => `${m} ${p}`).sort(), [
        "GET /health",
        "GET /products", "GET /products/:id", "GET /products/categories",
        "GET /store/config", "GET /store/pincode/:pin", "GET /store/slots",
        "POST /auth/forgot-password", "POST /auth/google", "POST /auth/login", "POST /auth/otp/request", "POST /auth/otp/verify",
        "POST /auth/register", "POST /auth/resend-otp", "POST /auth/reset-password", "POST /auth/verify-otp",
        "POST /contact", "POST /orders/quote", "POST /payments/webhook",
    ]);
});

test("every endpoint that takes an identifier declares how the record is protected", () => {
    for (const [method, path] of RULES) {
        if (path.includes(":")) assert.ok(OBJECT_RULES[`${method} ${path}`], `add ${method} ${path} to config/resourceAccess.js`);
    }
    const known = new Set(RULES.map(([m, p]) => `${m} ${p}`));
    for (const key of Object.keys(OBJECT_RULES)) assert.ok(known.has(key), `${key} is not a real endpoint`);
});

test("owner-only endpoints carry the matching ownership guard", () => {
    const guards = {};
    for (const [prefix, router] of mounts) {
        for (const { route } of router.stack) {
            if (!route) continue;
            for (const layer of route.stack) {
                if (layer.handle.objectRule) guards[`${layer.method.toUpperCase()} ${prefix}${route.path}`] = layer.handle.objectRule;
            }
        }
    }
    const expected = Object.fromEntries(Object.entries(OBJECT_RULES).filter(([, rule]) => rule.startsWith("owner")));
    assert.deepEqual(guards, expected);
});

test("a parameter rule never loosens a stricter fixed path", () => {
    for (const [method, path, access] of RULES) assert.equal(accessFor(method, concrete(path)), access, `${method} ${path}`);
});

const badTokens = {
    "no header": undefined,
    "not a bearer token": "Basic YWRtaW46YWRtaW4=",
    "garbage": "Bearer not-a-token",
    "signed with another secret": `Bearer ${jwt.sign({ id: ID }, "some-other-secret")}`,
    "expired": `Bearer ${jwt.sign({ id: ID, exp: 1 }, process.env.JWT_SECRET)}`,
    "unsigned (alg none)": `Bearer ${jwt.sign({ id: ID }, null, { algorithm: "none" })}`,
    "different algorithm": `Bearer ${jwt.sign({ id: ID }, process.env.JWT_SECRET, { algorithm: "HS512" })}`,
};

for (const [name, authorization] of Object.entries(badTokens)) {
    test(`every private endpoint answers 401: ${name}`, async () => {
        for (const [method, path] of PRIVATE) {
            assert.equal(await status(method, concrete(path), authorization ? { Authorization: authorization } : {}), 401, `${method} ${path}`);
        }
    });
}

test("changing letter case, adding a slash or using HEAD does not get past the check", async () => {
    for (const path of ["/ORDERS", "/orders/", "/Analytics/", "/AUTH/Users", "/products/ADMIN/all"]) {
        assert.equal(await status("GET", path), 401, path);
    }
    assert.equal(await status("HEAD", "/analytics"), 401);
});

test("anything not listed is denied, even a route that really exists", async () => {
    const [, router] = mounts.find(([prefix]) => prefix === "/store");
    let reached = false;
    router.get("/forgotten-debug", (req, res) => { reached = true; res.json({}); });

    assert.equal(await status("GET", "/store/forgotten-debug"), 404);
    assert.equal(reached, false);
    assert.equal(await status("PATCH", "/orders"), 404);
    assert.equal(await status("GET", "/does-not-exist"), 404);
});
