# Clipdesk v1.0 — clipping operations portal

A self-hosted **single-administrator MVP** for monitoring YouTube clipping campaigns. It provides the application source, persistent database, responsive frontend, backend API, sample data, tests and Docker configuration. It is not a Whop clone and does not impersonate any existing platform.

## Quick start (local demo)

Requirements: Node.js **24 or newer** with its built-in SQLite module. No package installation is required.

```bash
cp .env.example .env
npm start
```

Open **http://localhost:3000**. Sign in with the username and password from your `.env` file:

- Username: `admin`
- Initial demo password: `change-this-to-a-long-unique-password`

The example credentials are for a private local demo only. Change the password before any network deployment. The sample data is fictional, does not identify real creator accounts, and makes no live requests. Demo mode is deliberately isolated from live mode.

Windows PowerShell: use `Copy-Item .env.example .env` instead of `cp`.

To run the checks:

```bash
npm test
```

## Included functionality

| Module | What works |
| --- | --- |
| Overview | Counts of registered channels and videos, internal workflow statuses, reported campaign rewards and milestone thresholds, recent runs |
| Channels | Create, edit, archive, pause, delete, search, CSV/TSV import; exact duplicate prevention; API-based alias duplicate check |
| Campaigns | Client labels, USD budgets, per-1,000-view rate, minimum reported views, notes and status |
| Videos | Register YouTube URLs, connect a video to a channel and campaign, edit review status, add manually reported views and rewards |
| Analytics | Per-video public views, likes, comments, timestamps, cached history and latest uploads discovery |
| Publishing tasks | Human-approved upload/review checklist, channel and campaign assignment, due date, completion |
| Sync history | Manual / scheduled official API reads, run outcomes, failures and interruptions |
| Integrations | Configuration status, campaign report CSV import, downloadable CSV report |
| Authentication | Single administrator login, server-side hashed session tokens, HttpOnly/SameSite cookies, login throttling, origin checks |

## Start a real workspace

1. Create a Google Cloud project, enable **YouTube Data API v3**, and create an API key restricted to this API. Use appropriate IP restrictions if hosting with a fixed outbound address.
2. Copy the example environment file. Set a new password with at least twelve characters and set:

```dotenv
DEMO_MODE=false
DB_PATH=./data/live.sqlite
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-your-own-long-unique-password
YOUTUBE_API_KEY=replace_with_your_actual_api_key
SYNC_INTERVAL_MINUTES=30
HOST=127.0.0.1
PORT=3000
APP_ORIGIN=http://localhost:3000
SECURE_COOKIE=false
```

3. Run `npm start`; log in and register authorised channels with their exact YouTube handle or channel ID.
4. Create campaigns, register the Shorts already published, or use **Discover** on a channel to list its 50 most recent public uploads. Choose the specific clips that belong to a campaign; discovery does not infer a campaign or classify a video as a Short.
5. Press **Sync statistics** or wait for the background interval. The service verifies the channel identity before fetching statistics, then batches video IDs (up to 50). Paused/archived channels are skipped. The UI shows the last observed timestamp; missing values are not assumed to be zero.
6. Import Content Rewards campaign reports, or manually enter reported values on each published video. These fields are kept separate from YouTube counters.

Demo databases cannot be opened in live mode. Use a fresh database path. Do not copy sample rows to a live account.

### API and reporting limitations

- Public statistics use official YouTube Data API endpoints. No Google passwords, browser cookies, proxy rotation, account creation, fake engagement or access-control bypasses are used.
- Public view counts are not payable views. Campaign qualification is based on the separately entered reported views. The dashboard's reported reward amounts are user-supplied; they are not a Whop account balance, a payment instruction or a verified payout.
- To avoid cross-owner aggregation of YouTube API data, the application shows public metrics **per video**, while dashboard totals are based on internal records and independently imported campaign reports. Non-authorised public metric snapshots are deleted after 29 days (on access or scheduled cleanup). Keep the app running for regular cleanup; perform deletion/refresh before reading old cached data. Do not use the project to aggregate unrelated channel owners' YouTube API data.
- No documented, authorised Whop/Content Rewards submission or earnings API was verified. The included integration is a CSV/manual reporting workflow. Automatic Whop submissions, approval and payout synchronisation are **not implemented**. Use any future provider-approved API only after obtaining documentation and the appropriate permissions.
- No direct publishing API is implemented. Publishing tasks are an internal workflow; uploads are performed in YouTube Studio by an authorised human, then the video link is registered here. A later OAuth-based publisher would require explicit account consent, appropriate permissions, compliant upload controls, and provider review where applicable.
- This is a private single-admin installation, not a multi-tenant SaaS. It has not been load-tested with 149 channels, audited for production security or tested with a live API key. Live API calls may fail due to quota, wrong handles, provider changes, network outages or missing data. Select an interval suitable for your quota and number of tracked channels; one channel-resolution call is currently made for each active channel with registered videos on each run. Manual sync runs keep their HTTP request open, so set a suitable proxy timeout or rely on background scheduling for large workspaces.
- Channel references are unique locally. **Check duplicates** resolves aliases using YouTube's public channel identifier and reports conflicts; it never merges records without user action. The button requires a live API key.

