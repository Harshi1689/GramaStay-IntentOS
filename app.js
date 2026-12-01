const express = require("express");
const path = require("path");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");

const { PORT, NODE_ENV } = require("./config/env");
const { connectDB } = require("./config/db");
const ExpressError = require("./utils/ExpressError");
const listingRoutes = require("./routes/listingRoutes");
const apiListingRoutes = require("./routes/apiListingRoutes");

const app = express();

app.engine("ejs", ejsMate);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride("_method"));

app.get("/", (req, res) => {
  res.redirect("/listings");
});

app.use("/listings", listingRoutes);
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
