# 🎬 Movie Matrix Server

<div align="center">

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express.js](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![JWT](https://img.shields.io/badge/JWT-000000?style=for-the-badge&logo=JSON%20web%20tokens&logoColor=white)

**A powerful RESTful API backend for the Movie Matrix application**

[Features](#-features) • [API Documentation](#-api-documentation) • [Installation](#-installation) • [Environment Variables](#-environment-variables)

</div>

---

## 📋 Table of Contents

- [Overview](#-overview)
- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [Installation](#-installation)
- [Environment Variables](#-environment-variables)
- [API Documentation](#-api-documentation)
  - [Movie Routes](#movie-routes)
  - [Review Routes](#review-routes)
  - [Watchlist Routes](#watchlist-routes)
  - [User Routes](#user-routes)
  - [Statistics Routes](#statistics-routes)
- [Database Schema](#-database-schema)
- [Deployment](#-deployment)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🌟 Overview

**Movie Matrix Server** is a comprehensive backend API built with Node.js and Express.js that powers a movie management platform. It provides a complete set of RESTful endpoints for managing movies, user reviews, watchlists, and user interactions.

### Key Capabilities

- 🎥 Full CRUD operations for movie management
- ⭐ User review and rating system with automatic average calculation
- 📝 Personal watchlist management
- 👤 User authentication and management
- 📊 Real-time statistics and analytics
- 🔒 Secure data handling with Firebase Admin integration

---

## ✨ Features

### Movie Management

- ✅ Add, update, and delete movies
- ✅ Get all movies or filter by user
- ✅ View detailed movie information with reviews
- ✅ Top-rated movies listing
- ✅ Recently added movies feed

### Review System

- ✅ Add, update, and delete reviews
- ✅ Automatic rating aggregation
- ✅ Review moderation support
- ✅ User-specific review management
- ✅ Prevent duplicate reviews per user

### Watchlist

- ✅ Add/remove movies to personal watchlist
- ✅ View complete watchlist with movie details
- ✅ Watchlist count statistics

### Statistics & Analytics

- ✅ Total movies count
- ✅ Total users count
- ✅ Total reviews count
- ✅ User-specific watchlist count

---

## 🛠 Tech Stack

| Technology         | Purpose                         |
| ------------------ | ------------------------------- |
| **Node.js**        | Runtime environment             |
| **Express.js**     | Web framework                   |
| **MongoDB**        | NoSQL database                  |
| **Firebase Admin** | Authentication & authorization  |
| **JSON Web Token** | Secure token generation         |
| **CORS**           | Cross-origin resource sharing   |
| **dotenv**         | Environment variable management |

---

## 🚀 Installation

### Prerequisites

- Node.js (v14 or higher)
- MongoDB Atlas account or local MongoDB installation
- Firebase project (for authentication)

### Steps

1. **Clone the repository**

   ```bash
   git clone https://github.com/SarwarMorshad/movie-matrix-server.git
   cd movie-matrix-server
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Set up environment variables**

   Create a `.env` file in the root directory:

   ```env
   DB_USERNAME=your_mongodb_username
   DB_PASSWORD=your_mongodb_password
   PORT=3000
   ```

4. **Start the server**

   ```bash
   npm start
   ```

   The server will run on `http://localhost:3000`

---

## 🔐 Environment Variables

Create a `.env` file with the following variables:

```env
# MongoDB: either a full connection string...
MONGODB_URI=mongodb+srv://user:password@cluster0.example.mongodb.net/?appName=Cluster0
# ...or the older username/password pair (used when MONGODB_URI is not set)
DB_USERNAME=your_mongodb_username
DB_PASSWORD=your_mongodb_password
DB_NAME=movieMatrixDB

# Firebase Admin (verifies the ID tokens sent by the client). Use ONE of:
# base64 of the service-account JSON (recommended on Vercel)
FIREBASE_SERVICE_ACCOUNT=base64-encoded-service-account-json
# or a path to the JSON file (handy locally)
FIREBASE_SERVICE_ACCOUNT_PATH=../serviceAccountKey.json

# TMDB (TV series and film data). Use ONE of:
TMDB_ACCESS_TOKEN=your-tmdb-api-read-access-token   # preferred
TMDB_API_KEY=your-tmdb-v3-api-key

# Stripe (paid plans). Use a TEST-mode secret key. Without it the /billing routes return 503.
STRIPE_SECRET_KEY=sk_test_...
# Signing secret of the Stripe webhook endpoint (whsec_…). Without it /webhooks/stripe returns 503.
STRIPE_WEBHOOK_SECRET=whsec_...
# Client addresses Stripe may send people back to after checkout (comma-separated, optional)
CLIENT_URLS=http://localhost:5173,https://moviematrixbyshovon.netlify.app

# Server Configuration
PORT=3000
```

**Getting a Stripe test key:** in the Stripe dashboard, switch on **Test mode**, then **Developers → API keys** and copy the **Secret key** (`sk_test_…`). No products need setting up: checkout prices come from `src/config/plans.js`. Pay with Stripe's test card `4242 4242 4242 4242`, any future date and any CVC.

**Getting a TMDB token:** create a free account at themoviedb.org, then go to **Settings → API**, request an API key (Developer) and copy the **API Read Access Token**. Without it the `/tv/*` and `/films/*` routes return `503`.

To make the base64 value for Vercel from the downloaded key file:

```bash
node -e "console.log(require('fs').readFileSync('serviceAccountKey.json').toString('base64'))"
```

⚠️ **Never commit your `.env` file or `serviceAccountKey.json` to version control!**

### 🔒 Authentication

Routes that change data, or read personal data, need a Firebase ID token:

```
Authorization: Bearer <firebase-id-token>
```

| Access | Routes |
| --- | --- |
| Public | `GET /movies`, `/movies/:id`, `/movies-top-rated`, `/movies-recent`, `/movies-browse`, `/reviews/:movieId`, `/reviews/:type/:id`, `/stats/*`, all `/tv/*`, `/films/*`, `/people/*` and `/watch/*` routes |
| Logged in | `POST /movies`, `POST /reviews`, `GET /my-movies`, `GET /my-reviews`, `POST /users`, `GET /users/me`, `PATCH /users/me`, watchlist routes |
| Owner or admin | `PUT/DELETE /movies/:id`, `PUT/DELETE /reviews/:id` |

Identity always comes from the token: `addedBy`, `userEmail` and watchlist emails sent in the body are ignored. A user is an admin when their document in the `users` collection has `role: "admin"`.

**Verified emails:** email/password accounts must verify their email (Firebase sends the link at sign-up). Until they do, logged-in routes answer `403` with `code: "EMAIL_NOT_VERIFIED"`. The only exception is `POST /users`, which saves the profile right after sign-up. Google sign-ins are already verified, and accounts created before `VERIFICATION_REQUIRED_SINCE` in `src/config/auth.js` are grandfathered.

| Error code | Status | Meaning |
| --- | --- | --- |
| `TOKEN_MISSING` | 401 | No `Authorization` header |
| `TOKEN_INVALID` | 401 | Token expired or not from this Firebase project |
| `EMAIL_NOT_VERIFIED` | 403 | Email/password account that hasn't clicked its verification link |

---

## 📡 API Documentation

### Base URL

```
http://localhost:3000
```

---

### Film Routes (TMDB)

Movies from TMDB are called **films** in the API, to keep them apart from the members' movies stored in MongoDB.

```http
GET /films/lists/:list?page=   # trending (this week) | trending_today | popular | top_rated | now_playing | upcoming
GET /films/genres              # [{ id, name }]
GET /films/discover?genre=&sort=popular|rating|newest&page=    # plus the advanced filters below
GET /films/:id                 # details: runtime, age rating, directors, cast, trailer key, logo URL, similar films
```

Film and series details (`GET /films/:id`, `GET /tv/:id`) include `logoUrl`: the title's logo artwork from TMDB (English, or without text), or `null` when there is none.

Films can be saved to My List like series: `POST /watchlist/films` with `{ "filmId": <TMDB id> }` and `DELETE /watchlist/me/films/:filmId` (logged in). `GET /watchlist/me/all` returns them with `type: "film"`.

**Advanced filters** on `/films/discover` and `/tv/discover` need a logged-in Pro or Premium account (`401 TOKEN_MISSING` or `403 PLAN_LIMIT` otherwise); genre and sort are public. Unknown values are ignored.

| Parameter | Values |
| --- | --- |
| `year` | `2024`, a decade such as `1990s`, or `older` (before 1970); for a series, when it first aired |
| `minRating` | `1`–`10`; only titles with enough votes (100 for films, 50 for series) |
| `length` | Films: `short` (under 90 min), `medium` (90–120), `long` (over 120). Series, per episode: `short` (under 30 min), `medium` (30–59), `long` (60 or more) |
| `language` | Original language, e.g. `en`, `bn`, `ko` |

### Search

One endpoint searches the whole catalogue (public):

```http
GET /search?q=&type=all|film|series&page=
```

Returns `{ query, results, members, page, totalPages, total }`. `results` are TMDB film and series cards (each with `type: "film"` or `"series"`; people and titles without a poster are left out). `members` holds up to 12 of the members' own movies whose title matches, on page 1 only.

### Profile Routes ("Who's watching?")

Each account can have up to 5 viewer profiles. All routes need a logged-in user and only ever touch that account's own profiles.

```http
GET    /profiles                # list, oldest first; creates the main profile from the account name on first use
POST   /profiles                # { name, avatar, pin? } -> 201 profile; 409 PROFILE_LIMIT when there are 5
PATCH  /profiles/:id            # { name?, avatar?, pin?, removePin?, currentPin? }
DELETE /profiles/:id            # { currentPin? }; the main profile can't be deleted
POST   /profiles/:id/unlock     # { pin } -> { unlocked: true }
POST   /profiles/:id/reset-pin  # { pin? }; forgotten PIN: sets a new one, or removes the lock without `pin`
```

A profile is `{ id, name, avatar, isPrimary, isKids, hasPin, createdAt }`. `isKids: true` makes it a Kids profile (not allowed for the main profile). Names are 1–20 characters and unique per account (ignoring case). `avatar` is one of `avatar-1` … `avatar-12` (drawn by the client).

**PIN lock:** a PIN is 4 digits, stored as a salted scrypt hash and never returned. Changing or removing the PIN, or deleting a locked profile, needs `currentPin`. A wrong PIN gives `403 WRONG_PIN`; after 5 wrong tries the profile is locked for 5 minutes (`429 PIN_LOCKED`). The right PIN on `POST /profiles/:id/unlock` returns a `token` (valid 30 days; only its hash is stored). Changing or removing a PIN signs every device out of that profile.

**Forgotten PIN:** `POST /profiles/:id/reset-pin` doesn't ask for the old PIN. Instead the account owner must have signed in again (password or Google) within the last 5 minutes, or it answers `403 RECENT_SIGN_IN_REQUIRED`. The time comes from the signed Firebase token.

**Which profile is in use:** per-profile routes (My List, viewing history, likes, reminders and watched episodes) read the `X-Profile-Id` header (missing = the main profile, for older clients) and check it belongs to the account. A PIN-locked profile also needs its token in `X-Profile-Token`, or the server answers `403 PROFILE_LOCKED`. Items saved to My List before profiles existed belong to the main profile.

### Viewing history ("Continue watching")

Per profile, newest first, up to 40 titles:

```http
GET    /history/me?limit=        # { items: [{ type, viewedAt, ...card }] }
POST   /history                  # { type: "film" | "series" | "movie", id } — opening a title again moves it to the front
DELETE /history/me/:type/:id     # take one title out
DELETE /history/me               # clear this profile's history
```

Cards are looked up on the server (TMDB or the members' movies), never taken from the client.

### People

```http
GET /people/:id                  # TMDB person id, from `cast[].id` on a film or series
                                 # { id, name, photoUrl, job, biography, birthday, deathday, birthplace, knownFor, films, series }
```

`films` and `series` are newest first and `knownFor` is the 12 most voted-for titles; each card also has the person's `role`. Directing and creating count as well as acting. Talk shows, news, documentaries about them and other appearances as themselves are left out, unless that's all there is.

### Where to watch

```http
GET /watch/:type/:id?country=BD  # type: film | series (TMDB id)
                                 # { country, countries, link, stream, free, ads, rent, buy }
```

Streaming services, shops and rentals that have the title in one country, each as `{ id, name, logoUrl }`. Without `country` it's the visitor's own, from the `x-vercel-ip-country` header Vercel adds (`US` on a local server). `countries` lists the country codes with any service for the title. The data comes from JustWatch through TMDB, and JustWatch must be credited where it's shown.

### Like / dislike

One answer per profile and title. Only that profile sees it; it steers the recommendations below.

```http
GET /likes/me/:type/:id          # type: film | series | movie -> { value: "like" | "dislike" | null }
PUT /likes                       # { type, id, value: "like" | "dislike" | null } — null takes it back
```

### New & upcoming, reminders

```http
GET    /releases/upcoming        # the next 180 days, soonest first (public)
GET    /releases/new             # the last 30 days, newest first (public)
GET    /reminders/me             # { items }, soonest first, undated last
POST   /reminders                # { type: "film" | "series", id }; 400 ALREADY_RELEASED, 409 REMINDER_LIMIT
DELETE /reminders/me/:type/:id
```

Releases are `{ results }` with up to 40 films and 40 series, the most popular on TMDB in that time, each a card with `type` and `releaseDate`. A film's date is its first release anywhere, a series' date its first episode (new seasons aren't included). With `?kids=1`, new films must be rated G or PG; upcoming films rarely have a rating yet, so those are Animation / Family films.

Reminders belong to the profile in use, up to 100 waiting. Dates are checked again with TMDB when the list is read, as releases often move. A title stays on the list for 30 days after it's out. Once it's out, it shows up in the notifications below.

### Notifications

```http
GET  /notifications/me           # { items: [{ id, kind, type, titleId, title, date, seen, ... }], unseen }, newest first
POST /notifications/me/seen      # { ids: ["film-550-out"] }
```

Worked out when asked for, for the profile in use; nothing is emailed or pushed. Two kinds:

- `episodes`: episodes of a series in My List from the last 14 days that aired since it was saved and aren't ticked off as watched, one notification per series (`season`, `episode`, `episodeName` of the latest, and `count`). Looks at the 40 series saved last.
- `released`: a title with a reminder that came out in the last 30 days.

### Watched episodes

```http
GET /episodes/me/:seriesId       # { watched: { "1": [1, 2, 3] } } — season -> episode numbers
PUT /episodes/me/:seriesId       # { season, episode, watched: true | false }; without `episode`, the whole season
GET /episodes/me/next            # { items: [{ ...card, next: { season, episode, name, airDate } }] }
```

Per profile. Only episodes that have aired can be ticked off. `next` is the first aired episode after the furthest one watched, for up to 20 series, last ticked first; series the profile is up to date with are left out.

### Recommendations ("Because you liked / watched …")

```http
GET    /recommendations/me       # { rows: [{ because: { type, id, title, reason: "liked" | "watched" }, items: [card] }] }
```

Up to 3 rows for the profile in use, based on the titles it liked and opened last (taking turns, a like first), using TMDB's suggestions for each. Disliked titles never start a row. Titles it already opened, liked or disliked are left out, and none appears in two rows. Members' movies are matched to TMDB by exact title and year. In a Kids profile every title is checked against its US age rating, and unrated ones are left out.

### Surprise me

```http
GET    /surprise/me?skip=film-550,series-1396   # { item: card | null, because: { type, id, title, reason } | null }
```

One random title for the profile in use that it hasn't opened, liked or disliked: a suggestion for something it liked (these count double) or opened lately, rated 6 or higher. Without history, or when there's nothing new, a well-known and well-rated title (`because` is then null). `skip` leaves out titles it was just shown. Kids profiles only get titles with an allowed US age rating.

### Kids profiles

While a Kids profile is in use, the client adds `?kids=1` to catalogue requests, and the server only returns titles **up to PG** (rules in `src/config/kids.js`):

- **Films** (`/films/lists/:list`, `/films/discover`): only US ratings G and PG. "Coming soon" uses the Animation / Family genres, since unreleased films rarely have a rating yet.
- **TV** (`/tv/lists/:list`, `/tv/discover`): TMDB can't filter TV by rating, so the Kids and Family genres are used (without Crime, Drama, War & Politics).
- **Title pages** (`/films/:id`, `/tv/:id`): anything rated above PG / TV-PG (or an unrated film) gives `403 KIDS_BLOCKED`; "More like this" is filtered too.
- **People** (`/people/:id`): only films rated G or PG, and series from the same genres as the TV rows.
- **Search** keeps only Animation / Family films and Kids / Family series; **members' movies** (`/movies-top-rated`, `/movies-recent`, `/movies-browse`) only the Animation genre.

`kids=1` is a viewing filter set by the app, not a security boundary.

### Billing Routes (Stripe Checkout, test mode)

```http
POST /billing/checkout             # { plan: "pro" | "premium", interval: "monthly" | "yearly" } -> { url } of a Stripe payment page
GET  /billing/checkout/:sessionId  # after paying: checks the session with Stripe, then -> { plan, interval }
```

Both need a logged-in user. Prices come from `src/config/plans.js` (never from the client). Stripe returns people to `<client>/plans/success?session_id=…`, where the client calls the second route; the server only changes the plan if Stripe says that session is complete and paid, and belongs to the caller. The user gets `plan` and `billing: { interval, customerId, subscriptionId, since }`. Moving from one paid plan to another cancels the old Stripe subscription, so nobody pays for two. 

#### Managing a plan, and staying in sync with Stripe

```http
POST /billing/portal     # -> { url } of Stripe's Customer Portal (cancel at period end, update card, invoices)
POST /billing/sync       # re-reads the member's subscription from Stripe -> { plan, limits, billing }
POST /webhooks/stripe    # Stripe's signed notifications (raw body, checked with STRIPE_WEBHOOK_SECRET)
```

The portal's settings are created through the API the first time and remembered in the `settings` collection, so nothing needs setting up in the Stripe dashboard. Plan changes stay on the Plans page. The client calls `/billing/sync` when the member comes back from the portal, so the page is right straight away; the webhook keeps everything right afterwards (renewals, failed payments, a cancelled plan ending). It handles `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`, and only the account's current subscription can change its plan. `GET /users/me` returns `plan`, `limits` and `billing: { interval, status, renewsAt, endsAt, canManage }` — never Stripe ids.

**Setting up the webhook (test mode):** in Stripe go to **Developers → Webhooks → Add endpoint**, use `https://<your-server>/webhooks/stripe`, pick the three events above, then copy the endpoint's **Signing secret** (`whsec_…`) into `STRIPE_WEBHOOK_SECRET` on Vercel. Locally, `stripe listen --forward-to localhost:3000/webhooks/stripe` prints a secret to use instead.

#### Plan limits

| | Free | Pro | Premium |
|---|---|---|---|
| My List (whole account) | 50 titles | unlimited | unlimited |
| Movies you can add | 10 | unlimited | unlimited |
| Profiles | 1 | 2 | 5 |
| Kids profiles | no | yes | yes |
| Advanced filters | no | yes | yes |

Going over a limit gives `403 { code: "PLAN_LIMIT", limit, max, plan, message }`. Nothing is deleted when a plan ends: existing items and profiles stay, only adding more is blocked. Limits live in `src/config/plans.js`.

### Admin Routes

Admins only (`verifyToken` + `requireAdmin`). Roles live in the `users` record:

| Role | Can |
| --- | --- |
| `user` | Use the app |
| `admin` | Open the admin pages; suspend and restore members |
| `superadmin` | Everything an admin can, plus make or remove admins and suspend or restore admins |

The super admin is the owner. It is set directly in the database and can't be changed or suspended through the API, so there is always one account in control.

```http
GET   /admin/users?search=&role=user|admin&plan=free|pro|premium&status=active|banned&page=
PATCH /admin/users/:uid       # { role?: "user" | "admin", banned?: true | false, reason? }
```

The list comes from Firebase (everyone who can sign in: provider, email verified, joined, last sign-in) merged with MongoDB (role, plan, ban, movies added, reviews, profiles), newest first, 20 per page, with a `summary` of totals. **Banning** disables the Firebase account and revokes its sessions, so the person can't sign in; any token they still hold gets `403 ACCOUNT_BANNED` from every logged-in route. Unbanning re-enables the account. Nobody can change or ban themselves, a suspended admin loses the role, and only the super admin can change roles.

#### Content, reviews and the hero

```http
GET   /admin/reviews?search=&status=visible|hidden&page=
PATCH /admin/reviews/:id      # { hidden: true | false }
GET   /admin/movies?search=&sort=newest|oldest|title|rating|reviews&page=
GET   /admin/hero
PUT   /admin/hero             # { items: [{ type: "film" | "series", id }] }, up to 6, in order
GET   /hero                   # public: the picked titles as cards; [] means "use trending"
```

Reviews appear as soon as they're written. An admin can **hide** one: it stays in the database but disappears from the movie page and no longer counts toward the community rating. Deleting a review or a movie uses the normal `DELETE` routes, which allow admins. **Hero picks** are up to 6 TMDB films or series (each needs a wide picture), stored in `settings`; with none saved, and always for Kids profiles, the home page hero shows this week's trending titles.

#### Stats

```http
GET /admin/stats?days=30|90|365|all
```

`now` is the current state: accounts, paid accounts, plans, movies, reviews and `monthlyCents` (what active subscriptions bring in per month, yearly ones divided by 12). The rest covers the chosen period: `signups` per day, week or month (UTC, from Firebase), and the titles `saved` to My List and `viewed` most, up to 8 each, counted per profile.

### Movie Routes

When adding or editing a movie, the server only keeps these fields and checks them: `title`, `genre` (one of the 15 genres in `src/utils/movieInput.js`), `releaseYear` (1888 to five years from now), `director`, `cast`, `rating` (0–10), `duration` (1–900 minutes), `plotSummary` (10+ characters), `posterUrl` (`http(s)` link), `language`, `country`. Anything else is ignored; bad values get a `400` with a message.

#### Get All Movies

```http
GET /movies
```

**Response:** Array of all movies

---

#### Get Single Movie

```http
GET /movies/:id
```

**Parameters:**

- `id` (path) - Movie ID

**Response:** Movie object with reviews, average rating, and review count

---

#### Get My Movies

```http
GET /my-movies?email={userEmail}
```

**Query Parameters:**

- `email` (required) - User's email

**Response:** Array of movies added by the user

---

#### Get Top Rated Movies

```http
GET /movies-top-rated
```

**Response:** Top 5 highest-rated movies

---

#### Get Recently Added Movies

```http
GET /movies-recent
```

**Response:** Latest 6 movies

---

#### Add Movie

```http
POST /movies
```

**Request Body:**

```json
{
  "title": "Inception",
  "genre": "Sci-Fi",
  "releaseYear": 2010,
  "director": "Christopher Nolan",
  "cast": ["Leonardo DiCaprio", "Tom Hardy"],
  "rating": 8.8,
  "duration": "148 min",
  "plotSummary": "A thief who steals corporate secrets...",
  "posterUrl": "https://example.com/poster.jpg",
  "language": "English",
  "country": "USA",
  "addedBy": "user@example.com"
}
```

---

#### Update Movie

```http
PUT /movies/:id
```

**Parameters:**

- `id` (path) - Movie ID

**Request Body:** Same as Add Movie

---

#### Delete Movie

```http
DELETE /movies/:id
```

**Parameters:**

- `id` (path) - Movie ID

**Note:** Also deletes all associated reviews

---

### Review Routes

#### Get Reviews for a Movie

```http
GET /reviews/:movieId
```

**Parameters:**

- `movieId` (path) - Movie ID

**Response:** Array of approved reviews

#### Get Reviews for a Film or Series

```http
GET /reviews/film/:tmdbId
GET /reviews/series/:tmdbId
```

**Response:** `{ reviews: [{ _id, rating, comment, userName, userPhoto, createdAt, updatedAt, mine, hidden }], communityRating }`. `communityRating` is the average, or `null` with no reviews. Public; email addresses are left out, and `mine` is true on the caller's own review when they send a token. A review hidden by an admin is sent only to its author, with `hidden: true`.

---

#### Get My Reviews

```http
GET /my-reviews?email={userEmail}
```

**Query Parameters:**

- `email` (required) - User's email

---

#### Add Review

```http
POST /reviews
```

**Request Body:**

```json
{
  "movieId": "60d5ec49f1b2c8b1f8c4e1a1",
  "rating": 8.5,
  "comment": "Great movie!"
}
```

For a film or series, send `"type": "film"` or `"series"` and `"tmdbId"` instead of `movieId`. The reviewer's name and photo come from their account, and a film's or series' title and poster from TMDB.

**Validations:**

- Rating must be between 1-10
- Comments are text, up to 2000 characters
- Users can only review a title once
- Automatically updates movie's average rating

---

#### Update Review

```http
PUT /reviews/:id
```

**Parameters:**

- `id` (path) - Review ID

**Request Body:**

```json
{
  "rating": 9.0,
  "comment": "Updated comment",
  "userEmail": "user@example.com"
}
```

---

#### Delete Review

```http
DELETE /reviews/:id?email={userEmail}
```

**Parameters:**

- `id` (path) - Review ID
- `email` (query) - User's email

---

### Watchlist Routes

#### Get User's Watchlist

```http
GET /watchlist/:email
```

**Parameters:**

- `email` (path) - User's email

**Response:** Array of movies in watchlist with full details

---

#### Add to Watchlist

```http
POST /watchlist
```

**Request Body:**

```json
{
  "email": "user@example.com",
  "movieId": "60d5ec49f1b2c8b1f8c4e1a1"
}
```

---

#### Remove from Watchlist

```http
DELETE /watchlist/:email/:movieId
```

**Parameters:**

- `email` (path) - User's email
- `movieId` (path) - Movie ID

---

### User Routes

#### Save User

```http
POST /users
```

**Request Body:**

```json
{
  "email": "user@example.com",
  "name": "John Doe",
  "photoURL": "https://example.com/photo.jpg"
}
```

**Note:** Prevents duplicate user creation. The name may be at most 60 characters; the photo URL is optional but must be an `http(s)` link. New users start with `role: "user"` and `plan: "free"`.

#### Get / Update My Profile

```http
GET /users/me
PATCH /users/me
```

`GET` returns the signed-in user's record with `role` and `plan`. `PATCH` takes `{ "name"?: string, "photoURL"?: string }` (send only what changes; an empty `photoURL` removes the photo) and returns the updated record.

---

### Statistics Routes

#### Get Total Movies Count

```http
GET /stats/movies-count
```

#### Get Total Users Count

```http
GET /stats/users-count
```

#### Get Total Reviews Count

```http
GET /stats/reviews-count
```

#### Get Watchlist Count

```http
GET /stats/watchlist-count/:email
```

---

## 💾 Database Schema

### Collections

#### movies

```javascript
{
  _id: ObjectId,
  title: String,
  genre: String,
  releaseYear: Number,
  director: String,
  cast: Array<String>,
  rating: Number,
  duration: String,
  plotSummary: String,
  posterUrl: String,
  language: String,
  country: String,
  addedBy: String (email),
  reviewCount: Number
}
```

#### reviews

```javascript
{
  _id: ObjectId,
  movieId: String,             // a member's movie, or instead:
  mediaType: "film" | "series",
  tmdbId: Number,
  title: String,               // saved from TMDB, with posterUrl
  posterUrl: String,
  rating: Number,
  comment: String,
  userEmail: String,
  userName: String,
  userPhoto: String,
  createdAt: Date,
  updatedAt: Date,
  moderated: Boolean
}
```

#### watchlist

```javascript
{
  _id: ObjectId,
  email: String,
  movieId: String,
  addedAt: Date
}
```

#### users

```javascript
{
  _id: ObjectId,
  email: String,
  name: String,
  photoURL: String
}
```

---

## 🌐 Deployment

This project is configured for deployment on **Vercel**.

### Deploy to Vercel

1. Install Vercel CLI:

   ```bash
   npm i -g vercel
   ```

2. Login to Vercel:

   ```bash
   vercel login
   ```

3. Deploy:

   ```bash
   vercel
   ```

4. Set environment variables in Vercel dashboard:
   - `DB_USERNAME`
   - `DB_PASSWORD`

### Alternative Deployment Options

- **Heroku**
- **Railway**
- **Render**
- **AWS EC2**
- **DigitalOcean**

---

## 🤝 Contributing

Contributions are welcome! Please follow these steps:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

---

## 📄 License

This project is licensed under the **ISC License**.

---

## 👨‍💻 Author

**Sarwar Morshad**

- GitHub: [@SarwarMorshad](https://github.com/SarwarMorshad)

---

## 🙏 Acknowledgments

- Express.js team for the amazing framework
- MongoDB team for the robust database
- Firebase team for authentication services
- All contributors and users of Movie Matrix

---

<div align="center">

**⭐ Star this repository if you find it helpful!**

Made with ❤️ for movie enthusiasts

</div>
