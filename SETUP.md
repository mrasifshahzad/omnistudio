# OmniStudio Phase 1: setup guide

## 1. Supabase (database)
1. supabase.com -> New project (pick a region near Pakistan, e.g. Mumbai/Singapore). Save the database password.
2. SQL Editor -> New query -> paste the whole of `sql/schema.sql` -> Run. This creates `packages`, `users`, `credit_logs`, `admin_audit`, the limit/reset functions, and 4 sample packages.
3. Project Settings -> Database -> Connection string -> **Transaction pooler** (port 6543). This is your `DATABASE_URL`.

## 2. Upstash Redis (login rate limiting)
upstash.com -> Create database -> copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. (Without them login limiting still works but only per server instance.)

## 3. Environment variables
Copy `.env.example` to `.env.local` (local) and add the same names in Vercel -> Project -> Settings -> Environment Variables.
- `SESSION_SECRET`: `openssl rand -base64 48`
- **Admin panel is at `/admin`.** While testing, the temporary login built into `lib/auth.ts` works with no variables (see the section at the bottom).
- `ADMIN_USER` + `ADMIN_PASSWORD_HASH_B64` (needed before launch): run `npm install`, then `node scripts/hash.mjs` (it asks for the password) and paste the printed line.
- `DATABASE_URL`, `UPSTASH_*`, `NEXT_PUBLIC_SITE_URL`

## 4. Deploy
Commit and push. Vercel builds automatically. Open `/admin`, sign in, create a package or use the samples, then **Create client account**. Copy the WhatsApp message (or press "Send on WhatsApp") and send it to the client.

## How the rules work
- **Daily reset:** "today" is calculated in Asia/Karachi time inside the database. At 12:00 AM PKT the next request sees a fresh `daily_used = 0`. No cron job is needed.
- **Limit check:** the browser calls `/api/generate` before every generation. The database function `consume_credits` locks the client row and checks, in order: suspended, expired, daily limit, total credits, then deducts. Two parallel requests cannot overspend.
- **Price:** 10 credits per video/image, fixed on the server (`JOB_COST` in `app/api/generate/route.ts`).
- **Refunds:** call `select refund_credits(user_id, amount, reason)` from your job worker when a generation really fails. (The demo UI does not refund; its failures are simulated in the browser.)
- **Passwords:** stored only as bcrypt hashes. A new or reset password is shown to you once, and the client must change it at first login.
- **Admin protection:** the secret path only hides the page. The real protection is the admin login, checked on the server in every `/api/admin/*` call, with an 8-hour session, 5 attempts per 15 minutes per IP, and an audit log of every action.

## Quick test checklist
1. Create a client with a small daily limit (for example 30) -> log in with the sent details -> change password.
2. Generate 3 videos (30 credits) -> the 4th is refused with "Daily credit limit reached".
3. Admin -> Suspend -> the client is blocked on the next request.
4. Admin -> "± Credits" with a reason -> check Activity -> Credit log and Admin audit.

---
# Phase 2 + 3 (already included in this project)

**If you already ran the Phase 1 `schema.sql`:** run the whole updated `sql/schema.sql` again in the Supabase SQL Editor. It is safe to repeat: it only adds the new tables/columns (settings, user_devices, payments, model_costs, generations).

## What was added
| Feature | Where | How it works |
|---|---|---|
| Payment tracking | Admin > Payments, Clients > Renew | Every renewal records amount, method (JazzCash/Easypaisa/bank/cash/other), reference. "Record a payment" covers anything else. Totals for today / month / all time. CSV export. |
| Renewals | Clients > Renew | One form: extends expiry, adds the package credits to what is left, applies the package daily + device limit, converts a trial, records the payment. |
| Renewal alerts | Admin > Dashboard | Lists accounts expiring in the next N days (Settings, default 3), recently expired accounts, and low-credit accounts, each with a "Remind on WhatsApp" button (message ready). Clients also see a banner in the app when their package ends within 3 days. |
| Device limits | Clients table, Packages | Each browser gets a private random id at login. An account can register `max_devices` browsers (package default; Growth 2, Pro 3, others 1). A new device over the limit is refused. **Reset devices** logs the client out everywhere at once. Clearing cookies counts as a new device, so expect an occasional reset request. |
| Usage chart | Admin > Dashboard | Credits used per day (Pakistan time) and totals. |
| API cost vs profit | Admin > Dashboard, Settings | You enter your real cost per generated item for each model (Settings). Every `/api/generate` call stores that price. Dashboard shows revenue (payments), estimated API cost in PKR (USD x your rate), profit and margin, cost per model, and profit per client (lowest first). |
| Maintenance mode | Admin > Settings | One switch + message. While ON no client can generate (they see your message); admin, logins and history keep working. You can also switch off a single model (untick Active). |
| Trials | Clients > Free trial accounts | Creates 1 to 20 trial logins at once (default 50 credits, 50 per day, 24 hours, 1 device, 10 prompts at a time; change in Settings). Renewing converts a trial into a paid client. |

