# Kit Forecast

Clinical trial sample collection, routing, and Monte Carlo logistics simulator for central labs, study teams, and clinical trial sites.

> **Synthetic data and planning estimates only.** Kit Forecast ships with a fictional oncology biomarker study (`AURORA-301`) and example loss probabilities. It is not a validated system and is not intended for regulated use.

## Features

- **Structured study plan (`schemaVersion: 1` JSON):** visits with UTC day offsets (including negative screening days), tube codes, tubes per visit, storage conditions, stability windows, and routing to all planned destinations.
- **Original tubes vs. aliquots:** primary collected tubes and split aliquots are tracked separately so collections are never overcounted. Pre-split losses cascade to all child aliquots; post-split losses affect only that aliquot.
- **Enrollment & weekly forecast:** editable subject count, site count, start date, enrollment duration, screening failure rate, and dropout rate projected by week, site, tube code, and destination.
- **Seeded Monte Carlo simulation:** deterministic draws derived from seed, iteration, entity ID, and event, with editable example probabilities for missed collection, improper storage, shipment-level transit loss, and destruction. Optional per-tube-code overrides can replace the global missed-collection, improper-storage, and destruction rates; blank overrides fall back to the global sliders. Transit loss stays shipment-level. Stability-window expiry compares sampled site, transit, and processing dwell hours with each tube or aliquot’s study stability window. Reports median (P50) and 10th–90th percentile ranges across simulated runs, including median usable yield by tube code.
- **Interactive visualization:** switchable weekly timeline (by tube code or by destination, plus table view), left-to-right sample flow diagram, play/pause/scrub timeline controls, an expand view that makes the time lapse the primary on-screen element, and a sample & shipment inspector showing full parent-to-aliquot lineage.
- **In-app study editor & upload:** upload or edit JSON directly with field-path validation; invalid edits keep the last valid study running. Designed around a single `parseStudy(unknown)` boundary ready for future AI lab-manual import.

## Modeling assumptions

- **Enrollment pacing:** Target enrolled subjects are distributed evenly across active sites and across the enrollment duration (in weeks) starting on the selected UTC start date.
- **Screening failures:** Additional screened subjects (`round(enrolled * rate / (1 - rate))`) attend only screening visits (`dayOffset < 0`) and do not proceed to post-screening visits.
- **Dropouts:** Post-screening visit retention declines linearly across the study follow-up window up to the configured dropout rate; once a subject drops out, all subsequent visits are skipped.
- **Shipment batching:** Samples are grouped into weekly shipments by `(site, destination, week)` (inbound to Central Lab for split tubes; outbound from Central Lab to downstream labs for post-split aliquots; direct site-to-destination for whole tubes). Transit loss is drawn once per shipment so every item in a lost shipment fails together.
- **Stability windows:** Typical site-hold, inbound-transit, central-processing, and outbound-transit hours are editable assumptions. Each run samples 0.5× to 1.5× those hours. Inbound dwell is checked against the parent tube window before aliquoting; total dwell through outbound transit is checked against each aliquot window.
- **Tube-code overrides:** Optional fictional rates in `defaultAssumptions.tubeLossOverrides` can replace missed collection, improper storage, or destruction for a `tubeTypes[].code`. Omitted overrides keep the global defaults. After a split, child aliquots keep the parent tube code and use that tube’s rate. Transit loss remains one draw per mixed weekly shipment.
- **Loss recording & conservation:** Each tube or aliquot is recorded once at the first stage where it fails and stops there. Every planned item ends either usable or lost in exactly one stage.
- **Percentiles:** P10, P50 (median), and P90 are computed independently from each metric's distribution across simulated runs (subgroup percentiles are never summed).

## Two-stage AI lab manual import & Vercel Hobby hosting (`api/extract-study.ts`)

Kit Forecast serves both the Vite frontend and a Node.js Vercel Function (`/api/extract-study`) from a single Vercel project, reusing the shared `parseStudy()` and `normalizeExtractionPayload()` boundaries.

