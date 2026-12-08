# GramaStay IntentOS

**Intent-Based Accommodation Discovery and Booking Platform**

Developed for **SpectoV National Hackathon SNH'26 – Challenge SNH-WD-05 (WebIntentOS)**.

GramaStay IntentOS is a web platform that helps travelers discover, compare, save, and book accommodation. Its key feature, **IntentOS**, lets users describe what they need in natural language instead of manually applying multiple filters.

For example:

> Find three homestays in Coorg under ₹2,500 per night and compare them based on price and facilities.

IntentOS interprets the request, creates a structured workflow, searches the accommodation data in MongoDB, and presents the matching results through the application.

---

## Table of Contents

- Features
- How IntentOS Works
- Technology Stack
- Project Structure
- Getting Started
- Environment Configuration
- Demo Accounts
- Main Application Pages
- API Overview
- Booking and Payment
- Testing
- Security Notes

---

## Features

### 1. Accommodation Discovery

- Browse available accommodation listings.
- Search properties by destination.
- Filter stays by property type, price, capacity, and amenities.
- View property images, descriptions, prices, and facilities.
- Explore different accommodation categories.

### 2. IntentOS – Natural Language Assistant

IntentOS allows users to interact with the platform using everyday English.

Example requests:

- Find three homestays in Coorg under ₹2,500.
- Compare properties based on price and facilities.
- Find the cheapest homestay in Coorg.
- Save my favourite property.
- Show my saved stays.
- Find a property and proceed with booking.

IntentOS processes user requests through:

- Natural-language intent parsing.
- Parameter extraction.
- Workflow planning.
- Action validation.
- Workflow execution.
- Database operations.
- Result verification.

### 3. Property Comparison

- Compare multiple accommodation options.
- View prices and available facilities.
- Evaluate properties side by side.
- Make better accommodation decisions.

### 4. Saved Properties

- Save favourite properties.
- Remove saved properties.
- View saved stays in one place.

### 5. Booking Management

- Select accommodation.
- Enter check-in and check-out dates.
- Provide guest details.
- Create bookings.
- View booking information and status.

### 6. Payment Integration

- Payment checkout interface.
- Razorpay-compatible payment workflow.
- Backend payment verification.
- Booking status management.

### 7. User and Host Management

- User registration and login.
- Session-based authentication.
- Host account functionality.
- Create and manage property listings.
- Owner-based access control.

---

## How IntentOS Works

IntentOS follows a structured workflow:

1. **User Request:** The user enters a request in natural language.
2. **Intent Understanding:** The system identifies the user's objective and extracts details such as location, budget, property type, and facilities.
3. **Workflow Planning:** The system prepares the required sequence of actions.
4. **Validation:** Supported actions and user permissions are checked.
5. **Execution:** The workflow interacts with application services and MongoDB.
6. **Result Presentation:** The application displays the relevant results in a user-friendly format.
7. **Verification:** The system checks the outcome and maintains execution history.

IntentOS uses predefined application actions rather than executing arbitrary code from user prompts.

---

## Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Backend | Express.js |
| Database | MongoDB |
| ODM | Mongoose |
| Frontend | HTML, CSS, JavaScript |
| Templating | EJS |
| UI Framework | Bootstrap |
| Authentication | express-session, bcryptjs |
| Session Storage | connect-mongo |
| Intent Processing | Local NLP and deterministic intent parsing |
| Knowledge Retrieval | RAG-based retrieval |
| Payment | Razorpay-compatible integration |

---

## Project Structure

```text
SpectroV/
├── app.js
├── config/
│   ├── db.js
│   └── env.js
├── controllers/
├── init/
│   ├── data.js
│   └── index.js
├── middleware/
│   └── auth.js
├── models/
│   ├── booking.js
│   ├── enquiry.js
│   ├── intentLog.js
│   ├── listing.js
│   ├── payment.js
│   ├── ragDocument.js
│   └── user.js
├── public/
│   ├── css/
│   ├── images/
│   └── js/
├── routes/
│   ├── apiAuthRoutes.js
│   ├── apiBookingRoutes.js
│   ├── apiIntentRoutes.js
│   ├── apiListingRoutes.js
│   ├── apiPaymentRoutes.js
│   ├── apiSavedRoutes.js
│   ├── authRoutes.js
│   ├── intentRoutes.js
│   ├── listingRoutes.js
│   └── paymentRoutes.js
├── scripts/
├── services/
│   ├── actionRegistry.js
│   ├── availabilityService.js
│   ├── comparisonService.js
│   ├── intentParser.js
│   ├── localNlp.js
│   ├── navigationService.js
│   ├── paymentService.js
│   ├── ragService.js
│   ├── workflowExecutor.js
│   └── workflowPlanner.js
├── utils/
├── views/
│   ├── bookings/
│   ├── includes/
│   ├── intent/
│   ├── layouts/
│   ├── listings/
│   ├── pages/
│   ├── payments/
│   └── users/
├── .env.example
├── package.json
└── README.md
```

---

## Getting Started

### Prerequisites

Install the following:

- Node.js
- npm
- MongoDB
- Git (optional)

### 1. Clone the Repository

```bash
git clone <your-repository-url>
cd SpectroV
```

