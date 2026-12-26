# Clipdesk v1.1 — Vercel + Neon PostgreSQL

This version keeps the existing responsive clipping dashboard and upgrades its persistent backend to PostgreSQL, with a Vercel Functions entry point and protected daily scheduling. **No SQLite file is created on Vercel.** The app remains a single-administrator MVP.

## Deploy to your existing Vercel project

1. Connect the Neon database through **Vercel > Marketplace / Storage**. In the Clipdesk project's **Settings > Environment Variables**, verify that **DATABASE_URL** is present in the Production environment. The integration normally injects it automatically. Never reveal or paste the connection string into public chats, GitHub or browser code.
2. In your existing local repository, back up your changes and any SQLite data. Copy this release's source over the repository (keep its `.git/`, `.env`, `.env.local` and `data/`). Use the included `.gitignore` to keep secrets out of Git.
3. Add the following server-only environment variables in the Vercel dashboard. Do not copy the example placeholders verbatim.

| Name | Value / reason |
| --- | --- |
| DATABASE_URL | Automatically supplied by Neon; pooled PostgreSQL connection string |
| ADMIN_USERNAME | `admin` or your chosen login |
| ADMIN_PASSWORD | Your own new, unique password, minimum 12 characters |
| DEMO_MODE | `false` for the real, empty workspace |
| CRON_SECRET | Random secret of 32+ characters (generate with `openssl rand -hex 32`) |
| YOUTUBE_API_KEY | Google Cloud YouTube Data API v3 key (optional until live sync) |
| APP_ORIGIN | Leave unset for same-origin detection, or set exactly `https://clipdesk-ten.vercel.app` for that production address |

**Important:** Remove the old `APP_ORIGIN=http://localhost:3000` from Vercel's production variables if you configured it previously. The v1.1 app sets secure cookies automatically on Vercel. The former `DB_PATH` and `SYNC_INTERVAL_MINUTES` settings are no longer used.

4. In Vercel **Settings > Build and Deployment**, set the Framework Preset to **Other**, Root Directory to the repository root, and Node.js to 24.x. The included `vercel.json` specifies the build, static output directory, API routing, function duration, and daily cron. Remove old conflicting build overrides. Fluid compute must remain enabled for the configured 120-second maximum duration.
5. Push to the GitHub main branch:

```bash
git status
git add .
git status
git commit -m "Clipdesk v1.1 - Vercel and Neon PostgreSQL"
git push origin main
```

Check that no `.env`, `.env.local` or database file appears in staged files before committing.

6. Open your Vercel deployment after it builds. Browse to **https://clipdesk-ten.vercel.app/health**. On a working deployment it responds with JSON like `{"ok":true,"version":"1.1.0","database":"postgres"}`. Open the site and sign in with the username and password you set. Tables are created automatically when the server initializes; no manual SQL is needed.
7. For live analytics, enable YouTube Data API v3 in Google Cloud, add an API-restricted key as `YOUTUBE_API_KEY`, and redeploy. Register channels and videos or use recent uploads discovery. Press **Sync statistics**.

### Mode and migration

The app intentionally refuses to switch an existing PostgreSQL workspace between demo and live mode. For a live project use `DEMO_MODE=false` from the start. If you want fictional data, connect a separate empty Neon database and set `DEMO_MODE=true`. No default production password is supplied.

If you already recorded real local data in v1.0, use the optional one-time migration with a *new, empty* live PostgreSQL database:

```bash
npm ci
# In .env.local, set the target DATABASE_URL and DEMO_MODE=false
npm run migrate:sqlite -- /absolute/path/to/your/live.sqlite
```

The migration copies channels, campaigns, registered videos, reported views and rewards, and tasks in a transaction. It retains IDs and adjusts identity sequences, refuses demo and nonempty destinations, and opens the SQLite source read-only. YouTube public statistics are deliberately not copied; refresh them with the official API. Login sessions, sync logs and local secrets are not migrated. Back up the source first.

### Local development

Use Node.js 24 and run:

```bash
npm ci
cp .env.example .env
# Fill in DATABASE_URL and ADMIN_PASSWORD in the .env file.
npm start
```

