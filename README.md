# Director — Movie Library & Watchlist PWA

**Director** is a multi-user movie watching database designed for both mobile and desktop browsers. It presents your movie lists like classic video rental store shelves, supports streaming links and physical shelf locations, works offline as an installable Progressive Web App (PWA), and runs locally against MySQL 8+ under PM2.

---

## Features

- **Rental Store Shelves & Catalog List View**: Switch between upright poster shelves and a compact table view with watched checkboxes and star rating averages.
- **Configurable Pagination**: Browse shelves and the catalog table at `25`, `50`, `100`, `250`, `1000`, or **All** items per page, with a one-click **View All** toggle. Your preferred page size is remembered locally.
- **Personal & Shared Lists**: Create multiple movie lists (`private`, shared with `all` users, or shared with specific `users` and `groups`). Shared shelves are visually distinguished from your own lists.
- **User Groups**: Organize friends and household members into custom groups for easy list sharing.
- **Direct Streaming URLs**: Store a direct `http://` or `https://` streaming URL on any movie—including physical disc entries—with clickable **Stream** links on shelf cards, list rows, movie detail modals, and movie suggestions.
- **Smart Movie Entry**:
  - **Search IMDb**: Look up movies by title, pick from multiple matches, and pull poster art and IMDb links automatically.
  - **Share Link Import**: Paste a URL—or full share text from a mobile share sheet—from streaming services (Netflix, Prime Video, Apple TV+, Max, Disney+, Hulu, MUBI, Criterion Channel, Letterboxd, IMDb). Any non-URL text is ignored automatically and the cleaned URL is placed in the **Streaming URL** field.
  - **Barcode Scanner**: Scan UPC/EAN barcodes on Blu-ray, 4K UHD, or DVD cases with your camera or enter digits manually.
  - **Bulk CSV Import**: Upload or paste a CSV file to add up to 500 movies per batch directly to any shelf, with a live preview and downloadable template.
- **Ratings, Reviews & Suggestions**: Rate and review any movie you can see (average ratings display on the shelf). Suggest new titles—or pick any movie already in the database—to send to other users with its streaming platform and streaming URL.
- **Multi-User Accounts & Security**:
  - Local MySQL 8+ authentication with `scrypt` password hashing.
  - Persistent `HttpOnly` sessions with configurable expiry (`SESSION_EXPIRY` in `.env`).
  - Email verification for new self-registered accounts and password recovery via SMTP.
  - Regular users and administrators; Admin console supports creating/editing users, resetting passwords, manually verifying accounts, resending verification emails, and managing platforms/formats.
  - Admin routes (`/admin` and `/api/admin/*`) can be restricted to local/VPN CIDR ranges via `ADMIN_VPN_ENFORCE=true`.
  - Confirmation dialogs protect all deletion operations.
- **Installable PWA & Offline Support**: Install Director on iOS, Android, or desktop. Previously loaded shelves remain viewable offline; auth and admin endpoints are never cached.
- **PM2 Ready & Auto-Increment Build Versioning**: Ships with `ecosystem.config.cjs`, auto-incrementing `1.0.X` build versions shown in PM2, and structured stdout/stderr logging (with sensitive fields and query tokens automatically redacted).

---

## Tech Stack

- **Frontend**: React 19, Vite 8, Tailwind CSS 4, `lucide-react`, `vite-plugin-pwa`, `@zxing/library` (barcode scanning)
- **Backend**: Node.js (22+ recommended), Express 4, TypeScript (`tsx` in dev, `esbuild` bundle in production)
- **Database**: MySQL 8+ (`mysql2`) — falls back to an ephemeral in-memory preview store only when `MYSQL_HOST` is blank
- **Email**: Nodemailer (SMTP)
- **Process Manager**: PM2 (`ecosystem.config.cjs`)

---

## Quick Start (Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your local settings (MySQL, SMTP, `SESSION_SECRET`, etc.):
   ```bash
   cp .env.example .env
   ```