If you have already downloaded the project, open the project folder in your terminal.

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the project root directory.

Example configuration:

```env
PORT=3000
MONGO_URL=mongodb://127.0.0.1:27017/GramaStays
NODE_ENV=development
SESSION_SECRET=replace-this-with-a-long-random-secret

# Optional Razorpay configuration
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=

# Optional LLM configuration
GEMINI_API_KEY=
LLM_MODEL=gemini-3.5-flash-lite
OPENAI_API_KEY=
```

Keep your credentials private. Never upload your `.env` file to GitHub.

The local intent parser and deterministic fallback can work without an LLM API key.

### 4. Start MongoDB

Ensure that MongoDB is running.

Default local connection:

```text
mongodb://127.0.0.1:27017/GramaStays
```

### 5. Seed Sample Data

```bash
npm run seed
```

This command inserts sample accommodation listings and creates demo accounts.

**Warning:** The current seed script clears existing listing documents and recreates demo accounts. Do not run it against a database containing important data.

### 6. Start the Application

```bash
npm start
```

Open your browser:

```text
http://localhost:3000
```

---

## Demo Accounts

| Role | Email | Password |
|---|---|---|
| Host | host@gramastay.in | Host@1234 |
| Traveler | traveler@gramastay.in | Traveler@1234 |

These accounts are intended only for local development and demonstration.

Change or remove these credentials before public deployment.

---

## Main Application Pages

| Page | Route | Description |
|---|---|---|
| Home | `/` | Main landing page |
| IntentOS | `/intent` | Natural-language interaction |
| Listings | `/listings` | Browse accommodation |
| Property Details | `/listings/:id` | View property information |
| Compare | `/compare` | Compare properties |
| Saved Stays | `/saved` | View favourite properties |
| History | `/history` | View previous IntentOS activity |
| Profile | `/profile` | Manage user profile |
| Host Listings | `/my-listings` | Manage owned properties |
| Bookings | `/bookings` | View bookings |
| Payment | `/payment` or `/checkout` | Continue checkout |
| Privacy Policy | `/privacy` | Privacy information |
| Terms | `/terms` | Platform terms |

Some pages require authentication. Host operations require appropriate permissions.

---

## API Overview

The application provides REST API endpoints alongside its web pages.

### Health and Listings

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check application health |
| GET | `/api/listings` | Retrieve listings |
| GET | `/api/listings/:id` | Retrieve listing details |
| POST | `/api/listings` | Create a listing |
| PUT | `/api/listings/:id` | Update a listing |
| DELETE | `/api/listings/:id` | Delete a listing |

### IntentOS

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/intent/parse` | Parse a natural-language request |
| POST | `/api/intent/execute` | Execute a supported workflow |
| POST | `/api/intent/context/clear` | Clear IntentOS context |
| GET | `/api/intent/history` | Retrieve IntentOS history |

### Authentication

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register an account |
| POST | `/api/auth/login` | Log in |
| POST | `/api/auth/logout` | Log out |
| GET | `/api/auth/me` | Get current account |

### Saved Properties

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/saved` | Retrieve saved properties |
| POST | `/api/saved` | Save a property |
| DELETE | `/api/saved/:id` | Remove a saved property |

### Bookings

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/bookings` | Retrieve user bookings |
| POST | `/api/bookings` | Create a booking |

### Payments

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/payments/create-order` | Create a payment order |
| POST | `/api/payments/verify` | Verify a payment |
| POST | `/api/payments/fail` | Record a failed or cancelled payment |
| POST | `/api/payments/test-sign` | Local test-signature helper |
| GET | `/api/payments/booking/:bookingId` | Retrieve payment information |

Authenticated endpoints require a valid application session. Refer to the route and controller implementation for exact request parameters and response formats.

---

## Booking and Payment Workflow

The payment workflow follows these steps:

1. The user selects a property.
2. The user provides booking dates and guest details.
3. The application validates the booking details and property availability.
4. A payment order is created.
5. The payment response is sent to the backend.
6. The backend verifies the payment signature.
7. The booking is confirmed after successful verification.

The project includes a local test/sandbox path for development when merchant credentials are not configured.

For live payments, configure valid Razorpay merchant credentials and follow the payment provider's integration requirements.

**Security:** Never store raw card numbers, CVV, expiry details, or UPI PINs in the application. Use the payment provider's secure checkout experience.

---

## Testing

Run the configured verification scripts using:

```bash
npm test
```

The test command runs the verification scripts configured in `package.json`.

Tests may require a running MongoDB instance and the expected local environment configuration.

---

## Security Notes

- Use a strong and unique session secret.
- Keep `.env` and API credentials private.
- Never commit private credentials to GitHub.
- Use HTTPS in production.
- Enable secure cookie settings in production.
- Maintain authentication and ownership checks.
- Do not use demo credentials in a public deployment.
- Do not run seed scripts on important production data.
- Configure payment credentials securely before accepting real payments.

---

## Project Goal

GramaStay IntentOS aims to make accommodation discovery and booking easier through natural-language interaction.

Instead of navigating through multiple filters and pages, users can describe their requirements in everyday language and let IntentOS coordinate supported actions within the platform.

**GramaStay IntentOS – Discover stays through conversation.**
