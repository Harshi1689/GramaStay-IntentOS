const fs = require("fs");
const path = require("path");

/**
 * Loads key-value pairs from a local .env file into process.env
 * without overwriting already-defined environment variables.
 */
function loadEnvFile() {
  const envPath = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile();

const configuredMongoUrl = process.env.MONGO_URL || process.env.MONGODB_URI || "";

module.exports = {
  PORT: Number(process.env.PORT) || 3000,
  MONGO_URL: configuredMongoUrl || "mongodb://127.0.0.1:27017/GramaStays",
  HAS_CONFIGURED_MONGO_URL: Boolean(configuredMongoUrl),
  IS_VERCEL: Boolean(process.env.VERCEL),
  NODE_ENV: process.env.NODE_ENV || "development",
  SESSION_SECRET:
    process.env.SESSION_SECRET || "gramastay-intentos-dev-session-secret-2026",
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
  PAYMENT_CURRENCY: "INR",
};
