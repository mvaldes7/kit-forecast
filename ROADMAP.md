# Roadmap

Every feature, bug fix and audit finding goes here with its status, in the same PR or before work starts, and is marked done when it ships. Source plan: `docs/scope.md`.

Product name: **Kit Forecast** (repository: `mvaldes7/kit-forecast`; the earlier `sample-simulator` name is historical).

## Status legend

Statuses: **Planned**, **In progress**, **In review**, **Done**, **Blocked**, **Dropped**.

"Done" means shipped: merged, and deployed where a deploy applies. A feature PR marks its completed items Done directly in this file, so Plane syncs them to Done on merge. Production deploy-log entries are folded into the next regular PR rather than a standalone deploy-log PR.

Items marked **Proposed** are ideas that Mike has not decided on yet.

## Current state (Dec 28, 2026)

- **Repo:** public, unlicensed `mvaldes7/kit-forecast`, following Mike's Dec 31, 2026 approvals, as reported by Product Lead.
- **Current visibility and AI import:** The GitHub repository `mvaldes7/kit-forecast` is **public** and remains unlicensed. The production domain `https://kit-forecast.vercel.app` is **public** under **Vercel Standard Protection** (`all_except_custom_domains`). Preview URLs and unique deployment URLs are still protected by Vercel Authentication. As reported by Product Lead, Mike approved two cards on Dec 31, 2026, titled "Make the mvaldes7/kit-forecast repo public" and "Approve changing kit-forecast Vercel Deployment Protection from All Deployments to Standard Protection (production public, previews protected)". Despite its misleading name, `VERCEL_AUTH_PROTECTION_ENABLED=true` is set on purpose to keep AI import enabled for public visitors; Product Lead reported that Mike turned AI import back on for public visitors on Jan 1, 2027. In `server/extractHandler.ts`, `checkProtection` lets requests through without an extraction token when this flag is exactly `true`; the flag does not inspect or enforce Vercel's deployment protection. If the flag is not `true`, a valid `EXTRACT_AUTH_TOKEN` can still authorize a request when that token is configured; if neither is configured, the endpoint returns `503`, and if only the token is configured, a missing or invalid token returns `401`. Other checks still apply: POST requests must have an exact `Origin` from `ALLOWED_ORIGINS`; `EXTRACTION_DISABLED=true` (or `1`) disables extraction; and preview deployments reject extraction unless `ALLOW_PREVIEW_EXTRACT=true`. Browser and token-authenticated requests are both subject to persistent Neon usage limits of **15 AI import calls per IP per day** (`PER_IP_DAILY_GEMINI_CAP`) and **100 calls per day globally** (`GLOBAL_DAILY_GEMINI_CAP`), defined in `server/usageStore.ts` and counted by `America/Los_Angeles` day. Requests over either daily limit return `429`. There is also a limit of 5 requests per IP per 15 minutes within each function instance. If the usage database is unconfigured or unavailable, or billing is paused, extraction fails closed with `503`.
- **Merged builds on `main`:**
  - PR #1 (Kit Forecast v1 simulator): `d62d6d0bd8843e0d6efd1f6b67c4f071103d8caf`
  - PR #2 (two-stage AI lab manual PDF import & Review gate): `03f45881617287f6b9c3f78f1d0542f28f7ed7c3`
  - PR #3 (private Vercel Hobby hosting — Node.js Vercel Function at `/api/extract-study`, replacing the Cloudflare Worker prototype): `b85674fc0c18b97c5899ccec1b64d88cb702503e`
  - PR #5 (persistent daily Gemini usage limits, output token cap, and paid-tier pause): `8d51379e3774c508ae99e42d9b14763dc6a7941e`
  - PR #6 (switch persistent Gemini usage limits & paid-tier pause to Neon Postgres over HTTPS): `d270f1520eb6fff8671f1bb0b573a6679cd75b04`
  - PR #7 (record live Vercel production deployment and follow-ups): `264530657850c9253077dc0d49946db5ebef30dd`
  - PR #8 (keep Vercel function typecheck strict for ok unions, M6-16): `9d7b7a98dc2449eeccf5622449d9dbef5057b828`
  - PR #9 (record authenticated near-4 MB production extraction test, M6-15): `e8ea61734b1309e2463dd43ec17e5ac9fc63cd00`
  - PR #10 (Word `.docx` and plain-text lab manuals, M6-8): `8f23b5e9c82e72d6a5215d79acd7afb56f04fa6b`
  - PR #11 (stability expiry from dwell vs study hours, M3-4): `fd317695a85834f4d48cd3cf178849055e379fc3`
  - PR #12 (mobile timeline week slots 44 px, M6-7): `489f5e525e03f4b8f12668ba6eeca20bc428b343`
  - PR #13 (disclose Neon usage counters in the setup privacy notice, M6-13): `00849f49b7e57bc4497ac185742301166646130b`
  - PR #14 (record production deploy of main through PR #13): `5e48d7a0f885667d9856b20836c750879683a875`
  - PR #15 (propose M7-5 expand view and M7-6 tube-code loss rates): `6d420498e30fd84e152c64b0761476ddbccd12e5`
  - PR #16 (expand time-lapse view, M7-5): `b4b78b87fd757abb349703c32badd1d9acfeef60`
  - PR #17 (tube-code-specific loss rates, M7-6): `2227d4101b8c2ab0c30c396183c32908dcb29bde`
  - PR #18 (extraction flags and visit edits, M7-7): `407c898a8bf41a099e2fac157638fba08af782e2`
  - PR #19 (remove-and-add flag identity, M7-8): `766c5a5d0619853bc02a3fb3922d601066dee6ce`
  - PR #20 (dark clinical header, M7-9): `950d98f0048764bb058c9e9da7423b34d6c9f515`
  - PR #21 (plan multi-arm and cohort-aware forecasting): `ce76396a3f6e0014dc8fd748f97256f14e2e4b4d`
  - PR #22 (StudyPlan v2 population schema, M8-1): `35bcf084757d66a24554cbb7251193a4570bdcda`
  - PR #23 (parse authored StudyPlan v2 JSON, M8-2): `533a8df9abfede7913b29a6828cc6e9958f4ce9b`
