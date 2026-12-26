const path = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: path.join(__dirname, ".env") });

const express = require("express");
const cors = require("cors");
const compression = require("compression");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const { assertEnv } = require("./config/env");
const { securityHeaders } = require("./middleware/securityHeaders");
const { apiLimiter } = require("./middleware/rateLimiters");
const { accessGate } = require("./middleware/accessGate");
const { expireUnpaidOrders } = require("./utils/orderService");
const { webhook } = require("./controllers/paymentController");

const app = express();

app.disable("x-powered-by");
// Behind Nginx / Cloudflare / Render the real client IP is in X-Forwarded-For. Needed so that
// rate limits apply per customer instead of to the proxy as a whole.
app.set("trust proxy", 1);

app.use(securityHeaders());
app.use(compression());
app.use(cors({
  origin: [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    process.env.FRONTEND_URL,
  ].filter(Boolean),
  credentials: true,
}));

// Rate limit first, then deny-by-default access control (config/accessPolicy.js). Both sit in front of
// every /api handler, including the two registered directly below. Health checks and Razorpay's
// webhook are not rate limited.
const UNLIMITED = /^\/(health|payments\/webhook)\/?$/i;
app.use("/api", (req, res, next) => (UNLIMITED.test(req.path) ? next() : apiLimiter(req, res, next)), accessGate);

// Liveness + database check for the load balancer, uptime monitor and `scripts/smoke.js`
app.get("/api/health", (req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  res.status(dbUp ? 200 : 503).json({
    status: dbUp ? "ok" : "degraded",
    db: dbUp ? "up" : "down",
    uptime: Math.round(process.uptime()),
  });
});

// Razorpay signs the EXACT bytes it sends, so this route must see the raw body.
// It has to be registered before express.json().
app.post("/api/payments/webhook", express.raw({ type: "*/*", limit: "100kb" }), webhook);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));

for (const [prefix, router] of require("./routes")) app.use(`/api${prefix}`, router);

// Android "Digital Asset Links": proves to Android that this website and the Play Store app belong to the
// same owner, which lets a Trusted Web Activity app open the site full-screen (no browser address bar) and
// lets https links open the app. Set both values after Play Console shows the app-signing key.
//   ANDROID_PACKAGE=in.aksdaily.app   ANDROID_SHA256=AA:BB:...   (several keys: comma separated)
app.get("/.well-known/assetlinks.json", (req, res) => {
  const pkg = process.env.ANDROID_PACKAGE;
  const keys = (process.env.ANDROID_SHA256 || "").split(",").map((k) => k.trim().toUpperCase()).filter(Boolean);
  if (!pkg || !keys.length) return res.status(404).json({ message: "Not found" });
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: keys },
  }]);
});

// Anything else under /api is a JSON 404, never the React page
app.use("/api", (req, res) => res.status(404).json({ message: "Not found" }));

if (process.env.NODE_ENV === "production" && require("fs").existsSync(path.join(__dirname, "../frontend/build/index.html")))  {
  const build = path.join(__dirname, "../frontend/build");
  app.use(express.static(build, {
    index: false,
    setHeaders: (res, file) => {
      // Hashed build files never change; the service worker and HTML must always be re-checked
      if (/[\\/]static[\\/]/.test(file)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      else res.setHeader("Cache-Control", "no-cache");
    },
  }));
  app.use((req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(build, "index.html"));
  });
} else {
  app.get("/", (req, res) => res.send("Backend is running"));
}

// JSON errors (bad JSON body, oversized body, anything unexpected)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return res.status(400).json({ message: "Invalid JSON" });
  if (err.type === "entity.too.large") return res.status(413).json({ message: "Request is too large" });
  console.error("Unhandled error:", err);
  res.status(err.status || 500).json({ message: err.status && err.status < 500 ? err.message : "Server error" });
});

const PORT = Number(process.env.PORT) || 5000;

const startServer = async () => {
  assertEnv(); // in production a bad configuration stops the server here, with a clear message
  await connectDB();

  // Release stock held by online orders that were never paid
  const sweep = () => expireUnpaidOrders().catch((e) => console.error("Unpaid order sweep failed:", e));
  const timer = setInterval(sweep, 5 * 60 * 1000);
  timer.unref();
  sweep();

  const server = app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));

  // Let in-flight requests finish when PM2 / systemd / Render stops or restarts the process
  const shutdown = (signal) => {
    console.log(`${signal} received: shutting down`);
    clearInterval(timer);
    server.close(async () => {
      await mongoose.disconnect().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref(); // never hang forever
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
};

// `node index.js` starts the server; `require("./index")` (tests) only gets the app
if (require.main === module) {
  startServer().catch((error) => {
    console.error("Failed to start server:", error);
    process.exit(1);
  });
}

module.exports = app;
