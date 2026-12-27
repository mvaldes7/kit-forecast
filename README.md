# Kit Forecast

Clinical trial sample collection, routing, and Monte Carlo logistics simulator for central labs, study teams, and clinical trial sites.

> **Synthetic data and planning estimates only.** Kit Forecast ships with a fictional oncology biomarker study (`AURORA-301`) and example loss probabilities. It is not a validated system and is not intended for regulated use.

## Features

- **Structured study plan (`schemaVersion: 1` JSON):** visits with UTC day offsets (including negative screening days), tube codes, tubes per visit, storage conditions, stability windows, and routing to all planned destinations.
- **Original tubes vs. aliquots:** primary collected tubes and split aliquots are tracked separately so collections are never overcounted. Pre-split losses cascade to all child aliquots; post-split losses affect only that aliquot.
- **Enrollment & weekly forecast:** editable subject count, site count, start date, enrollment duration, screening failure rate, and dropout rate projected by week, site, tube code, and destination.
- **Seeded Monte Carlo simulation:** deterministic draws derived from seed, iteration, entity ID, and event, with editable example probabilities for missed collection, improper storage, shipment-level transit loss, destruction, and stability expiry. Reports median (P50) and 10th–90th percentile ranges across simulated runs.
- **Interactive visualization:** switchable weekly timeline (by tube code or by destination, plus table view), left-to-right sample flow diagram, play/pause/scrub timeline controls, and a sample & shipment inspector showing full parent-to-aliquot lineage.
- **In-app study editor & upload:** upload or edit JSON directly with field-path validation; invalid edits keep the last valid study running. Designed around a single `parseStudy(unknown)` boundary ready for future AI lab-manual import.

## Modeling assumptions

- **Enrollment pacing:** Target enrolled subjects are distributed evenly across active sites and across the enrollment duration (in weeks) starting on the selected UTC start date.
- **Screening failures:** Additional screened subjects (`round(enrolled * rate / (1 - rate))`) attend only screening visits (`dayOffset < 0`) and do not proceed to post-screening visits.
- **Dropouts:** Post-screening visit retention declines linearly across the study follow-up window up to the configured dropout rate; once a subject drops out, all subsequent visits are skipped.
- **Shipment batching:** Samples are grouped into weekly shipments by `(site, destination, week)` (inbound to Central Lab for split tubes; outbound from Central Lab to downstream labs for post-split aliquots; direct site-to-destination for whole tubes). Transit loss is drawn once per shipment so every item in a lost shipment fails together.
- **Stability windows (v1):** Stability hours from the study plan are displayed as sample metadata; stability-window expiry uses the editable flat probability pre-split and post-split (making the engine model dwell time against stability hours is tracked as `M3-4`).
- **Loss recording & conservation:** Each tube or aliquot is recorded once at the first stage where it fails and stops there. Every planned item ends either usable or lost in exactly one stage.
- **Percentiles:** P10, P50 (median), and P90 are computed independently from each metric's distribution across simulated runs (subgroup percentiles are never summed).

## Two-stage AI lab manual import & Vercel Hobby hosting (`api/extract-study.ts`)

Kit Forecast serves both the Vite frontend and a Node.js Vercel Function (`/api/extract-study`) from a single Vercel project, reusing the shared `parseStudy()` and `normalizeExtractionPayload()` boundaries.