Visit http://localhost:3000. You can also use Vercel CLI to pull development environment variables into .env.local. Use a separate development database rather than your production records. For local scheduled sync, use the manual button or a trusted external scheduler calling the protected cron endpoint; a permanent setInterval is no longer used.

## Features retained

- Dashboard: active channels, tracked videos, campaign-reported rewards, milestone queue, campaign budgets and sync activity.
- Channels: create, edit, archive, pause, delete, filter, CSV/TSV import, duplicate handle guard and official API duplicate-alias check.
- Campaigns: client labels, USD budgets, per-1,000-view rate and minimum reported view thresholds.
- Videos: registered Shorts URLs, campaign links, review status, manually reported values and imports.
- Analytics: individual public YouTube views, likes and comments, timestamped snapshots, recent public upload discovery.
- Publishing tasks: authorised manual publishing checklist and due dates.
- Sync logs: persistent runs and a shared PostgreSQL lease preventing concurrent syncs and conflicting mutations.
- Authentication: Secure/HttpOnly/SameSite cookies, hashed persisted sessions, password-rotation invalidation, origin validation and persistent per-IP login throttling.
- CSV import and export; normalised import examples in `examples/`.

## Scheduling, API limitations and acceptable use

The included `vercel.json` triggers `GET /api/cron` daily at 03:00 UTC. Set CRON_SECRET in Vercel to authorise it. If the YouTube key is not configured, the job performs maintenance and skips live stats. Manual sync is available after logging in. The daily cadence is chosen for a non-commercial Hobby prototype; the legacy cron configuration is still supported. For a production commercial operation, use a plan or provider that permits commercial use, and set a schedule appropriate for provider quotas and budget. Vercel Hobby is restricted to personal/non-commercial use. A 30-minute schedule requires suitable supporting infrastructure/plan.

Each sync processes channels in bounded parallel groups, with batched video-stat requests and an approximately 75-second request budget. Incomplete runs show how many videos were deferred; least-recently-synced entries come first on later runs. Very large imports or channel lists may require a background queue for guaranteed completion. Split imports into modest files (maximum 500 rows). No 149-channel production load test has been performed.

The application uses authorised official public YouTube Data API endpoints only. No account password storage, browser impersonation, proxy rotation, fabricated views, social account generation or automatic mass publishing is included. Review API Terms and applicable data obligations before use. Public metrics remain separate per video and expire after 29 days; the dashboard combines only internal records and independently imported reported campaign figures. Public YouTube views are not payable views. There is no confirmed authorised Whop/Content Rewards submission or earnings API, so CSV/manual reporting is retained. The app does not directly upload videos, submit Whop clips, verify payments or transfer funds.

## CSV formats

Import UTF-8 CSV/TSV files; register channels before importing campaign submissions. The import is atomic and duplicate URLs are detected.

Channels:
```csv
name,ref,account,niche,status
Example Channel,@replace-with-real-handle,Team A,Education,Active
```

Reports (replace fictional URLs and handles):
```csv
video_url,channel_ref,title,status,reported_views,reward_usd
https://youtu.be/AbC123dEf45,@replace-with-real-handle,Example clip,Submitted,12000,12.00
```

Select the associated campaign in the import dialog. Map your authorised Content Rewards export onto these columns. Payments are imported as USD amounts; Pending maps to Submitted. Empty number cells clear the corresponding report values. For spreadsheet-injection safety, exports prefix formula-like text with a single quote, including @handles; carefully normalise trusted exports before reimporting.

## Verification

```bash
npm ci
npm test
npm run build
```

Tests run the HTTP routes against an isolated embedded PostgreSQL engine (PGlite), mock official-shaped YouTube responses, and verify PostgreSQL schema, sessions, CRUD, imports, report separation, duplicate checks, data retention, Vercel rewrites and scheduled endpoint authorization, database lease, demo isolation and frontend render templates. No real Neon credential or YouTube key is required for these tests. The production pg driver is included but the actual Vercel/Neon deployment and browser interactions remain to be verified on your account.

Useful references:
- https://vercel.com/docs/functions/runtimes/node-js
- https://vercel.com/docs/storage
- https://vercel.com/docs/schedules/cron-jobs
- https://vercel.com/legal/terms
- https://developers.google.com/youtube/data/reference/rest/v3/videos/list
- https://developers.google.com/youtube/terms/developer-policies
