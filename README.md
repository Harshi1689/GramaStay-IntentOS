# GramaStay IntentOS

**Intent-Based Accommodation Discovery and Workflow Execution Platform**  
Developed for the **SpectoV National Hackathon SNH'26 (Challenge SNH-WD-05: WebIntentOS)**.

---

## Overview

Traditional accommodation platforms require travelers to manually click through destinations, price sliders, amenity checkboxes, and comparison tabs. **GramaStay IntentOS** turns natural-language accommodation goals into validated, auditable workflows executed directly against live MongoDB inventory.

Example request:
> *"Find three homestays in Coorg for two people, under ₹2,000 per night, with Wi-Fi and parking. Compare them based on price and facilities."*

IntentOS:
1. Parses the natural-language goal into structured JSON constraints (`location`, `maxPrice`, `guests`, `propertyType`, `amenities`, `limit`, `compareBy`).
2. Classifies the intent across 13 supported categories (`SEARCH_LISTINGS`, `FILTER_LISTINGS`, `COMPARE_PROPERTIES`, `VIEW_PROPERTY`, `SAVE_PROPERTY`, `VIEW_SAVED_PROPERTIES`, `CREATE_LISTING`, `UPDATE_LISTING`, `DELETE_LISTING`, `VIEW_HISTORY`, `DIAGNOSE_LISTING`, `CLARIFY_REQUEST`, `UNKNOWN_INTENT`).
3. Generates a predefined, validated workflow plan (never arbitrary database queries or code execution).
4. Validates user permissions and confirmation requirements for destructive actions.
5. Executes real MongoDB queries and verifies every returned property against requested constraints.
6. Adapts the UI layout to the task (side-by-side comparison matrix, filtered results grid, diagnostic audit, or confirmation prompt) and records an auditable `IntentLog`.

---

## Technology Stack

- **Backend:** Node.js, Express 5, Mongoose (MongoDB)
- **Authentication & Sessions:** `express-session`, `connect-mongo`, `bcryptjs`
- **Views & Styling:** EJS, `ejs-mate`, Bootstrap 5.3, Newsreader + Plus Jakarta Sans editorial design system (`#F8F7F3`, `#244A3B`, `#242923`, `#879887`, `#E9E7DF`)
- **AI + Deterministic Parser:** Optional Gemini / OpenAI strict-schema JSON extraction with a built-in deterministic NLP fallback parser (100% functional with no API key)

---

## Project Structure

```text
SpectroV/
├── app.js                          # Express app, session store, SSR & API routing
├── config/
│   ├── db.js                       # MongoDB connection
│   └── env.js                      # Environment loader
├── controllers/
│   ├── authController.js           # Register, login, logout, profile, host listings
│   ├── compareController.js        # Multi-property comparison workspace
│   ├── intentController.js         # Intent parse, execute, history endpoints & views
│   ├── listingController.js        # Listing CRUD, filters, enquiries, APIs
│   └── savedController.js          # Shortlist / saved stays
├── middleware/
│   └── auth.js                     # Session attach, isLoggedIn, requireOwnerRole, isListingOwner
├── models/
│   ├── enquiry.js                  # Stay enquiry records
│   ├── intentLog.js                # Auditable workflow execution logs
│   ├── listing.js                  # Accommodation schema & indexes
│   └── user.js                     # User accounts, roles, saved stays, search history
├── services/
│   ├── comparisonService.js        # Non-fabricated comparison matrix & differences
│   ├── intentParser.js             # Optional LLM + deterministic parser + strict schema validator
│   ├── workflowExecutor.js         # Step execution, permission checks, recovery, verification
│   └── workflowPlanner.js          # Predefined safe workflow generator
├── routes/                         # SSR & REST API routers
├── utils/                          # ExpressError, wrapasync, listingValidator, quickSearchParser
├── views/                          # Editorial EJS templates (home, intent, listings, compare, history, users)
├── public/                         # CSS & client JS (workspace runner, save toggles, compare bar)
├── init/                           # Seed data (18 stays across 12 destinations + demo host/traveler)
└── scripts/                        # End-to-end verification tests (Steps 1–5)
```

---

## Key Endpoints

### Web Interfaces
- `GET /` — Editorial landing page with natural-language intent search
- `GET /intent` — Dedicated Intent Workspace with live workflow visualization & adaptive results
- `GET /listings` — Dynamic search & filter catalog
- `GET /listings/:id` — Accommodation details, amenities, house rules, host info & stay enquiry
- `GET /compare` — Side-by-side Comparison Workspace (up to 4 properties)
- `GET /history` — Auditable execution & action history
- `GET /saved`, `GET /profile`, `GET /my-listings` — Authenticated user & host workspaces
- `GET /login`, `GET /register` — Authentication pages

### REST APIs
- `GET /api/health` — Database & service health check
- `GET /api/listings` & `GET /api/listings/:id` — Filtered listings query & details
- `POST /api/listings`, `PUT /api/listings/:id`, `DELETE /api/listings/:id` — Owner-protected CRUD
- `POST /api/intent/parse` — Intent recognition & planned workflow preview
- `POST /api/intent/execute` — Full workflow execution, verification & `IntentLog` persistence
- `GET /api/intent/history` — Auditable execution logs
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/saved`, `POST /api/saved`, `DELETE /api/saved/:id`

---

## Setup & Running Locally

1. **Ensure MongoDB is running** on `mongodb://127.0.0.1:27017/GramaStays` (or configure `.env` from `.env.example`).
2. **Install dependencies:**
   ```bash
   npm install
   ```
3. **Seed sample stays and demo accounts:**
   ```bash
   npm run seed
   ```
   Demo accounts created by seeding:
   - **Host Owner:** `host@gramastay.in` / `Host@1234`
   - **Traveler:** `traveler@gramastay.in` / `Traveler@1234`
4. **Start the server:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000/`.
5. **Run all automated verification suites (Steps 1–5):**
   ```bash
   npm test
   ```