1. **Stage 1 — Setup & intake:** Upload a lab manual PDF (validated for `%PDF-` magic bytes and **4 MB max**, comfortably under Vercel Hobby's 4.5 MB request body limit) and configure enrollment specs, or open the fictional `AURORA-301` study, upload a study JSON, or try the mocked fictional `HELIOS-204` lab manual demo.
2. **Review & Correct gate:** Extracted visits, tube codes, storage rules, stability windows, and aliquot routes open with source PDF page citations, flagged missing/uncertain fields, per-field semantic edit indicators, and live `parseStudy()` schema validation. Simulation runs only after user approval.
3. **Stage 2 — Interactive simulator:** Full timeline, sample flow diagram, inspector, and live enrollment/loss controls (with edited-field indicator carried from review).

### Privacy & data handling

- **Zero storage or logging:** Kit Forecast does not store or log uploaded PDF bytes, filenames, or extracted study content.
- **Google Gemini free tier:** Uploaded PDFs are sent to Google Gemini (`gemini-3.5-flash-lite`) using the server-side `GEMINI_API_KEY` (never prefixed with `VITE_`). On Gemini's free tier, Google may use submitted content to improve its products and human reviewers may read it ([Gemini API Terms](https://ai.google.dev/gemini-api/terms)). Upload only synthetic or non-confidential documents.

### Fail-closed security & honest limitations

- **Vercel Authentication ("All Deployments"):** Available on Vercel Hobby. **Honest limitation:** a Vercel Function cannot programmatically inspect the Vercel Dashboard's Deployment Protection settings at runtime, because Vercel Authentication runs at the edge before invoking the function. To prevent accidental unconfigured public exposure, `api/extract-study.ts` fails closed (`503`) unless `VERCEL_AUTH_PROTECTION_ENABLED=true` (or `EXTRACT_AUTH_TOKEN` for local/CLI testing) is explicitly configured alongside an exact `ALLOWED_ORIGINS` allowlist (no `*` or `*.vercel.app` wildcards).
- **Preview deployments disabled by default:** `vercel.json` sets `"git": { "deploymentEnabled": false }` so no automatic Git deployments or PR previews run without explicit approval. Even if a preview deployment is created manually, `/api/extract-study` rejects `VERCEL_ENV=preview` with `403` unless `ALLOW_PREVIEW_EXTRACT=true` and the exact preview origin is listed in `ALLOWED_ORIGINS`.
- **Rate limiting:** Uses Vercel's trusted client IP header (`x-vercel-forwarded-for`, falling back to `x-real-ip`; never raw `x-forwarded-for`) with an in-memory sliding window (5 requests / 15 minutes). **Serverless limitation:** Vercel Functions scale to zero when idle and can run across multiple warm Fluid Compute instances, so in-memory rate limiting is best-effort per warm instance rather than a globally consistent quota. For private single-owner use behind Vercel Authentication this guards against accidental bursts; if ever opened publicly, add Vercel Firewall rate-limiting rules or an external Redis store.

### Private Vercel Hobby setup order & current status (Dec 27, 2026)

1. **Create the empty Vercel project (Done):** Project `kit-forecast` (`prj_a4c77kuOecsVQ992bsXyei73M7Ol`) in team `michaelvaldes07-8585` (https://vercel.com/michaelvaldes07-8585/kit-forecast), assigned domain `https://kit-forecast.vercel.app`. The project is **not connected to GitHub** and uses **manual deployments only** (in addition, `vercel.json` sets `git.deploymentEnabled: false`).
2. **Enable Deployment Protection BEFORE the first deploy (Done):** Vercel Authentication is enabled for **All Deployments** (protecting Production and Previews).
3. **Set Production environment variables (In progress — server-side only, never use a `VITE_` prefix for secrets):**
   - `ALLOWED_ORIGINS` — **Set** to `https://kit-forecast.vercel.app` for **Production only** (no trailing slash, no wildcards).
   - `GEMINI_API_KEY` — **Not yet set** (Google AI Studio Gemini API key, Sensitive, Production only).
   - `VERCEL_AUTH_PROTECTION_ENABLED` — **Not yet set** (set to `true` for Production only after confirming Step 2).
   - `GEMINI_MODEL` — optional, defaults to `gemini-3.5-flash-lite`.
   - Leave `ALLOW_PREVIEW_EXTRACT` unset/`false` and leave `EXTRACT_AUTH_TOKEN` unset unless non-browser CLI access is needed.
4. **Deploy explicitly (Pending Mike's approval — nothing is deployed yet):** Deploy manually (e.g., `vercel deploy --prod`), verify signed-out visitors are blocked on **every deployment URL** (production domain, custom domains, and unique deployment URLs), test an authenticated synthetic PDF near 4 MB, and confirm Gemini AI Studio free-tier quotas. If Vercel Authentication is ever turned off later, remove `VERCEL_AUTH_PROTECTION_ENABLED` and redeploy first.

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