- **Hosting & deployment:** Mike initially chose private **Vercel Hobby** hosting (recommended by Architect because Cloudflare Workers Free has a 10 ms CPU limit). Vercel project `kit-forecast` (`prj_a4c77kuOecsVQ992bsXyei73M7Ol`) exists in team `michaelvaldes07-8585` (https://vercel.com/michaelvaldes07-8585/kit-forecast) with assigned domain `https://kit-forecast.vercel.app`, **Vercel Authentication now set to Standard Protection (production domain public; preview and unique deployment URLs protected)**, native Vercel Git integration disabled (`git.deploymentEnabled: false` in `vercel.json`), and `.github/workflows/deploy-vercel-prod.yml` configured to deploy to Vercel Production only on pushes to `main` or via `workflow_dispatch`. When a same-repo PR is opened, reopened, or updated (M7-18), a separate job runs the verification checks, `vercel pull --environment=preview`, and `vercel build` without `--prod`; it does not deploy anything or create a preview deployment. Production deployment `dpl_DFHkXFZsNqEYRp5ERHPCMpNFWXNi` (`https://kit-forecast-7on6653qp-michaelvaldes07-8585.vercel.app`) from commit `950d98f0048764bb058c9e9da7423b34d6c9f515` (`main` through PR #20) became ready on Dec 28, 2026 at 5:18 PM PT and is live at `https://kit-forecast.vercel.app` (rollback target: `dpl_6WiN1DnRFkq2pPfjx3AJgnVZM1sn` from `2227d4101b8c2ab0c30c396183c32908dcb29bde`, PR #17). PR #21–#23 are on `main` and are not in this production build. All required Production-only environment variables are set (`ALLOWED_ORIGINS`, `KIT_FORECAST_DB_URL`, `USAGE_IP_HASH_SALT`, `GEMINI_API_KEY`, `VERCEL_AUTH_PROTECTION_ENABLED`). Signed-out `GET /`, `GET /api/extract-study`, and `POST /api/extract-study` on both the production domain and the unique deployment URL redirected to Vercel sign-in. Authenticated `GET /` returned HTTP 200 with the M6-13 privacy notice in the JS bundle; authenticated `GET /api/extract-study` returned HTTP 405 `Method not allowed. Use POST.` On Dec 27, 2026 at 7:00 PM PT, authenticated `M6-15` posted a 4,049,999-byte synthetic AURORA-301 PDF to `https://kit-forecast.vercel.app/api/extract-study` and received HTTP 200 in 8 s with a `parseStudy`-valid study; Neon `extract_usage_global` and `extract_usage_ip` both recorded 1 call for `America/Los_Angeles` day 2026-12-27, and `extract_billing_pause` stayed empty. The three Vercel build-log TypeScript errors (`M6-16`) are fixed in this production build (`tsc -b` succeeded). The deployment and access details above describe Dec 27–28, 2026. Latest production deployment checked on Jan 1, 2027: `dpl_2Bmh3RNMzJgwUHyCJ8AGgH9TDzwr` (`https://kit-forecast-fheej4l6k-michaelvaldes07-8585.vercel.app`), from `e2d57af5d1c72831e368cf42c008ff57119132f6` (`main` through PR #32), created Jan 1, 2027 at 6:43 PM PT by a manual workflow run; the push to `main` had created the preceding deployment `dpl_GgccfNhGqAa8LGW3S1H2G5d3HqYb` from the same commit. At the time of this check, the Vercel project was linked to the GitHub repository, with Vercel's automatic Git deployments disabled (`gitProviderOptions.createDeployments: disabled` and `git.deploymentEnabled: false`). Production deployments since then, each created by the push to `main` after a merge and checked read-only on Jan 1, 2027: `dpl_6aYRKZg22DUx2dzENZCsw2hoCBmc` (`https://kit-forecast-9oafs4ic3-michaelvaldes07-8585.vercel.app`) from `77934f777cadc2ee26e88c60a5caa35ba3986a41` (PR #33), ready at 6:54 PM PT; `dpl_4wmNFRGFVmvWZ8GfA4nnNp5cnHyt` (`https://kit-forecast-k179w4p0g-michaelvaldes07-8585.vercel.app`) from `d0cc79f51be4f04ebda90fb93b8aac23f836e546` (PR #34), ready at 7:04 PM PT; `dpl_D5dKhsNPGEpqwquXJygic98atQ3m` (`https://kit-forecast-gps3154zr-michaelvaldes07-8585.vercel.app`) from `5da48480f67bca385fc780fb3139dc0fae3d5b7b` (PR #35), ready at 7:13 PM PT; `dpl_FVa1VLGkUYNpXWEANgdU81hgRNxx` (`https://kit-forecast-akxgou20o-michaelvaldes07-8585.vercel.app`) from `f1ce55dc1b158b63706ef06d3f1b34616b3860f0` (PR #36), ready at 8:28 PM PT; and `dpl_5PqbqBgMZfSwhmrEnTkwwdFLpAS7` (`https://kit-forecast-k4vvzh9ui-michaelvaldes07-8585.vercel.app`) from `a23bec5c17f5ce69078d5da69bd029a1d859739d` (`main` through PR #37), ready at 8:39 PM PT, which was the live production deployment when this entry was written.
- **Database:** Separate Neon Free project `kit-forecast` created Dec 27, 2026 at 5:59 PM PT in Mike's existing Neon organization `org-empty-scene-82014673` (so all projects live under the same account instead of a Vercel-managed database): Neon project ID `spring-math-43929687`, region `aws-us-west-2`, Postgres 18, default branch `main`, database `neondb`, not connected to Vercel. Migration `db/migrations/202612270001_extract_usage_limits.sql` (commit `d270f1520eb6fff8671f1bb0b573a6679cd75b04`) was **applied once, in a single transaction, on Dec 27, 2026 at 6:02 PM PT** (three tables, two functions, and restricted `kit_forecast_extract` role verified; the migration file's `STATUS: UNAPPLIED` comment is now outdated—do not edit or rerun it). On Dec 27, 2026 at 6:05 PM PT, a random password was set for `kit_forecast_extract` (read-only login succeeded) and `KIT_FORECAST_DB_URL` was added to Vercel `kit-forecast` (Sensitive, Production only, direct/unpooled connection with `sslmode=require`). On Dec 27, 2026 at 6:06 PM PT, `USAGE_IP_HASH_SALT` was set as a Sensitive Production-only variable in Vercel `kit-forecast`, and on Dec 27, 2026 at 6:08 PM PT production deployment `dpl_6ww2QUf4VuYuMctnYbBuEMEbKw7f` went live. The earlier Vercel-managed `kit-forecast` database (`store_wdMR8sQBLiI7ifaH`, Neon project `long-base-21765437`) is unused and has not been deleted.
- **Plane:** project "Sample Simulator" in workspace `miggys-projects`.