### CSV import

Use UTF-8 CSV or TSV. Import up to 2,000 rows per file. Imports are atomic. Examples are in `examples/`.

**Channels**

```csv
name,ref,account,niche,status
Example Channel,@replace-with-a-real-handle,Team A,Education,Active
```

Allowed status: Active, Paused, Archived. Import updates an exact existing handle/ID rather than creating a duplicate. Register each channel before importing campaign submissions.

**Campaign report**

```csv
video_url,channel_ref,title,status,reported_views,reward_usd
https://youtu.be/AbC123dEf45,@replace-with-a-real-handle,Example clip,Submitted,12000,12.00
```

The example is illustrative: replace its URL, handle and values. Content Rewards exports may use different columns. Map them to this schema before importing. `Pending` is mapped to `Submitted`; allowed statuses are Draft, Published, Submitted, Approved, Rejected, Paid. Existing video IDs are updated. The importer accepts a selected campaign ID; otherwise preserves existing assignment (new records are unassigned). Empty report numbers clear the corresponding values. All reward and campaign money fields are USD.

For spreadsheet-injection safety, exported values that begin with a formula-like prefix (including @handles) are prefixed with a single quote. Remove that protection only when normalising a trusted exported handle for import; do not strip it from arbitrary untrusted spreadsheet input.

## Deployment

### Docker (optional)

```bash
cp .env.example .env
# Edit the credentials and mode.
docker compose up -d --build
```

The Compose file binds the port to localhost by default and stores persistent SQLite data in a named volume. It does not expose the app publicly or enable TLS on its own.

### VPS checklist

- Keep Node behind a TLS-enabled reverse proxy; set `APP_ORIGIN=https://your-domain.example` and `SECURE_COOKIE=true`. Adjust the port mapping and reverse-proxy location as needed.
- Protect `.env`, the persistent database, backups and server configuration with owner-only permissions. Never commit secrets.
- Use a long unique password, restrict administrative access, rate-limit requests at the reverse proxy and rotate credentials if exposed.
- Use one application process per database. SQLite is intentionally chosen to avoid external services for a private MVP. For larger multi-user deployments, implement PostgreSQL, separate worker queues, account roles and tenant isolation.
- Back up SQLite using its safe online backup mechanism, or stop the process and back up the database including any WAL/SHM sidecars consistently. Restore to a new path and validate before switching.
- Ensure backups containing public API data expire within the applicable retention period. Keep logs free of credentials. Test restoration.
- Review YouTube and Content Rewards terms, privacy notices, consent, data-retention policies, campaign rules and local privacy requirements before production use.

## Source structure

```
clipdesk/
  public/              HTML, CSS and browser JavaScript
  src/
    server.mjs         HTTP server, authentication, REST API, scheduler
    db.mjs             SQLite schema, transactions and demo data
    domain.mjs         Validation, identifiers and CSV parsing
    youtube.mjs        Public YouTube API client, snapshots and retention
  test/                API and frontend markup tests
  examples/            Normalised CSV templates
  .env.example         Server configuration
  Dockerfile
  compose.yaml
  package.json
```

The project deliberately uses native Node.js HTTP and SQLite with a dependency-free browser frontend. This differs from a React/PostgreSQL/Redis stack discussed during planning, in order to deliver a simpler self-contained runnable MVP. It is straightforward to split out the frontend or migrate the database and queue for a later production architecture.

## API reference

All routes except health, session and login require the authenticated session cookie. Write routes use JSON and check request origin.

| Endpoint | Methods |
| --- | --- |
| /health | GET |
| /api/session | GET |
| /api/login, /api/logout | POST |
| /api/state | GET |
| /api/channels, /api/campaigns, /api/videos, /api/tasks | POST |
| /api/{entity}/{id} | PUT, DELETE |
| /api/channels/{id}/recent | GET |
| /api/channels/check-duplicates | POST |
| /api/videos/{id}/history | GET |
| /api/videos/{id}/report | PUT |
| /api/sync | POST (optional channel_id) |
| /api/import/channels | POST (text) |
| /api/import/rewards | POST (text, optional campaign_id) |
| /api/export | GET |

## Verification

Run `npm test`: the test suite uses real HTTP and in-memory SQLite, with a mocked YouTube API response. It tests login and session revocation, origin checks, duplicate registration, campaigns/videos/tasks, CSV import atomicity, public metrics versus reported figures, CSV export, retention purge, cascade deletion, isolated demo mode, frontend render templates and escape handling. Syntax checks also pass.

A full browser interaction test was not possible in the build environment because Chromium's executable was missing. Do a desktop/mobile browser acceptance test and a live-key integration test before using real client records.

Helpful official documentation:

- https://developers.google.com/youtube/data/reference/rest/v3/videos/list
- https://developers.google.com/youtube/data/reference/rest/v3/channels/list
- https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list
- https://developers.google.com/youtube/terms/developer-policies
- https://contentrewards.com/articles/how-to-report-ugc-campaign-results-to-clients
- https://docs.whop.com/api-reference/overview
