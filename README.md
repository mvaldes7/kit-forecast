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

## Two-stage AI lab manual import (`worker/`)

Kit Forecast uses a two-stage workflow:

1. **Stage 1 — Setup & intake:** Upload a lab manual PDF (validated for `%PDF-` magic bytes and 4 MB max) and configure enrollment specs, or open the fictional `AURORA-301` study, upload a study JSON, or try the mocked fictional `HELIOS-204` lab manual demo.
2. **Review & correct gate:** Extracted visits, tube codes, aliquots, storage conditions, stability windows, and routes are validated through the shared `parseStudy()` boundary and presented with source page citations and flagged missing/uncertain fields. Users review and edit before approving the study for simulation.
3. **Stage 2 — Interactive simulator:** Runs the seeded Monte Carlo simulation entirely in the browser with Stage 1 enrollment specs carried over and still editable live.

### Cloudflare Worker endpoint (`worker/src/index.ts`)

- **Stateless & zero-storage:** Never stores or logs uploaded PDF bytes, filenames, or extracted content.
- **Security controls:** Strict CORS origin allowlist (`ALLOWED_ORIGINS`), security headers (`nosniff`, `DENY`, `no-store`, `CSP: default-src 'none'`), 4 MB size cap, `%PDF-` magic-byte verification, untrusted-document prompt hardening, shared `parseStudy()` output validation, and per-IP sliding-window rate limiting (`429` + `Retry-After`).
- **Setup required before deploying (not yet deployed):**
  1. Deploy `worker/` with Wrangler on Cloudflare Workers free tier (only after explicit approval).
  2. Set `GEMINI_API_KEY` via `wrangler secret put GEMINI_API_KEY` (never commit secrets).
  3. Set `ALLOWED_ORIGINS` in `worker/wrangler.jsonc` to the hosted frontend origin(s).
  4. Set `VITE_EXTRACT_API_URL` when building the frontend to point to the deployed Worker `/api/extract-study` URL.

## Local development

```bash
npm install
npm run dev
```

## Checks

```bash
unset DATABASE_URL
npm run lint
npm run typecheck
npm test
npm run build
```

## Repository docs

- `docs/scope.md` — product scope, goals, non-goals, and open questions
- `ROADMAP.md` — milestone tracker aligned with Plane IDs
- `AGENTS.md` — architecture and contributor rules


### AI Extraction Privacy & Pre-Deployment Security

- **Privacy:** Kit Forecast does not store uploaded files or extracted content. Uploaded PDFs (max **4 MB**) are sent to Google Gemini (`gemini-3.5-flash-lite`) for extraction. On Gemini's free tier, Google may use submitted content to improve its products and human reviewers may read it ([Gemini API Terms](https://ai.google.dev/gemini-api/terms)). Upload only synthetic or non-confidential documents. Cloudflare Workers Traces capture HTTP request/response metadata only (never request/response bodies).
- **Fail-closed cryptographic authentication (no bypass flag):** `POST /api/extract-study` rejects missing/disallowed `Origin` headers (`403`) and always requires authentication (`503` if unconfigured, `401` if missing/invalid). When `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are set, the Worker cryptographically verifies the Cloudflare Access JWT (`Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie) against `https://<team-domain>/cdn-cgi/access/certs` using Web Crypto (`RS256` signature, `iss`, `aud`, `exp`, and `nbf`). `workers_dev` and `preview_urls` are disabled in `worker/wrangler.jsonc`.
- **Same-origin browser auth flow (no frontend secrets):** Deploy the frontend and mount the Worker at `/api/*` on the same custom domain behind one Cloudflare Access application. The frontend calls `POST /api/extract-study` with `credentials: "same-origin"` and `redirect: "manual"` so the browser sends `CF_Authorization` automatically without embedding any secret in the frontend bundle.
- **Before deploying live:** Create the Cloudflare Access application covering your custom domain (including `/api/*`), set `ALLOWED_ORIGINS`, `CF_ACCESS_TEAM_DOMAIN`, and `CF_ACCESS_AUD` in `wrangler.jsonc`/Cloudflare, set `GEMINI_API_KEY` via `wrangler secret put`, bind a Cloudflare `RATE_LIMITER` namespace, verify Gemini AI Studio quotas, and add Turnstile + a global daily cap if ever opened publicly.
