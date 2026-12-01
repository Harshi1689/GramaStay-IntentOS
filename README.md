# GramaStay 🏡
### Discover Affordable Stays in Rural and Tourist Destinations

GramaStay is a centralized accommodation platform that helps travelers discover and explore affordable stays in villages and tourist destinations.

The platform connects travelers with local accommodation providers, making it easier to find budget-friendly places without searching across multiple booking platforms.

## 📌 Project Overview

Finding affordable accommodation in rural areas and less-explored tourist destinations can be difficult. Many local stays are not easily accessible through popular booking platforms.

GramaStay aims to solve this problem by providing a centralized platform where users can explore accommodation listings shared by local providers.

## 🎯 Objectives

- Provide a centralized platform for accommodation listings.
- Help travelers discover affordable stays.
- Promote local accommodations in villages and tourist destinations.
- Make accommodation information easily accessible.
- Provide a simple interface for managing stay listings.

## ✨ Features

- **View Listings:** Browse available accommodation listings.
- **Create Listings:** Add new stays with title, description, image, price, location, and country.
- **View Details:** Explore individual accommodation information.
- **Edit Listings:** Update existing listing information.
- **Delete Listings:** Remove unwanted listings.
- **Image Support:** Display accommodation images with a default image option.
- **Responsive UI:** Bootstrap-based interface for different screen sizes.

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | Backend runtime |
| Express.js | Server and routing |
| MongoDB | NoSQL database |
| Mongoose | MongoDB object modeling |
| EJS | Dynamic page rendering |
| ejs-mate | Layout and template management |
| HTML5 | Page structure |
| CSS3 | Styling |
| JavaScript | Application logic |
| Bootstrap 5.3.3 | Responsive UI |
| Font Awesome | Icons |

## 🏗️ Project Architecture

GramaStay follows an MVC-inspired architecture.

- **Model:** Manages listing data using Mongoose.
- **View:** Displays pages using EJS templates.
- **Controller / Routes:** Handles application requests and business logic.

### Application Workflow

1. User accesses the GramaStay application.
2. Express receives the HTTP request.
3. Routes handle the requested operation.
4. Mongoose interacts with MongoDB.
5. Data is retrieved or updated.
6. EJS renders the response.
7. The user sees the updated page.

## 🗄️ Database Design

**Database:** GramaStays

**Collection:** listings

### Listing Schema

| Field | Data Type |
|---|---|
| title | String |
| description | String |
| image.filename | String |
| image.url | String |
| price | Number |
| location | String |
| country | String |

MongoDB stores accommodation information as documents, while Mongoose defines the schema and manages database operations.

## 📂 Project Structure

```text
GramaStay/
│
├── models/
│   └── listing.js
│
├── routes/
│   └── listing.js
│
├── views/
│   ├── layouts/
│   │   └── boilerplate.ejs
│   │
│   ├── listings/
│   │   ├── index.ejs
│   │   ├── new.ejs
│   │   ├── show.ejs
│   │   └── edit.ejs
│   │
│   └── includes/
│       ├── navbar.ejs
│       └── footer.ejs
│
├── public/
│   ├── css/
│   └── js/
│
├── app.js
├── package.json
└── README.md
```

## ⚙️ Installation and Setup

### 1. Clone the Repository

```bash
git clone <your-repository-url>
```

### 2. Navigate to the Project

```bash
cd GramaStay
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Start MongoDB

Ensure your local MongoDB server is running.

### 5. Run the Application

```bash
node app.js
```

### 6. Open in Browser

```text
http://localhost:8080/listings
```

## 🔮 Future Enhancements

- User authentication and authorization.
- Search and filter accommodation listings.
- Booking and reservation functionality.
- Secure image uploading and storage.
- Payment gateway integration.
- Improved UI and user experience.
- Reviews and ratings for accommodations.

## 👨‍💻 Project Status

GramaStay is currently under development. The core listing management functionality is being implemented, with additional features planned for future versions.

---

**GramaStay – Discover Local Stays, Explore More, Spend Less!**
