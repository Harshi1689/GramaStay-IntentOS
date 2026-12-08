const User = require("../models/user");
const Listing = require("../models/listing");
const Enquiry = require("../models/enquiry");
const Booking = require("../models/booking");
const ExpressError = require("../utils/ExpressError");
const { setFlash } = require("../middleware/auth");

function sanitizeUser(userDoc) {
  const savedIds = Array.isArray(userDoc.savedListings)
    ? userDoc.savedListings.map((id) => String(id))
    : [];
  return {
    id: userDoc._id,
    name: userDoc.name,
    email: userDoc.email,
    role: userDoc.role,
    savedCount: savedIds.length,
    savedIds,
  };
}

function normalizeAllowedRole(rawRole) {
  return rawRole === "owner" ? "owner" : "traveler";
}

function validateRegistrationInput({ name, email, password }) {
  const cleanName = name ? String(name).trim() : "";
  const cleanEmail = email ? String(email).trim().toLowerCase() : "";
  const cleanPassword = password ? String(password) : "";

  if (!cleanName || cleanName.length < 2) {
    throw new ExpressError(400, "Full name must be at least 2 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new ExpressError(400, "Please enter a valid email address.");
  }
  if (cleanPassword.length < 6) {
    throw new ExpressError(400, "Password must be at least 6 characters.");
  }

  return { cleanName, cleanEmail, cleanPassword };
}

// ---------- SSR Auth Controllers ----------

exports.renderRegister = (req, res) => {
  if (req.user) return res.redirect("/profile");
  res.render("users/register.ejs");
};

exports.register = async (req, res) => {
  try {
    const { cleanName, cleanEmail, cleanPassword } = validateRegistrationInput(
      req.body
    );
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      setFlash(req, "danger", "An account with that email already exists.");
      return res.redirect("/register");
    }

    const passwordHash = await User.hashPassword(cleanPassword);
    const user = await User.create({
      name: cleanName,
      email: cleanEmail,
      passwordHash,
      role: normalizeAllowedRole(req.body.role),
    });

    req.session.userId = user._id;
    setFlash(req, "success", `Welcome to GramaStay, ${user.name}.`);
    const dest = req.session.returnTo || "/profile";
    delete req.session.returnTo;
    return res.redirect(dest);
  } catch (err) {
    setFlash(req, "danger", err.message || "Registration failed.");
    return res.redirect("/register");
  }
};

exports.renderLogin = (req, res) => {
  if (req.user) return res.redirect("/profile");
  const nextUrl = req.query.next ? String(req.query.next).trim() : "";
  if (nextUrl && /^\/[a-z0-9\-_/?=&%]*$/i.test(nextUrl) && req.session) {
    req.session.returnTo = nextUrl;
  }
  res.render("users/login.ejs");
};

exports.login = async (req, res) => {
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : "";
  const password = req.body.password ? String(req.body.password) : "";

  if (!email || !password) {
    setFlash(req, "danger", "Email and password are required.");
    return res.redirect("/login");
  }

  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !(await user.verifyPassword(password))) {
    setFlash(req, "danger", "Invalid email or password.");
    return res.redirect("/login");
  }

  req.session.userId = user._id;
  setFlash(req, "success", `Signed in as ${user.name}.`);
  const dest = req.session.returnTo || "/";
  delete req.session.returnTo;
  return res.redirect(dest);
};

exports.logout = (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.redirect("/");
  });
};

exports.renderProfile = async (req, res) => {
  const [userDoc, myListings, myEnquiries, myBookings] = await Promise.all([
    User.findById(req.user._id).populate("savedListings").lean(),
    Listing.find({ owner: req.user._id }).sort({ createdAt: -1 }).lean(),
    Enquiry.find({ user: req.user._id })
      .populate("listing", "title location price")
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
    Booking.find({ user: req.user._id })
      .populate("listing", "title location price")
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  res.render("users/profile.ejs", {
    profileUser: userDoc,
    myListings,
    myEnquiries,
    myBookings,
  });
};

exports.updateRole = async (req, res) => {
  if (req.user.role === "admin") {
    return res.redirect("/profile");
  }
  const nextRole = normalizeAllowedRole(req.body.role);
  await User.findByIdAndUpdate(req.user._id, { role: nextRole });
  setFlash(
    req,
    "success",
    nextRole === "owner"
      ? "Host mode enabled. You can now publish and manage your own stays."
      : "Switched to Traveler mode."
  );
  res.redirect("/profile");
};

exports.renderMyListings = async (req, res) => {
  const myListings = await Listing.find({ owner: req.user._id })
    .sort({ createdAt: -1 })
    .lean();

  const listingIds = myListings.map((l) => l._id);
  const incomingEnquiries = listingIds.length
    ? await Enquiry.find({ listing: { $in: listingIds } })
        .populate("listing", "title location")
        .sort({ createdAt: -1 })
        .limit(20)
        .lean()
    : [];

  res.render("users/my-listings.ejs", {
    myListings,
    incomingEnquiries,
  });
};

// ---------- JSON API Auth Controllers ----------

exports.apiRegister = async (req, res) => {
  const { cleanName, cleanEmail, cleanPassword } = validateRegistrationInput(
    req.body
  );
  const existing = await User.findOne({ email: cleanEmail });
  if (existing) {
    throw new ExpressError(409, "An account with that email already exists.");
  }

  const passwordHash = await User.hashPassword(cleanPassword);
  const user = await User.create({
    name: cleanName,
    email: cleanEmail,
    passwordHash,
    role: normalizeAllowedRole(req.body.role),
  });

  req.session.userId = user._id;
  res.status(201).json({
    ok: true,
    user: sanitizeUser(user),
  });
};

exports.apiLogin = async (req, res) => {
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : "";
  const password = req.body.password ? String(req.body.password) : "";

  if (!email || !password) {
    throw new ExpressError(400, "Email and password are required.");
  }

  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !(await user.verifyPassword(password))) {
    throw new ExpressError(401, "Invalid email or password.");
  }

  req.session.userId = user._id;
  res.json({
    ok: true,
    user: sanitizeUser(user),
  });
};

exports.apiLogout = (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ ok: true });
  });
};

exports.apiMe = (req, res) => {
  if (!req.user) {
    return res.json({ ok: true, authenticated: false, user: null });
  }
  return res.json({
    ok: true,
    authenticated: true,
    user: sanitizeUser(req.user),
  });
};