## M0 Setup

| ID | Task | Output | Status |
|---|---|---|---|
| M0-1 | Mike approves creating private repo `mvaldes7/sample-simulator` and having Builder start the first version with a fictional study | Approval | Done (approved Dec 27, 2026: "Approve creating a private GitHub repo mvaldes7/sample-simulator and having Builder start the first version with a fictional study") |
| M0-2 | Originally create private repo `mvaldes7/sample-simulator`; README on `main`. The repo is now public under Mike's Dec 31, 2026 approvals, as reported by Product Lead | Repo | Done |
| M0-3 | Add `docs/scope.md` and `ROADMAP.md` | Docs | Done |
| M0-4 | Scaffold Vite, React and TypeScript app with plain CSS; static client-side, no backend; lint, typecheck, tests and build checks | App scaffold | Done |

## M1 First version: study plan

| ID | Task | Output | Status |
|---|---|---|---|
| M1-1 | Fictional study in structured JSON: visits, day offsets, tube codes, tubes per visit, storage conditions, stability windows, and routes to all planned destinations | Study file | Done |
| M1-2 | Upload or edit the study file in the app, with validation and clear error messages | Feature | Done |
| M1-3 | Track original tubes separately from aliquots; a loss before splitting affects all downstream aliquots, and a later loss affects only that aliquot | Model | Done |

## M2 First version: enrollment and forecast

| ID | Task | Output | Status |
|---|---|---|---|
| M2-1 | Enrollment inputs: number of subjects, sites, start date, duration, and optional screening failures and dropouts | Feature | Done |
| M2-2 | Forecast projected collections by week, site, tube code and destination | Feature | Done |

## M3 First version: loss simulation

| ID | Task | Output | Status |
|---|---|---|---|
| M3-1 | Seeded Monte Carlo simulation of the sample journey from collection through processing, storage, shipping and receipt | Simulation engine | Done |
| M3-2 | Editable probabilities for missed collection, improper storage, loss in transit, destruction and stability expiry, labeled as assumptions | Feature | Done |
| M3-3 | Show the median and the 10th to 90th percentile range for simulation outputs | Feature | Done |
| M3-4 | Model stability-window expiry using study stability hours and transit/processing dwell times instead of a flat probability. Typical site-hold, inbound-transit, central-processing, and outbound-transit hours are editable assumptions; each run samples 0.5× to 1.5× those hours and expires a tube or aliquot when realized dwell exceeds its study window. The leftover `stabilityExpiry` JSON field is still accepted and ignored. Live in production `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` | Simulation enhancement | Done |

## M4 First version: visualization

| ID | Task | Output | Status |
|---|---|---|---|
| M4-1 | Weekly timeline switchable between tube codes and destinations | Feature | Done |
| M4-2 | Visual flow of samples from collection through shipment to all planned destinations | Feature | Done |
| M4-3 | Play, pause and scrub through time; inspect a sample or shipment to see what happened to it | Feature | Done |

## M5 First version: review and release

