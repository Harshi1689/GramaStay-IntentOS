const express = require("express");
const path = require("path");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");
const session = require("express-session");
const { MongoStore } = require("connect-mongo");

const {
  PORT,
  MONGO_URL,
  HAS_CONFIGURED_MONGO_URL,
  IS_VERCEL,
  NODE_ENV,
  SESSION_SECRET,
} = require("./config/env");
const { connectDB } = require("./config/db");
const { ensureInitialCatalogSeeded } = require("./config/seedIfEmpty");
const ExpressError = require("./utils/ExpressError");
const wrapasync = require("./utils/wrapasync");
const { attachCurrentUser } = require("./middleware/auth");
const listingController = require("./controllers/listingController");
const compareController = require("./controllers/compareController");
const listingRoutes = require("./routes/listingRoutes");
const authRoutes = require("./routes/authRoutes");
const intentRoutes = require("./routes/intentRoutes");
const apiListingRoutes = require("./routes/apiListingRoutes");
const apiAuthRoutes = require("./routes/apiAuthRoutes");
const apiSavedRoutes = require("./routes/apiSavedRoutes");
const apiIntentRoutes = require("./routes/apiIntentRoutes");
const apiBookingRoutes = require("./routes/apiBookingRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const apiPaymentRoutes = require("./routes/apiPaymentRoutes");

const app = express();

// Trust Vercel / reverse-proxy headers so HTTPS cookies & protocol detection work cleanly
app.set("trust proxy", 1);
app.engine("ejs", ejsMate);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Serve static assets before DB/session checks for fast cold-start responses
app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride("_method"));

// Provide safe template locals even if a pre-session middleware errors (e.g. cold-start DB check)
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.currentUser = null;
  res.locals.savedIds = new Set();
  res.locals.canManageListing = () => false;
  res.locals.flash = null;
  next();
});

// Ensure MongoDB connection and initial catalog exist on every serverless invocation
app.use(async (req, res, next) => {
  try {
    await connectDB();
    await ensureInitialCatalogSeeded();
    next();
  } catch (err) {
    next(err);
  }
});

const canUseMongoSessionStore = !IS_VERCEL || HAS_CONFIGURED_MONGO_URL;
const sessionStore = canUseMongoSessionStore
  ? MongoStore.create({
      mongoUrl: MONGO_URL,
      collectionName: "sessions",
      ttl: 14 * 24 * 60 * 60,
      mongoOptions: {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 5,
      },
    })
  : new session.MemoryStore();

app.use(
  session({
    store: sessionStore,
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: "auto",
      maxAge: 14 * 24 * 60 * 60 * 1000,
    },
  })
);

app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});
app.use(attachCurrentUser);

app.get("/", wrapasync(listingController.renderHome));
app.get("/compare", wrapasync(compareController.renderCompare));
app.get("/privacy", (req, res) => res.render("pages/privacy.ejs"));
app.get("/terms", (req, res) => res.render("pages/terms.ejs"));

app.use("/", authRoutes);
app.use("/", intentRoutes);
app.use("/", paymentRoutes);
app.use("/listings", listingRoutes);
app.use("/api/auth", apiAuthRoutes);
app.use("/api/saved", apiSavedRoutes);
app.use("/api/intent", apiIntentRoutes);
app.use("/api/bookings", apiBookingRoutes);
app.use("/api/payments", apiPaymentRoutes);
app.use("/api", apiListingRoutes);

app.use((req, res, next) => {
  next(new ExpressError(404, "Page Not Found"));
});

app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const message = err.message || "Something went wrong!";

  if (req.originalUrl.startsWith("/api/")) {
    return res.status(statusCode).json({
      ok: false,
      error: {
        statusCode,
        message,
      },
    });
  }

  res.status(statusCode).render("listings/error.ejs", {
    err: {
      statusCode,
      message,
      stack: NODE_ENV === "development" ? err.stack : null,
    },
  });
});

async function startServer() {
  try {
    await connectDB();
    console.log("Connected to MongoDB (GramaStays)");
    app.listen(PORT, () => {
      console.log(`GramaStay IntentOS listening on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = app;
module.exports.sessionStore = sessionStore;