3. Start the development server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000` (or the `PORT` configured in `.env`). On first run with an empty database, Director shows a one-time setup screen to create the primary administrator account.

---

## Production Build & PM2 Deployment

1. Build the client and server (this also auto-increments the build number in `build-info.json` from `1.0.X` to `1.0.(X+1)`):
   ```bash
   npm run build
   ```
2. Ensure `.env` is configured in the project root (especially `PORT`, `MYSQL_*`, `SESSION_SECRET`, `SESSION_EXPIRY`, `ADMIN_VPN_ENFORCE`, and `SMTP_*`).
3. Start or reload under PM2:
   ```bash
   pm2 start ecosystem.config.cjs
   # After future builds or .env edits:
   pm2 reload ecosystem.config.cjs --update-env
   # One-time switch if an older PM2 entry used `script: 'node'` so the version column populates:
   pm2 delete director && pm2 start ecosystem.config.cjs
   ```
4. View status, build version, and logs:
   ```bash
   pm2 list
   pm2 logs director
   ```
   `ecosystem.config.cjs` launches `dist-server/server.js` with `interpreter: 'node'` so PM2 reads the auto-incremented `1.0.X` version from `package.json` into the `version` column of `pm2 list`.
   Logs are written to:
   - `./logs/director-out.log` (startup info, mutating API actions, deletions, CSV imports)
   - `./logs/director-error.log` (warnings, rejected requests, failed deletes/saves, unhandled errors)

---

## Environment Variables (`.env`)

Copy `.env.example` to `.env` and adjust as needed. Never commit `.env` with real credentials.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port the server listens on (read by both `server/config.ts` and `ecosystem.config.cjs`). |
| `NODE_ENV` | `production` | `production` serves the built `dist/` bundle; `development` runs Vite middleware. |
| `APP_URL` | `http://localhost:3000` | Public base URL used in password-reset and email-verification links. |
| `SESSION_SECRET` | *(random per boot)* | Strong random string used to sign session tokens. Set a stable value in production so sessions survive PM2 restarts. |
| `SESSION_EXPIRY` | `7d` | Session lifetime (`s`, `m`, `h`, `d`, `w`; plain numbers default to hours; clamped between `5m` and `365d`). |
| `MYSQL_HOST` | `127.0.0.1` | MySQL 8+ hostname (leave blank only for ephemeral preview mode). |
| `MYSQL_PORT` | `3306` | MySQL port. |
| `MYSQL_USER` | `director` | MySQL username. |
| `MYSQL_PASSWORD` | `""` | MySQL password. |
| `MYSQL_DATABASE` | `director_movies` | Target database name (tables and migrations are created automatically on startup). |
| `MYSQL_SSL` | `false` | Set `true` for TLS-enabled/managed MySQL hosts. |
| `MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL` | `true` | Automatically enabled for loopback hosts (`127.0.0.1`, `localhost`, `::1`) for MySQL 8 `caching_sha2_password` auth. |
| `ADMIN_VPN_ENFORCE` | `false` | Set `true` in production to restrict `/admin` and `/api/admin/*` to `ADMIN_ALLOWED_CIDRS`. |
| `ADMIN_ALLOWED_CIDRS` | loopback + RFC1918 + `fc00::/7` | Comma-separated IP addresses or CIDR ranges allowed to reach admin pages. |
| `TRUST_PROXY` | `false` | Set `true` only when running behind a trusted reverse proxy (nginx/Caddy/WireGuard). |
| `SMTP_HOST` | `127.0.0.1` | SMTP mail server host for password resets and account verification. |
| `SMTP_PORT` | `587` | SMTP port (`587` STARTTLS, `465` TLS). |
| `SMTP_SECURE` | `false` | Set `true` for implicit TLS (typically port `465`). |
| `SMTP_USER` | `""` | SMTP username (optional for local relays). |
| `SMTP_PASSWORD` | `""` | SMTP password. |
| `SMTP_FROM` | `Director <noreply@example.local>` | Sender header for outgoing emails. |
| `SMTP_ALLOW_INVALID_CERT` | `false` | Accept self-signed/invalid/hostname-mismatched TLS certs on non-loopback SMTP servers (loopback hosts allow this automatically). |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` | Alternative toggle (`false` to skip TLS cert verification on non-loopback SMTP). |
| `REQUIRE_EMAIL_VERIFICATION` | `true` *(when SMTP set)* | Require self-registered users to verify their email before signing in. Set `false` to allow immediate sign-in. |
| `OMDB_API_KEY` | `""` | Optional OMDb key for richer metadata; falls back to the free IMDb suggestion API if blank. |
| `DIRECTOR_ADMIN_SETUP_KEY` | `""` | Optional passcode required on the one-time first-run Admin setup form. |

---

## Using Director

### First-Run Setup & Admin Panel
- If no users exist, Director prompts you to create the initial **Administrator** account (optionally requiring `DIRECTOR_ADMIN_SETUP_KEY`).
- From the **Admin** tab, administrators can:
  - Create new user accounts (optionally verified immediately or sent a 24-hour verification email).
  - Edit existing users (name, email, role, verification status, optional password reset).
  - Manually verify pending users or resend verification emails.
  - Add, edit, and delete streaming services and physical formats (e.g., Blu-ray, 4K UHD, DVD).
- Note: Administrators cannot demote or delete their own currently signed-in account, or un-verify themselves while verification is required.

### Adding Movies
1. **Search IMDb**: Type a title, click Search, and select the matching film to auto-fill title, year, IMDb ID/URL, and poster.
2. **Share Link**: Paste either a bare URL or full share text copied from a streaming app (e.g., `"Check out Dune! https://www.netflix.com/title/81362709"`). Director strips the surrounding text, looks up metadata, detects the platform when possible, and populates the **Streaming URL** field.
3. **Barcode**: Use your device camera or type a UPC/EAN barcode for physical media.
4. **Import CSV**: Click **Import CSV** on the **Shelves** toolbar to upload a `.csv` file (or paste CSV rows), pick the destination shelf, preview parsed rows, and import up to 500 movies per batch.

### Suggesting Movies (`Picks` Tab)
- Choose a recipient and either **pick any movie already in your visible library** (auto-filling title, year, poster, IMDb link, platform, and streaming URL) or enter a custom movie.
- Include the **Streaming Platform** and **Streaming URL** so the recipient can click **Stream** straight from their suggestion list or add the movie directly to one of their shelves.

---

## CSV Import Format & Template

The **Import CSV** modal accepts standard UTF-8 CSV files (with optional BOM and quoted fields). Column headers are **case-insensitive** and ignore spaces, underscores, or hyphens.

### Supported Columns

| Column | Required | Accepted Header Aliases | Example / Notes |
| --- | --- | --- | --- |
| `title` | **Yes** | `title`, `movieTitle`, `name`, `movie` | `"Dune: Part Two"` (rows missing a title are skipped) |
| `year` | No | `year`, `releaseYear` | `2024` (valid range `1888–2050`) |
| `director` | No | `director` | `"Denis Villeneuve"` |
| `genre` | No | `genre`, `genres` | `"Sci-Fi"` |
| `runtimeMinutes` | No | `runtimeMinutes`, `runtime`, `minutes`, `length` | `166` |
| `platform` | No | `platform`, `streamingPlatform`, `service`, `format`, `platformName` | Matched case-insensitively to an existing platform name in Admin; otherwise left Unassigned |
| `streamingUrl` | No | `streamingUrl`, `platformUrl`, `streamUrl`, `url`, `link`, `watchUrl` | Must be a valid `http://` or `https://` URL |
| `physicalLocation` | No | `physicalLocation`, `location`, `shelf`, `shelfLocation` | `"Living Room · Shelf A1"` |
| `barcode` | No | `barcode`, `upc`, `ean` | `"097361157948"` |
| `imdbId` | No | `imdbId` | `"tt15239678"` or embedded metadata like `"Tmdb=14161\|Imdb=tt1190080\|Tvdb=678"` (automatically extracts the `tt...` ID, builds `imdbUrl` if blank, and looks up the movie poster from IMDb when `posterUrl` is empty; you can also pick any custom column in the modal's **Embedded IMDb ID Column** dropdown) |
| `imdbUrl` | No | `imdbUrl`, `imdb` | `"https://www.imdb.com/title/tt15239678/"` |
| `posterUrl` | No | `posterUrl`, `poster`, `image`, `imageUrl` | Valid `http://` or `https://` image URL (leave blank to auto-fetch from IMDb when an IMDb ID is present) |
| `synopsis` | No | `synopsis`, `description`, `overview`, `notes`, `plot` | Short description or personal notes |
| `watched` | No | `watched`, `seen`, `isWatched` | `true`/`false`, `yes`/`no`, `1`/`0`, or `watched` |

### CSV Template

You can click **Download Template** inside the **Import CSV** modal, or copy the template below:

```csv
title,year,director,genre,runtimeMinutes,platform,streamingUrl,physicalLocation,barcode,imdbId,imdbUrl,posterUrl,synopsis,watched
"Dune: Part Two",2024,"Denis Villeneuve","Sci-Fi",166,"Max","https://play.max.com/","","","tt15239678","https://www.imdb.com/title/tt15239678/","","Paul Atreides unites with the Fremen.",false
"The Godfather",1972,"Francis Ford Coppola","Crime",175,"4K UHD Shelf","","Living Room · Shelf A1","097361157948","tt0068646","https://www.imdb.com/title/tt0068646/","","The aging patriarch transfers control of his clandestine empire.",true
```

---

## Troubleshooting

- **PM2 `EADDRINUSE` on port 3000**: Check what process holds the port (`ss -tlnp | grep 3000`) or set a different `PORT` in `.env`, then run `pm2 reload ecosystem.config.cjs --update-env`.
- **MySQL 8 `ER_NOT_SUPPORTED_AUTH_MODE` / public key retrieval**: Loopback connections automatically enable `allowPublicKeyRetrieval`. For remote MySQL 8 servers, set `MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=true` or configure `MYSQL_SSL=true`.
- **SMTP self-signed certificate error**: Loopback mail relays automatically accept self-signed/hostname-mismatched certificates. For LAN/internal mail servers, set `SMTP_ALLOW_INVALID_CERT=true` in `.env`.
- **Sessions lost after server restart**: Set a permanent random `SESSION_SECRET` in `.env` so existing cookies remain valid across PM2 restarts.
- **Admin panel blocked**: If `ADMIN_VPN_ENFORCE=true`, verify your client IP (or proxy `X-Forwarded-For` with `TRUST_PROXY=true`) is included in `ADMIN_ALLOWED_CIDRS`.
- **Checking detailed errors**: Run `pm2 logs director` or inspect `./logs/director-error.log`.