| ID | Task | Output | Status |
|---|---|---|---|
| M5-1 | Review of the first-version PR (Architect review and QA testing, on Mike's go-ahead) and Mike's merge decision | Review | Done (PR #1 merged to `main` as `d62d6d0`, Dec 27, 2026) |
| M5-2 | Decide hosting and deploy the first version, only with Mike's explicit approval (see OQ-2). Private Vercel Hobby production is live as `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` from `00849f4` (Dec 28, 2026 at 10:40 AM PT), covering the first version plus PRs #8–#13 | Deployment | Done |
| M5-3 | Address all 9 PR #1 QA findings (whole-study labels, stability hint wording, planned timeline wording, numeric input buffering, modal focus trap/restore, 44px mobile targets, direct whole-tube flow lane + scroll hints, destination shipment filter including inbound batches, and edge cases) | QA fixes | Done |

## M6 Later: AI import of study documents

| ID | Task | Output | Status |
|---|---|---|---|
| M6-1 | Import a lab manual, protocol or other study document and extract the sample routing plan into the study file format | Feature | Done |
| M6-2 | User review and correction of extracted data before running the simulation, with extracted values citing their source pages | Feature | Done |
| M6-3 | Two-stage AI import workflow: first screen accepts lab manual upload and enrollment specs with a submit button opening the second-screen simulator, where enrollment controls remain adjustable | Feature | Done |
| M6-4 | Historical (Cloudflare Worker prototype later replaced by Vercel Node.js Function in M6-10) — Architect REV-071 hardening: full StudyPlan prompt schema, native base64 + 4 MB cap verified in workerd, streamed body-size enforcement, gemini-3.5-flash-lite default, fail-closed CORS, cryptographic Cloudflare Access RS256 JWKS JWT verification (no AUTH_MODE=none bypass), same-origin browser credentials flow, workers_dev/preview_urls disabled, CF-Connecting-IP + Rate Limiter binding, Gemini free-tier privacy notice, 30 s client timeout & cancel, distinct 429 quota handling | Security / Hardening | Done |
| M6-5 | QA PR #2 fixes: 360px Review overflow fix, AbortController race-condition fix, strict citation page validation & out-of-range/missing flags, Stage 1 JSON enrollment fidelity, unsaved-edit discard guard, friendly errors, keyboard focus & sr-only Tab fix, startDate validation, Edited-by-user badge & unresolved-flag acknowledgment, 44px mobile Table week buttons | QA / UX | Done |
| M6-6 | Private Vercel Hobby deployment: project `kit-forecast` (`prj_a4c77kuOecsVQ992bsXyei73M7Ol`, `https://kit-forecast.vercel.app`) with Vercel Authentication for **All Deployments**, not connected to GitHub (manual deploys only); separate Neon Free project `kit-forecast` (`spring-math-43929687`, org `org-empty-scene-82014673`, `aws-us-west-2`, Postgres 18, branch `main`, database `neondb`) created Dec 27, 2026 at 5:59 PM PT (earlier Vercel-managed `store_wdMR8sQBLiI7ifaH` / `long-base-21765437` unused and not deleted); migration `db/migrations/202612270001_extract_usage_limits.sql` applied once in a single transaction on Dec 27, 2026 at 6:02 PM PT; `kit_forecast_extract` password and `KIT_FORECAST_DB_URL` set at 6:05 PM PT; `USAGE_IP_HASH_SALT` set at 6:06 PM PT (all required Production env vars set); production deployment `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` (`https://kit-forecast-74guy6g4l-michaelvaldes07-8585.vercel.app`) from `00849f49b7e57bc4497ac185742301166646130b` live at Dec 28, 2026 at 10:40 AM PT (rollback target: `dpl_6ww2QUf4VuYuMctnYbBuEMEbKw7f` from `d270f15`); signed-out `GET /`, `GET /api/extract-study`, and `POST /api/extract-study` redirected to Vercel sign-in on both production and unique deployment URLs. Authenticated near-4 MB PDF test (`M6-15`) passed on Dec 27, 2026 at 7:00 PM PT. Vercel build-log TypeScript errors (`M6-16`) are fixed in this production build. This deployment used the original private setup; under the current setup the flag intentionally enables AI import with usage limits, and renaming it is planned in M7-19 | Security / Ops | Done |
| M6-7 | Mobile timeline chart bar width polish: at `max-width: 760px`, week slots are at least 44 px and the chart scrolls sideways instead of shrinking stacked bars to ~10–13 px. The week scrubber and table-view week buttons stay as 44 px alternatives. Live in production `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` | UX | Done |
| M6-8 | Support additional study document formats beyond PDF & JSON (e.g., Word/DOCX lab manuals and protocols). Stage 1 now accepts PDF, Word `.docx`, and plain-text lab manuals up to 4 MB. The server validates file type, extracts DOCX/text in memory, and still sends only PDF bytes or extracted text to Gemini. Legacy `.doc` is rejected with a save-as instruction. Live in production `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` | Feature | Done |
| M6-9 | PR #2 recheck polish: unverified page-count flagging for compressed PDFs, deduplicated citation warnings/flags, auto-scrolled & focused discard confirmation, accurate malformed-JSON 200 error, preserve pending PDF extraction on invalid JSON upload, per-field semantic edit indicators carried into simulator header, reset flag acknowledgment on study edits, escaped dot in `SAFE_HOSTNAME_RE`, throttled unknown-`kid` JWKS refreshes | QA / Security | Done |
| M6-10 | Prepare Kit Forecast for private Vercel Hobby hosting: replace obsolete Cloudflare Worker with single-project Node.js Vercel Function (`api/extract-study.ts` + `server/`), fail-closed `VERCEL_AUTH_PROTECTION_ENABLED` & exact `ALLOWED_ORIGINS`, preview deployments blocked by default, `git.deploymentEnabled: false`, Vercel trusted IP (`x-vercel-forwarded-for` / `x-real-ip`), updated tests & docs | Backend / Hosting | Done |
| M6-11 | PR #3 Architect REV-073 & QA fixes: explicit `.js` ESM extensions throughout Vercel Function import chain + `verify:api` NodeNext ESM compile-and-load CI check, forward `request.signal` to Gemini upstream call, preserve specific `403` error messages (disabled preview / disallowed origin) in `SetupScreen.tsx` | Backend / QA | Done |
| M6-12 | Persistent daily Gemini usage limits & free-tier guardrails: Upstash Redis REST + atomic Lua `EVAL` store (100 global calls / `America/Los_Angeles` day, 15 per-IP calls / `America/Los_Angeles` day with daily-rotated salted SHA-256 IP hashes, fail-closed when unconfigured or unavailable, counts failed calls, DST-exact `Retry-After`), `maxOutputTokens: 8192` + `MAX_TOKENS` `422` truncation handling, retried/logged persistent paid-tier/billing pause with automatic resume on Redis key removal (no retries or paid-model fallback), `EXTRACTION_DISABLED` server-side kill switch (requires redeploy on Vercel), kept 5/15-min burst limit & 4 MB cap, clear errors pointing to fictional demo or JSON upload | Backend / Hardening | Done |
| M6-13 | Before any public release, update the privacy notice in `src/ui/SetupScreen.tsx` to disclose the persistent daily usage counters (Neon Postgres storing daily-rotated salted SHA-256 IP hashes; rows older than 48 hours are deleted on the next extraction request, so old rows remain while the app is idle). Stage 1 now shows that notice below enrollment. Live in production `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` | Privacy / UX | Done |
| M6-14 | Switch persistent Gemini usage limits & paid-tier pause from Upstash Redis to Neon Postgres over HTTPS (`@neondatabase/serverless` behind `UsageStore`): add unapplied migration `db/migrations/202612270001_extract_usage_limits.sql` with SQL-created least-privilege `kit_forecast_extract` role (no password in migration, respecting Neon `neon_superuser` gotcha), `SECURITY DEFINER` RPCs with consistent `pg_advisory_xact_lock`, DB-level `CHECK` caps (100/15), 48-hour retention cleanup, 12-second Neon cold-wake timeout, retried/logged billing pause, and updated tests & docs | Backend / Hardening | Done |
| M6-15 | Run an authenticated synthetic PDF extraction test near 4 MB against live production (`https://kit-forecast.vercel.app`) and verify Gemini free-tier quota and Neon usage-counter recording end-to-end. On Dec 27, 2026 at 7:00 PM PT, an authenticated POST of a 4,049,999-byte synthetic AURORA-301 PDF returned HTTP 200 in 8 s with a `parseStudy`-valid AURORA-301 study (4 visits, 4 tube types, 4 destinations). Gemini free-tier extraction succeeded. Neon recorded 1 global call and 1 hashed-IP call for `America/Los_Angeles` day 2026-12-27; billing pause stayed empty. Signed-out POST still redirected to Vercel sign-in | QA / Ops | Done |
| M6-16 | Investigate three TypeScript errors reported in the Vercel build log for deployment `dpl_6ww2QUf4VuYuMctnYbBuEMEbKw7f` in `server/extractHandler.ts` (line 320) and `src/study/extraction.ts` (line 290). Root `tsconfig.json` omitted `compilerOptions.module`, so Vercel forced `strict: false` and boolean `ok` discriminants stopped narrowing. Root config now sets `module: NodeNext` and `strict: true`; the reported call sites compare `ok` explicitly; `verify:api` now repeats the Vercel-style function typecheck. Live in production `dpl_HWfz5pPmNrP6exNkogcswWdqLW7E` (`tsc -b` succeeded on Dec 28, 2026 at 10:40 AM PT) | Bug / Build | Done |

## M7 Proposed future ideas

| ID | Task | Output | Status |
|---|---|---|---|
| M7-1 | Proposed: CSV export of forecasts and simulation results | Feature | Planned (proposed) |
| M7-2 | Proposed: compare scenarios, such as different enrollment speeds or loss assumptions | Feature | Planned (proposed) |
| M7-3 | Proposed: optional recollection when a lost sample can be redrawn under the protocol | Feature | Planned (proposed) |
| M7-4 | Proposed: calibrate loss rates from a team's historical data instead of default assumptions | Feature | Planned (proposed) |
| M7-5 | Expand view on the time lapse so users can make the play/pause/scrub timeline the primary element on the screen. Playback and sample journey flow fill the viewport; the KPI strip, weekly timeline, inspector, destination table, and parameters hide until the user exits (button or Escape). | Feature | Done |
| M7-6 | Optional tube-code-specific loss rates. Global missed-collection, improper-storage, transit, and destruction rates stay the defaults. Study JSON may override missed collection, improper storage, and destruction per `tubeCode`; omitted overrides keep prior behavior. Transit loss stays global and shipment-level. Stability expiry stays dwell-based. The loss drawer has a compact override table that falls back to the global sliders. Results show median usable yield by tube code with a table alternative. Rates remain fictional assumptions; AURORA-301 is unchanged and OQ-3 stays open. Distinct from M7-4 historical calibration. | Feature | Done |
| M7-7 | Handle extraction flags and manually edit extracted visits on the Review & Correct screen. Each flag can be accepted as extracted, undone, or jumped to the matching visit, tube-type, or JSON editor. Visit rows (id, name, day offset, screening, tubes/count, storage/stability, routing and aliquots) and tube types are editable; all edits still pass `parseStudy`. | Feature | Done |
| M7-8 | Keep Review flag matching from marking a flag Corrected when a flagged visit, aliquot, or tube type is removed and a different entity occupies the same index after an add that restores array length. Identity-keyed same-index fallback only applies when the slot still looks like a rename (other fields unchanged except identity and the flagged field). REV-076 follow-up from PR #18. | Bug | Done |
| M7-9 | Dark clinical header band so the top of setup, review, and simulator separates from the gray page. Full-bleed `#0f172a` header with white title, muted subtitle, flask mark on a pale chip, and the planning notice overlapping the band. | UI | Done |
| M7-10 | Keep expanded time-lapse full-bleed on wide screens, align the dark header with the 1440px content column, and share side safe-area insets across the header, planning notice, and page columns. | Bug | Done |
| M7-11 | Document the current visual system in root `DESIGN.md`, move the UI and accessibility house rules from `AGENTS.md` into it, and add a Refero Styles reference section recording Dub as primary (dense dashboard and tables) and Graphy as secondary (charts), chosen by Product Lead | Docs | Done |
| M7-12 | **Define consistent type, spacing and radius scales.** `src/index.css` has no type or spacing tokens. Font sizes are set per component with many close values, such as 0.82rem, 0.83rem, 0.84rem, 0.85rem and 0.86rem; gaps include 4, 6, 8, 10, 12, 14 and 16px. Radius tokens exist, but `.brand-mark` uses 10px (the same as `--radius-inner`) and `.study-pill` uses 6px, while pills use 999px. Define type and spacing scales and bring the remaining radii into the radius scale. See `DESIGN.md`. Mike: "curb watch should remain light only. Add all other feedback as roadmap fixes" (Dec 30, 2026, relayed by Product Lead). | UI | Done |
| M7-13 | **Replace hard-coded colors with color tokens.** Move hard-coded colors in `src/index.css` to tokens: header subtitle `#94a3b8`, header study pills and badges (`#1e293b`, `#e2e8f0`), `.status-warn` (`#fef3c7`, `#92400e`) and the later `.badge-warn` text `#9a3412`. Include chart colors set directly in `src/ui/FlowDiagram.tsx` (`#EEF6FB`, `#CBD5E1`) and `src/ui/WeeklyTimeline.tsx` (`#E2E8F0`). See `DESIGN.md`. Mike: "curb watch should remain light only. Add all other feedback as roadmap fixes" (Dec 30, 2026, relayed by Product Lead). | UI | Done |
| M7-14 | **Increase controls under 44px to at least 44px.** `src/index.css` gives `.details-summary` (for example, the modeling assumptions disclosure in `src/ui/ControlsDrawer.tsx`) a minimum height of 36px at every viewport width, with no mobile override. Set it to at least 44px on mobile. See `DESIGN.md`. Mike: "curb watch should remain light only. Add all other feedback as roadmap fixes" (Dec 30, 2026, relayed by Product Lead). | UI | Done |
| M7-15 | **Fix chart color contrast and correct the WCAG comment.** In `src/ui/palette.ts`, the comment describes the series palette as 'WCAG-checked on light surfaces'. Calculated against white with WCAG relative luminance, `#009E73` is 3.42:1 and `#D97706` is 3.19:1; the other four series colors are above 4.5:1. Both colors meet 3:1 for non-text graphics on white but not 4.5:1 for normal text. Adjust the two colors so they reach 4.5:1 on light surfaces while remaining distinguishable, and correct the comment to state the contrast that was actually checked. See `DESIGN.md`. Mike: "curb watch should remain light only. Add all other feedback as roadmap fixes" (Dec 30, 2026, relayed by Product Lead). | UI | Done |
| M7-16 | Add `.github/workflows/deploy-vercel-prod.yml` to automatically run verification checks and deploy to Vercel Production when a same-repo PR is opened, reopened, or updated (requires `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` GitHub Actions secrets); update deployment policy docs (`README.md`, `ROADMAP.md`, `docs/scope.md`, `AGENTS.md`). | CI/CD | Done |
| M7-17 | Trigger `.github/workflows/deploy-vercel-prod.yml` on pushes to `main` and `workflow_dispatch` in addition to same-repo PRs so merged changes always deploy to Vercel Production. | CI/CD | Done |
| M7-18 | **Stop pull requests from deploying to Vercel Production.** Split `.github/workflows/deploy-vercel-prod.yml` into separate jobs: production builds and deploys run only on pushes to `main` and `workflow_dispatch`; same-repo PRs run verification checks and a non-production Vercel build without deploying or creating previews. Update deployment notes in `README.md`, `ROADMAP.md`, `docs/scope.md`, and `AGENTS.md`. Mike, approving the fix: "yeah please fix that" (Jan 1, 2027, relayed by Product Lead). | CI/CD | Done |
| M7-19 | **Rename `VERCEL_AUTH_PROTECTION_ENABLED` to describe its actual purpose.** The flag enables AI import subject to usage limits (see the current visibility and AI import notes above) and does not check Vercel Authentication. A clearer name would be `AI_IMPORT_ENABLED`. Plan the code, test, documentation, and environment-variable change together, and get Mike's approval before changing env vars or deploying. For now, leave the flag and code unchanged. | Security / Ops | Planned |
| M7-20 | **REV-081 fixes:** allow `schemaVersion: 2` studies to enter the population-aware simulator from Setup JSON upload, the Study Editor modal, and Review & Correct approval (while keeping blocks on unresolved rules and unbalanced allocations), and resolve current entity indexes when jumping via "Edit this field" after adds/removes. | Bug / UX | Done |
| M7-21 | **Rewrite `DESIGN.md` as a Dub/Graphy target design and build an entry screen hero preview.** Rewrite `DESIGN.md` as a target design (Dub for the compact dashboard and table style, Graphy for charts), with exact palette, type, radius, button, spacing, and layout values, an accessibility and chart palette section with contrast ratios, and a list of what the preview builds versus follow-ups. Build only the entry (setup) screen's header, planning notice, and step pills, plus the tokens they need, as a preview for Mike to review before the rest is restyled. Follow-up on PR #38: the first preview was too subtle, so the target tokens are now the global values (Inter-first system font stack, Dub palette and hairline borders, pill-shaped near-black primary and ghost buttons, 12px cards), the whole setup screen is restyled, and the review and simulator screens pick up the new tokens and the light header. Inter is self-hosted through @fontsource-variable/inter. The original dark blue header is restored on every screen. Mike: "yeah let me see the full look.  Also I still want to keep that dark blue header if I can" (Jan 1, 2027). Fold in the production deploy records for PRs #33–#37. Mike: "have builder do the same for kit-forecast as well" (Jan 1, 2027, relayed by Product Lead). | UI / Docs | Done |

## Open questions for Mike (from `docs/scope.md` section 9)

| ID | Question | Status |
|---|---|---|
| OQ-1 | Final product name (currently the working name "Sample Simulator") | Done (resolved Dec 27, 2026: **Kit Forecast**) |
| OQ-2 | Whether and where to host the app, and its current public visibility | Done (the GitHub repo and production domain are public under Mike's Dec 31, 2026 approvals, as reported by Product Lead; preview and unique deployment URLs remain protected by Vercel Standard Protection) |
| OQ-3 | Default loss probabilities for the fictional study, presented as fictional assumptions | Planned |
| OQ-4 | Which proposed future ideas (M7) to take on, and in what order | Planned |
| OQ-5 | For AI import later: which free model or service to use, and how uploaded documents are handled without sending confidential files anywhere | Done (resolved Dec 27, 2026: Google Gemini `gemini-3.5-flash-lite`, server-side key, no storage/logging of uploads; free-tier terms mean synthetic or non-confidential documents only) |


## M8 Multi-arm, cohort-aware projections

**Goal:** Model a multi-arm / multi-cohort study in one StudyPlan and one projection without treating every visit or collection as universal. Schema ADR and types landed in M8-1; `parseStudy` accepts authored schemaVersion 2 (M8-2); extraction prompt/normalization can return v2 populations (M8-3); Review & Correct UI supports editing v2 populations, rule applicability, unresolved conditions, overlap/gap warnings, and an explicit v2 approval gate (M8-4). Engine and charts are not implemented; the simulator still runs schemaVersion 1. Detailed acceptance criteria and task breakdown: [`docs/requirements/multi-arm-cohort-forecasting.md`](docs/requirements/multi-arm-cohort-forecasting.md). Schema decisions: [`docs/adrs/0001-studyplan-v2-populations.md`](docs/adrs/0001-studyplan-v2-populations.md).

**Modeling principles**
- A participant belongs to one mutually exclusive treatment arm at a time and may also belong to one or more explicitly modeled cohort/stratum dimensions. Do not assume "arm", "cohort", "dose level", "randomization group", and "study phase" are interchangeable.
- Enrollment is allocated to explicit populations/arms. Shared visits and collections are counted once per eligible participant; arm-specific rules are counted only for eligible participants.
- Applicability is explicit and reviewable. Unknown, overlapping, contradictory, or unsupported conditions block a trusted projection rather than silently defaulting to all participants.
- One combined projection is the sum of participant-level outcomes across arms for additive quantities (e.g. tubes, aliquots, shipments). Never sum arm-level P10/P50/P90 values; compute aggregate percentiles from each simulation iteration's combined result.
- Preserve the current tube-to-aliquot lineage and shipment-level correlation when adding arm/cohort dimensions. Arm labels must not create duplicate physical samples.
- Keep schema migration and legacy schemaVersion 1 behavior backward-compatible; do not silently reinterpret existing single-arm studies.

| ID | Task | Output | Status |
|---|---|---|---|
| M8-1 | Define population taxonomy and StudyPlan v2 schema: arms, cohorts/strata, participant allocation, rule applicability, shared rules, and stable rule IDs; document migration from v1. ADR `docs/adrs/0001-studyplan-v2-populations.md`; types and v1→v2 mapping in `src/study/schemaV2.ts`. `parseStudy` still accepts only schemaVersion 1 | Schema ADR + types | Done |
| M8-2 | Add parser validation and deterministic v1-to-v2 normalization; validate unique IDs, population references, mutually exclusive allocation totals, and unsupported/ambiguous predicates. `parseStudy` accepts schemaVersion 1 and 2; `asStudyPlanV1` keeps the simulator, Review gate, and extraction on v1; `normalizeParsedStudyToV2` maps parsed v1 studies in memory without rewriting files | Parser + tests | Done |
| M8-3 | Extend extraction prompt/output normalization to extract arms, cohorts, allocation/enrollment assumptions, schedule branches, and applicability evidence with source citations. Single-population manuals still emit schemaVersion 1. Multi-arm manuals emit schemaVersion 2 `populations`, `scheduleRules`, `applicability`, and `unresolvedRules`; unknown or empty-include predicates stay unresolved and are never rewritten as shared. Review and the simulator still require schemaVersion 1 (`validStudy` stays null for v2 drafts) | Extraction | Done |
| M8-4 | Extend Review & Correct UI to edit populations and rule applicability; show source citations, unresolved conditions, overlap/gap warnings, and an explicit approval gate | Review UX | Done |
| M8-5 | Implement population-aware enrollment and visit generation, including shared plus arm/cohort-specific collections and arm-specific dropout/screening assumptions where supplied | Forecast engine | Done |
| M8-6 | Extend seeded Monte Carlo to retain population labels through tube, aliquot, shipment, loss, and destination receipt; aggregate iteration-level outcomes correctly | Simulation | Done |
| M8-7 | Add combined, arm, cohort, and arm-by-cohort forecast selectors; stacked weekly demand, arm overlays, and tabular accessible equivalents | Forecast UI | Done |
| M8-8 | Add population-aware sample-flow view with shared upstream collection nodes and downstream arm/rule-specific branches; preserve physical lineage and prevent duplicated shared flows | Flow visualization | Done |
| M8-9 | Build synthetic multi-arm regression fixtures (including shared visits, unequal allocation, arm-specific PK, cohort-only collections, screen failures, dropouts, splits, and conflicting rules) and compare v1 outputs for no-regression | QA / fixtures | Done |
| M8-10 | Document limitations, migration, population semantics, forecast aggregation, and synthetic-only validation boundary | Docs | Done |

**M8 delivery gates:** M8-1 and M8-2 before extraction or UI implementation; M8-3 and M8-4 before trusting imported multi-arm plans; M8-5 and M8-6 before publishing multi-arm numbers; M8-7 and M8-8 before calling the workflow complete. Do not mark M8 complete while unresolved applicability can be silently included in totals.

## M9 Scenario planning and operational sensitivity (proposed)

| ID | Task | Output | Status |
|---|---|---|---|
| M9-1 | Define immutable baseline plus named scenario overrides for enrollment pace, arm allocation, site activation, dropout, and loss assumptions | Scenario model | Proposed |
| M9-2 | Compare scenarios using identical seeds where appropriate and show absolute/relative demand and usable-yield deltas | Comparison view | Proposed |
| M9-3 | Add sensitivity ranking for the assumptions that most affect tube demand, destination receipts, and capacity | Sensitivity analysis | Proposed |
| M9-4 | Add optional protocol-permitted recollection rules with explicit eligibility, delay, and repeat limits; never assume every lost sample can be redrawn | Simulation | Proposed |

## M10 Operational planning and integrations (proposed; after core forecast correctness)

| ID | Task | Output | Status |
|---|---|---|---|
| M10-1 | Capacity planning by destination: weekly receipt volume, processing workload, freezer/storage demand, and configurable capacity thresholds | Capacity view | Proposed |
| M10-2 | Kit and consumables planning: derive tube/kit/reagent order quantities from forecast demand plus an explicitly editable buffer | Supply planning | Proposed |
| M10-3 | Stability and shipment feasibility checks: flag projected handling paths that exceed study windows and show which assumption drives the risk | Feasibility checks | Proposed |
| M10-4 | Export a reproducible forecast package (CSV plus assumptions, run seed, schema version, source/rule references, and generation timestamp) | Export | Proposed |
| M10-5 | Import actual enrollment and shipment/receipt aggregates for forecast-vs-actual tracking, only after privacy, provenance, and access controls are designed | Actuals integration | Proposed |
| M10-6 | Evaluate CTMS/EDC/LIMS integrations and a documented API based on a specific user workflow and data contract; no integration before core identifiers and semantics stabilize | Integration discovery | Proposed |

## M11 Trust, provenance, and product hardening (proposed)

| ID | Task | Output | Status |
|---|---|---|---|
| M11-1 | Preserve field-level provenance for manual edits, extracted rules, source document version/page, reviewer decision, and unresolved conflicts | Provenance model | Proposed |
| M11-2 | Add reproducible run manifests and compare outputs across code/schema versions | Run manifest | Proposed |
| M11-3 | Add automated model invariants: conservation of tubes/aliquots, no duplicate shared collections, population totals reconcile, and shipment-loss correlation is retained | Validation suite | Proposed |
| M11-4 | Define security, retention, access, audit, and validation requirements before any real/confidential study data or regulated-use claims | Readiness assessment | Proposed |