## Important: set your real model costs
`model_costs` ships with sample numbers (video 0.20 to 0.60 USD, image 0.04 USD). They are placeholders. Open **Admin > Settings > Model API cost** and enter what your provider really charges per item, otherwise the profit figures are meaningless. Set the USD to PKR rate there too.

## Worker note (real generation later)
When a real job fails, call `select fail_generation(<generation_id>, <failed_items>)`. It refunds the credits and removes that cost from the analytics. `/api/generate` returns `generation_id` for this.

---
# If the Vercel build fails

1. **`ESLint must be installed in order to run during builds`**: your repository still has an old `next.config.js`. Replace it with the one in this project (it contains `eslint: { ignoreDuringBuilds: true }`). Also delete `.eslintrc.json` if you do not need it.
2. **`supabaseUrl is required` in `/api/admin`**: your repository contains a file `app/api/admin/route.ts` that is NOT part of this project (it uses `@supabase/supabase-js` and needs `NEXT_PUBLIC_SUPABASE_URL`). This project has no such file and does not use supabase-js: it talks to Supabase's Postgres directly through `DATABASE_URL`. Delete that file (and the `app/api/admin/route.ts`'s old siblings if they differ), remove `@supabase/supabase-js` from `package.json`, and copy this project's `app/`, `lib/`, `sql/`, `scripts/`, `middleware.ts`, `package.json`, `next.config.js`, `tsconfig.json` over the repo.
3. Add every variable from `.env.example` in Vercel (Settings > Environment Variables) for **Production and Preview**, then redeploy. Missing `DATABASE_URL` or `SESSION_SECRET` makes the app show a loading screen or errors.
4. After pushing, check the repo on GitHub: `app/api/admin/` must contain only `audit`, `analytics`, `export`, `login`, `logout`, `overview`, `packages`, `payments`, `settings`, `trials`, `users`.

---
# Admin login says "Invalid credentials"
1. Open Vercel > Project > Logs > Runtime Logs and look at the line `[admin-login] rejected` for `/api/admin/login`. It says which part is wrong: `usernameMatches`, `passwordMatches`, `hashLooksValid`, and `configuredUserLength` (compare with the length of the username you type; a larger number means a stray space or quote in ADMIN_USER).
2. Make the hash with `node scripts/hash.mjs` (no argument). It asks for the password, so characters like `$` or `!` cannot be changed by the terminal (they are changed inside double quotes). Paste the single line it prints into `ADMIN_PASSWORD_HASH_B64`.
3. Check a hash without redeploying: `node scripts/check-admin.mjs`.
4. After changing variables, **Redeploy**. The warning `TimeoutNegativeWarning` in the logs is a harmless Node message, not the cause.


---
# TEMPORARY ADMIN LOGIN (testing only) and how to switch it off
- Admin panel: `https://your-site/admin`. Client login: `https://your-site/login`.
- The temporary username and password are built into `lib/auth.ts` (`TEMP_ADMIN_USER`, `TEMP_ADMIN_HASH`; only a hash of the password is stored in the code). They work with no Vercel variables.
- A red banner "Temporary admin login is ON" shows inside the admin panel until you switch it off.
- **Before launch:**
  1. Set `ADMIN_USER` and `ADMIN_PASSWORD_HASH_B64` in Vercel (made with `node scripts/hash.mjs`), and a real `SESSION_SECRET`.
  2. Set `DISABLE_TEMP_ADMIN=1` in Vercel and redeploy (then delete the "TEMPORARY ADMIN LOGIN" block in `lib/auth.ts`).
  3. Keep the GitHub repository **private** while the temporary login exists. Because the password also appeared in a chat, treat it as exposed and never reuse it elsewhere.
- Five wrong attempts lock the admin login for 15 minutes (per IP).
- If `SESSION_SECRET` is not set, sessions use a secret derived from `DATABASE_URL`. This is fine for testing; set a real `SESSION_SECRET` before launch (it logs everyone out once).