1. **Stage 1 — Setup & intake:** Upload a lab manual PDF, Word `.docx`, or plain-text file (validated by format and **4 MB max**, comfortably under Vercel Hobby's 4.5 MB request body limit) and configure enrollment specs, or open the fictional `AURORA-301` study, upload a study JSON, or try the mocked fictional `HELIOS-204` lab manual demo.
2. **Review & Correct gate:** Extracted visits, tube codes, storage rules, stability windows, and aliquot routes open with source citations, flagged missing/uncertain fields, per-field semantic edit indicators, and live `parseStudy()` schema validation. Users can accept or correct each flag and edit visit and tube-type fields when extraction was wrong. Simulation runs only after user approval. Multi-arm lab manuals may extract `schemaVersion: 2` populations, schedule branches, and unresolved applicability (never flattened into a shared schedule); those drafts cannot yet be approved for simulation.
3. **Stage 2 — Interactive simulator:** Full timeline, sample flow diagram, inspector, expand view for the time lapse, and live enrollment/loss controls (with edited-field indicator carried from review).

### Privacy & data handling

- **Zero storage or logging of uploads:** Kit Forecast does not store or log uploaded lab manual bytes, filenames, or extracted study content.
- **Google Gemini free tier:** Uploaded PDFs, or text extracted in memory from Word `.docx` and plain-text lab manuals, are sent to Google Gemini (`gemini-3.5-flash-lite`) using the server-side `GEMINI_API_KEY` (never prefixed with `VITE_`). On Gemini's free tier, Google may use submitted content to improve its products and human reviewers may read it ([Gemini API Terms](https://ai.google.dev/gemini-api/terms)). Upload only synthetic or non-confidential documents.
- **Daily usage counters:** Each extraction request records a daily usage counter in Neon Postgres. The counter stores a daily-rotated salted SHA-256 hash of the client IP, not the IP itself. Rows older than 48 hours are deleted on the next extraction request, so old rows remain while the app is idle. The Stage 1 setup screen discloses this in the privacy notice.

### Fail-closed security & honest limitations

- **Vercel Authentication ("All Deployments"):** Available on Vercel Hobby. **Honest limitation:** a Vercel Function cannot programmatically inspect the Vercel Dashboard's Deployment Protection settings at runtime, because Vercel Authentication runs at the edge before invoking the function. To prevent accidental unconfigured public exposure, `api/extract-study.ts` fails closed (`503`) unless `VERCEL_AUTH_PROTECTION_ENABLED=true` (or `EXTRACT_AUTH_TOKEN` for local/CLI testing) is explicitly configured alongside an exact `ALLOWED_ORIGINS` allowlist (no `*` or `*.vercel.app` wildcards).
- **Preview deployments disabled by default:** `vercel.json` sets `"git": { "deploymentEnabled": false }` so no automatic Git deployments or PR previews run without explicit approval. Even if a preview deployment is created manually, `/api/extract-study` rejects `VERCEL_ENV=preview` with `403` unless `ALLOW_PREVIEW_EXTRACT=true` and the exact preview origin is listed in `ALLOWED_ORIGINS`.
- **Rate limiting & persistent daily usage caps:** Uses Vercel's trusted client IP header (`x-vercel-forwarded-for`, falling back to `x-real-ip`; never raw `x-forwarded-for`). Combines the existing per-instance burst limiter (**5 requests / 15 minutes** per IP) with persistent, atomic daily counters stored in **Neon Postgres (separate Neon Free project, called over HTTPS via `@neondatabase/serverless`)**: **100 Gemini calls per `America/Los_Angeles` day globally** and **15 calls per IP per `America/Los_Angeles` day** (IPs are SHA-256 hashed with a daily-rotating salted key so raw IPs are never stored). Usage is reserved atomically via a locked Postgres RPC before calling Gemini, every call sent to Gemini counts (including failed ones), rows older than 48 hours are deleted on the next extraction request (so old rows remain while the app is idle), and if the database is unconfigured or unavailable the endpoint fails closed (`503`) without calling Gemini.

### Private Vercel Hobby setup order & current status (Dec 27, 2026)

1. **Create the Vercel project (Done):** Project `kit-forecast` (`prj_a4c77kuOecsVQ992bsXyei73M7Ol`) in team `michaelvaldes07-8585` (https://vercel.com/michaelvaldes07-8585/kit-forecast), assigned domain `https://kit-forecast.vercel.app`. Native Vercel Git integration remains disabled (`git.deploymentEnabled: false` in `vercel.json`), and `.github/workflows/deploy-vercel-prod.yml` automatically deploys to **Vercel Production** only on pushes to `main` or via `workflow_dispatch` (requires GitHub Actions secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID`). When a same-repo PR is opened, reopened, or updated (M7-18), a separate job runs the verification checks, `vercel pull --environment=preview`, and `vercel build` without `--prod`; it does not deploy anything or create a preview deployment.
2. **Enable Deployment Protection BEFORE the first deploy (Done):** Vercel Authentication is enabled for **All Deployments** (protecting Production and Previews). As checked on Jan 1, 2027, Vercel Authentication is set to **Standard Protection** (`all_except_custom_domains`), which protects preview and unique deployment URLs but leaves the production domain public. A signed-out `GET /` to `https://kit-forecast.vercel.app` returned HTTP 200, while the unique deployment URL redirected to Vercel sign-in (M7-19).
3. **Provision Neon & set Production environment variables (Done — server-side only, never use a `VITE_` prefix for secrets):**
   - Separate Neon Free project `kit-forecast` created Dec 27, 2026 at 5:59 PM PT in Mike's existing Neon organization `org-empty-scene-82014673` (keeping all projects under the same Neon account rather than a Vercel-managed store): Neon project ID `spring-math-43929687`, region `aws-us-west-2`, Postgres 18, default branch `main`, database `neondb`, **not connected to Vercel**. Migration `db/migrations/202612270001_extract_usage_limits.sql` (commit `d270f1520eb6fff8671f1bb0b573a6679cd75b04`) was **applied once in a single transaction on Dec 27, 2026 at 6:02 PM PT** (three tables, two functions, and restricted `kit_forecast_extract` role verified; the file's `STATUS: UNAPPLIED` header comment is now outdated—do not edit or rerun the applied migration). On Dec 27, 2026 at 6:05 PM PT, a random password was set for `kit_forecast_extract`. (The earlier Vercel-managed `kit-forecast` database, `store_wdMR8sQBLiI7ifaH` / Neon `long-base-21765437`, is unused and has not been deleted.)
   - `ALLOWED_ORIGINS` — **Set** to `https://kit-forecast.vercel.app` for **Production only** (no trailing slash, no wildcards).
   - `KIT_FORECAST_DB_URL` and `USAGE_IP_HASH_SALT` — **Set** as Sensitive Production-only variables (see **Persistent usage limits, output cap, and paid-tier pause** below for the migration and SQL-created least-privilege `kit_forecast_extract` role steps).
   - `GEMINI_API_KEY` — **Set** (from a Google AI Studio / GCP project **without billing enabled**, Sensitive, Production only).
   - `VERCEL_AUTH_PROTECTION_ENABLED` — **Set** to `true` for Production only after confirming Step 2.
   - `GEMINI_MODEL` — optional, defaults to `gemini-3.5-flash-lite`.
   - Leave `ALLOW_PREVIEW_EXTRACT` unset/`false` and leave `EXTRACT_AUTH_TOKEN` unset unless non-browser CLI access is needed.
4. **Deploy explicitly (Live — Dec 28, 2026 at 5:18 PM PT):** Production deployment `dpl_DFHkXFZsNqEYRp5ERHPCMpNFWXNi` (`https://kit-forecast-7on6653qp-michaelvaldes07-8585.vercel.app`) from commit `950d98f0048764bb058c9e9da7423b34d6c9f515` (`main` through PR #20) is live at `https://kit-forecast.vercel.app` (rollback target: `dpl_6WiN1DnRFkq2pPfjx3AJgnVZM1sn` from `2227d4101b8c2ab0c30c396183c32908dcb29bde`, PR #17). Signed-out `GET /`, `GET /api/extract-study`, and `POST /api/extract-study` on both the production domain and the unique deployment URL redirected to Vercel sign-in. Authenticated `GET /` returned HTTP 200; authenticated `GET /api/extract-study` returned HTTP 405 `Method not allowed. Use POST.` On Dec 27, 2026 at 7:00 PM PT, authenticated `M6-15` posted a 4,049,999-byte synthetic AURORA-301 PDF to `/api/extract-study` and received HTTP 200 in 8 s with a `parseStudy`-valid study; Neon usage counters recorded the call. The three TypeScript errors from the earlier deployment's build log (`M6-16`) remain fixed in this production build (`tsc -b` succeeded). This production build includes M7-5 through M7-9 (PRs #16–#20). PR #21–#23 are on `main` and are not in this production build. If Vercel Authentication is ever turned off later, remove `VERCEL_AUTH_PROTECTION_ENABLED` and redeploy first. The project remains not connected to GitHub (`git.deploymentEnabled: false`). The deployment and access details above describe Dec 27–28, 2026. Latest production deployment checked on Jan 1, 2027: `dpl_2Bmh3RNMzJgwUHyCJ8AGgH9TDzwr` (`https://kit-forecast-fheej4l6k-michaelvaldes07-8585.vercel.app`), from `e2d57af5d1c72831e368cf42c008ff57119132f6` (`main` through PR #32), created Jan 1, 2027 at 6:43 PM PT by a manual workflow run; the push to `main` had created the preceding deployment `dpl_GgccfNhGqAa8LGW3S1H2G5d3HqYb` from the same commit. At the time of this check, the Vercel project was linked to the GitHub repository, with Vercel's automatic Git deployments disabled (`gitProviderOptions.createDeployments: disabled` and `git.deploymentEnabled: false`).

### Persistent usage limits, output cap, and paid-tier pause

- **Persistent store (Neon Postgres — separate Neon Free project):** Uses `@neondatabase/serverless` over HTTPS (12-second timeout so Neon Free computes can wake from scale-to-zero sleep). Schema and atomic RPCs live in `db/migrations/202612270001_extract_usage_limits.sql` (**applied once** on Dec 27, 2026 at 6:02 PM PT to `spring-math-43929687`; do not edit or rerun). Both `extract_usage_reserve()` and `extract_usage_set_billing_paused()` acquire the same transaction-scoped `pg_advisory_xact_lock`, check the billing pause and both caps before updating either counter, and delete daily counter rows older than 48 hours on the next extraction request (old rows remain while the app is idle). Intended for a **separate** Neon Free project in Mike's existing Neon organization (`org-empty-scene-82014673`, keeping all projects under the same account instead of a Vercel-managed store; never Family To-Do's or Job Buddy's database).
- **Least-privilege Neon role (important Neon gotcha):** Roles created via the Neon Console or `neonctl roles create` are silently added to `neon_superuser` (read/write all data, `CREATEROLE`, `BYPASSRLS`), and the owner cannot revoke it. Create the `kit_forecast_extract` role via SQL as the database owner (running `db/migrations/202612270001_extract_usage_limits.sql`), then set its password out of band with `ALTER ROLE kit_forecast_extract WITH PASSWORD '...';` (never put a password in a migration). Note that Neon's pooler can cache a deleted role's OID for a while. `kit_forecast_extract` has zero table privileges and only `EXECUTE` on the two `SECURITY DEFINER` RPCs.
- **Daily caps (`America/Los_Angeles`):** **100** global Gemini calls/day and **15** calls/day per hashed IP (3 full 15-minute burst windows of 5 requests — enough for an active lab-manual iteration session while keeping any single IP to at most 15% of the daily global budget).
- **Required Neon env vars (Production, server-side only):**
  - `KIT_FORECAST_DB_URL` — Neon Postgres connection string for the separate Kit Forecast Neon Free project using the SQL-created `kit_forecast_extract` role (Sensitive)
  - `USAGE_IP_HASH_SALT` — **strongly recommended** random secret salt (Sensitive) mixed into daily SHA-256 IP hashes; without a secret salt, IPv4 addresses can be recovered from hashes by enumerating the 32-bit IPv4 space
- **Output token limit & truncation handling:** Every Gemini call sets `maxOutputTokens: 8192` (overridable via `GEMINI_MAX_OUTPUT_TOKENS`, clamped to `1024..16384`). If Gemini returns `finishReason: "MAX_TOKENS"`, the endpoint returns `422` with a clear message pointing users to a shorter PDF excerpt, the fictional demo, or study JSON upload.
- **Paid-tier pause, Gemini key hygiene, & kill switch:**
  - **Use a free-tier Gemini key with billing disabled:** Always provision `GEMINI_API_KEY` from a Google AI Studio / GCP project **without billing enabled**, because the server-side pause only reacts after Gemini returns a billing/paid-tier error.
  - **Automatic persistent pause:** Any billing or paid-tier signal from Gemini (HTTP `402`, `PAYMENT_REQUIRED`, or explicit billing/paid-tier errors — distinct from free-tier `429` / `RESOURCE_EXHAUSTED` quota errors) pauses extraction persistently in Neon Postgres (`public.extract_billing_pause`, retried with backoff and logged on failure, and retried on subsequent requests if Neon was unreachable), with **no retries and no fallback to paid models**.
  - **How to pause & resume extraction:**
    - **Immediate pause across all live instances (no redeploy):** as the database owner in Neon SQL Editor, run `INSERT INTO public.extract_billing_pause (id, reason) VALUES (1, 'manual') ON CONFLICT (id) DO UPDATE SET reason = excluded.reason, paused_at = pg_catalog.now();`.
    - **Env-var kill switch:** set `EXTRACTION_DISABLED=true` (or `1`) in Vercel Project Settings and **redeploy** (on Vercel, environment variable changes apply only to new deployments).
    - **Resume:** as the database owner in Neon SQL Editor, run `DELETE FROM public.extract_billing_pause WHERE id = 1;` (existing warm instances pick up the change automatically on the next request; if an instance had an unsynced local backstop from a DB outage, redeploying also clears it). If `EXTRACTION_DISABLED` was enabled, unset it and **redeploy**.

## Local development

```bash
unset DATABASE_URL
npm ci
npm run dev
```

### Verification commands

```bash
unset DATABASE_URL
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:api
npm audit --omit=dev
```
