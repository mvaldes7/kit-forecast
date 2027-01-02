# Kit Forecast: scope

Prepared Dec 27, 2026 (America/Los_Angeles) for `mvaldes7/kit-forecast`, which is now a public, unlicensed repo. Repo path: `docs/scope.md`. The working roadmap is `ROADMAP.md` at the repo root.

**Current visibility and AI import:** The GitHub repository `mvaldes7/kit-forecast` is **public** and remains unlicensed. The production domain `https://kit-forecast.vercel.app` is **public** under **Vercel Standard Protection** (`all_except_custom_domains`). Preview URLs and unique deployment URLs are still protected by Vercel Authentication. As reported by Product Lead, Mike approved two cards on Dec 31, 2026, titled "Make the mvaldes7/kit-forecast repo public" and "Approve changing kit-forecast Vercel Deployment Protection from All Deployments to Standard Protection (production public, previews protected)".

**AI import:** Despite its misleading name, `VERCEL_AUTH_PROTECTION_ENABLED=true` is set on purpose to keep AI import enabled for public visitors; Product Lead reported that Mike turned AI import back on for public visitors on Jan 1, 2027. In `server/extractHandler.ts`, `checkProtection` lets requests through without an extraction token when this flag is exactly `true`; the flag does not inspect or enforce Vercel's deployment protection. If the flag is not `true`, a valid `EXTRACT_AUTH_TOKEN` can still authorize a request when that token is configured; if neither is configured, the endpoint returns `503`, and if only the token is configured, a missing or invalid token returns `401`. Other checks still apply: POST requests must have an exact `Origin` from `ALLOWED_ORIGINS`; `EXTRACTION_DISABLED=true` (or `1`) disables extraction; and preview deployments reject extraction unless `ALLOW_PREVIEW_EXTRACT=true`. Browser and token-authenticated requests are both subject to persistent Neon usage limits of **15 AI import calls per IP per day** (`PER_IP_DAILY_GEMINI_CAP`) and **100 calls per day globally** (`GLOBAL_DAILY_GEMINI_CAP`), defined in `server/usageStore.ts` and counted by `America/Los_Angeles` day. Requests over either daily limit return `429`. There is also a limit of 5 requests per IP per 15 minutes within each function instance. If the usage database is unconfigured or unavailable, or billing is paused, extraction fails closed with `503`.

Product name: **Kit Forecast** (chosen by Mike Dec 27, 2026; repository name is `mvaldes7/kit-forecast`).

## 1. Summary

Kit Forecast is a sample forecasting and simulation tool for clinical trial logistics. A study team loads a study's sample plan (visits, tube codes, storage rules and routing), enters its enrollment plan, and sees how many samples will be collected, when, of which tube codes, and where they are headed. It then runs a seeded Monte Carlo simulation that follows samples from collection at the site through processing, storage, shipping and receipt at every planned destination, and shows how many usable samples each destination is likely to receive, as a median and a range.

The first version shipped with a fictional study in structured JSON (`AURORA-301`). Version 2 adds a two-stage workflow with AI extraction of lab manual PDFs via a stateless Node.js Vercel Function (`/api/extract-study`) calling Google Gemini (`gemini-3.5-flash-lite`), followed by user review with source page citations before running the browser-side simulation (replacing an initial Cloudflare Worker prototype to avoid Cloudflare Workers Free's 10 ms CPU limit), as well as multi-arm and cohort-aware forecasting (`schemaVersion: 2`; see [`docs/multi-arm-forecasting.md`](multi-arm-forecasting.md)).

## 2. Why this project

- Mike wants a project in the clinical trial and healthtech space that he would enjoy building, with a stronger portfolio as a side benefit.
- Mike's direction, in his words: "I like your idea of simulated sames from collection through shipment to all planned destinations. Perhaps a user can import a lab manual or another study doc that outlines the routing plan of all samples, and then based on the parameters of how many subjects are to be enrolled, we can project out how many samples will be collected when, of what tube codes, and a margin of error calculation based on issues like missing in transit, destroyed, improperly stored, etc."
- Mike found a checklist-style idea bland, so the product leads with a visual, interactive simulation rather than a list of tasks.

## 3. Users

- **Central labs and the teams that work with them:** want to know how many samples and tubes to expect, by week, tube code and destination, and how many are likely to arrive usable, so they can plan kit supply, capacity and staffing.
- **Clinical trial sites:** want to see what they will collect at each visit, how samples are processed and routed, and where losses tend to happen.

Both groups look at the same study plan from different ends of the sample journey.

## 4. Goals

1. Turn a study's sample and routing plan plus an enrollment plan into a week-by-week forecast of collections by site, tube code and destination.
2. Model the real sample journey, including tubes that are split into aliquots sent to different destinations.
3. Estimate losses with a range, not a single flat margin, and make every loss probability visible and editable.
4. Make the journey visible and explorable: a timeline, a flow view, and the ability to play, pause, scrub and inspect individual samples and shipments.
5. Keep the product honest: synthetic data only, and assumptions labeled as assumptions.

## 5. Non-goals (for now)

- No real patient data, no real study data, and no employer-confidential data.
- No accounts, database, or server-side storage of uploaded documents or extracted content (the Vercel Node.js extraction endpoint is stateless and never stores or logs uploads).
- Not a validated system and not intended for regulated use; results are planning estimates based on user-set assumptions.
- No paid services. Free tiers only.

## 6. First version

### 6.1 Study plan input

- One fictional study supplied as structured JSON (`schemaVersion: 1`).
- The user can upload a study file or edit it in the app. The file is validated, and validation errors are shown clearly with field paths while keeping the last valid study active.
- The study plan describes:
  - visits and their day offsets (negative offsets allowed for screening)
  - tube codes and the number of tubes per visit
  - storage conditions
  - stability windows
  - routes to all planned destinations, including how tubes are split into aliquots

### 6.2 Tubes and aliquots

- Original tubes and the aliquots made from them are tracked separately, so collections are not overcounted.
- A loss before splitting (for example, a tube destroyed or lost before it is aliquoted) affects every downstream aliquot and destination.
- A loss after splitting affects only that aliquot.

### 6.3 Enrollment inputs

- Number of subjects (target enrolled subjects)
- Number of sites
- Enrollment start date
- Enrollment duration
- Optional screening failure rate
- Optional dropout rate

### 6.4 Forecast

- The app combines the enrollment schedule with the visit schedule using UTC calendar dates and integer day offsets.
- Output: projected collections by week, by site, by tube code and by destination.

### 6.5 Loss simulation

- Seeded Monte Carlo: the study is simulated many times with deterministic random draws derived from seed, iteration, entity ID and event, so the same seed reproduces the same results.
- Editable probabilities for:
  - missed collection
  - improper storage
  - loss in transit (applied per shipment so all items in a lost shipment fail together)
  - destruction
  - stability expiry (inbound dwell vs parent-tube stability hours before aliquoting; total dwell through outbound transit vs each aliquot window; typical handling hours are editable assumptions, with each run sampling 0.5× to 1.5×)
- Optional per-tube-code overrides for missed collection, improper storage, and destruction. Omitted overrides fall back to the global rates. Transit loss stays global and shipment-level. After a split, child aliquots keep the parent tube code and use that tube’s rate. Overrides live in study JSON (`defaultAssumptions.tubeLossOverrides`) and can be edited in the loss drawer.
- Every probability is labeled as a fictional assumption until a team supplies its own data. AURORA-301 does not ship literature-derived per-tube percentages.
- Results show the median and the 10th to 90th percentile range across simulated runs for tubes collected, shipments, usable samples received at each destination, and median usable yield by tube code (chart plus table alternative).

### 6.6 Visualization

- A weekly timeline that can switch between grouping by tube code (original primary tubes) and grouping by destination (destination items / aliquots), plus an accessible table alternative.
- A visual flow of samples from collection through processing and shipment to each destination.
- Playback controls: play, pause and scrub through time, driven from a single precomputed trace.
- Expand view: enlarge the time lapse (playback plus sample journey flow) so it is the primary element on the screen; exit with the button or Escape.
- Inspect a sample or shipment to see its lineage and what happened to it.

### 6.7 Stack

- Frontend: Vite, React, and TypeScript, with plain CSS (v1 shipped as a static client-side app).
- AI extraction backend (added in PR #2 and migrated to Vercel in PR #3): stateless Node.js Vercel Function (`api/extract-study.ts` + `server/`) calling Google Gemini (`gemini-3.5-flash-lite`) using a server-side `GEMINI_API_KEY`.
- Hosting: Mike chose hosting on **Vercel Hobby** (project `kit-forecast`, `prj_a4c77kuOecsVQ992bsXyei73M7Ol`, team `michaelvaldes07-8585`, `https://kit-forecast.vercel.app`, Vercel Authentication set to Standard Protection (production domain public; preview and unique deployment URLs protected), native Git integration disabled via `git.deploymentEnabled: false`, production deploys only on pushes to `main` and `workflow_dispatch` via `.github/workflows/deploy-vercel-prod.yml`, with same-repo PRs building without deploying). Production is live as `dpl_DFHkXFZsNqEYRp5ERHPCMpNFWXNi` from `950d98f` (main through PR #20, Dec 28, 2026 at 5:18 PM PT).

## 7. Later

### 7.1 AI import of study documents and two-stage workflow (implemented in PR #2)

- Import a lab manual, protocol or other study document that outlines the sample routing plan.
- AI extracts visits, tube codes, storage conditions, stability windows and routes into the shared `schemaVersion: 1` study file format.
- **Two-stage user flow:** the first screen accepts the lab manual upload and enrollment specs, and a submit button opens the second screen (the simulator), where enrollment controls remain available for adjustments.
- The user reviews and corrects the extracted data before running the simulation. Flagged missing or uncertain fields can be accepted as extracted or corrected in the visit, tube-type, or JSON editors. Extracted visits (day offset, tubes, storage, stability, routing) can be edited when extraction was wrong; edits still pass `parseStudy`.
- Extracted values cite the source pages they came from.

### 7.2 Proposed future ideas (not yet decided)

These are proposals only and need Mike's decision before any work starts:

- **CSV export** of forecasts and simulation results.
- **Compare scenarios**, for example different enrollment speeds or loss assumptions side by side.
- **Optional recollection**, where a lost sample can be redrawn when the protocol allows it (some samples, such as a baseline draw, cannot simply be repeated).
- **Calibrate loss rates from historical data**, replacing default assumptions with rates derived from a team's own past studies.

## 8. Constraints and working rules

- Synthetic data only for now. No real patient data and no employer-confidential data.
- Free tiers only.
- The repo is public under Mike's Dec 31, 2026 approvals, as reported by Product Lead, and has no license (unlicensed).
- No secrets in chat, files or the repo.
- Every merge, deploy, migration, data change, settings change or new resource needs Mike's explicit approval, each time.
- Feature PRs mark completed items Done directly in `ROADMAP.md`, so Plane syncs them to Done on merge. Production deploy-log entries are folded into the next regular PR rather than a standalone deploy-log PR.

## 9. Open questions for Mike

| ID | Question | Resolution |
|---|---|---|
| OQ-1 | Final product name (previously working name "Sample Simulator"). | Resolved Dec 27, 2026: **Kit Forecast** (repo name remains `mvaldes7/sample-simulator` for now). |
| OQ-2 | Whether and where to host the app, and its current public visibility. Any hosting resource or deploy needs approval. | Initially resolved Dec 27, 2026: **Private hosting on Vercel Hobby** for now (empty project `kit-forecast`, `prj_a4c77kuOecsVQ992bsXyei73M7Ol`, `https://kit-forecast.vercel.app`, Vercel Authentication enabled for All Deployments, manual deploys only, not connected to GitHub); a public portfolio version would be a separate future decision. Superseded by Mike's Dec 31, 2026 approvals, as reported by Product Lead: the GitHub repo and production domain are now public, while preview and unique deployment URLs remain protected by Vercel Standard Protection. |
| OQ-3 | Default loss probabilities for the fictional study. These should be clearly fictional assumptions, not presented as industry figures. | Open |
| OQ-4 | Which proposed future ideas (section 7.2) to take on, and in what order. | Open |
| OQ-5 | For AI import later: which free model or service to use, and how uploaded documents are handled without sending confidential files anywhere. | Resolved Dec 27, 2026: **Google Gemini (`gemini-3.5-flash-lite`)** via server-side `GEMINI_API_KEY`, with no storage or logging of uploads; because Gemini's free tier may allow Google product-improvement use and human review (`https://ai.google.dev/gemini-api/terms`), only synthetic or non-confidential documents are permitted. |


## Document format & AI privacy notes (PR #2)

- **Accepted file formats:** The AI import workflow accepts **PDF, Word `.docx`, and plain-text lab manuals (up to 4 MB)** plus **structured study JSON**. Legacy `.doc` files are not supported.
- **AI extraction privacy:** Kit Forecast does not store uploaded files or extracted content. Uploaded PDFs, or text extracted in memory from Word `.docx` and plain-text lab manuals, are sent to Google Gemini (`gemini-3.5-flash-lite`) for extraction. On Gemini's free tier, Google may use submitted content to improve its products and human reviewers may read it (`https://ai.google.dev/gemini-api/terms`). Upload only synthetic or non-confidential documents. Each extraction request also records a daily usage counter in Neon Postgres (daily-rotated salted SHA-256 IP hashes; raw IPs are never stored). Rows older than 48 hours are deleted on the next extraction request, so old rows remain while the app is idle. The Stage 1 privacy notice in `src/ui/SetupScreen.tsx` discloses this.

## Hosting architecture notes (PR #3)

- **Target platform:** Single-project hosting on **Vercel Hobby** (Vite static frontend + Node.js Vercel Function at `/api/extract-study`, replacing the earlier Cloudflare Worker prototype to avoid Cloudflare Workers Free's 10 ms CPU limit on ~4 MB PDFs).
- **Project & access control (as of Dec 28, 2026; updated Jan 1, 2027):** Vercel project `kit-forecast` (`prj_a4c77kuOecsVQ992bsXyei73M7Ol`, team `michaelvaldes07-8585`, https://vercel.com/michaelvaldes07-8585/kit-forecast, assigned domain `https://kit-forecast.vercel.app`) has **Vercel Authentication set to Standard Protection**, following Mike's Dec 31, 2026 approvals, as reported by Product Lead, has native Vercel Git integration disabled (`git.deploymentEnabled: false` in `vercel.json`), and uses `.github/workflows/deploy-vercel-prod.yml` to automatically deploy to Vercel Production only on pushes to `main` or via `workflow_dispatch` (using `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` GitHub Actions secrets). When a same-repo PR is opened, reopened, or updated (M7-18), a separate job runs the verification checks, `vercel pull --environment=preview`, and `vercel build` without `--prod`; it does not deploy anything or create a preview deployment. Production deployment `dpl_DFHkXFZsNqEYRp5ERHPCMpNFWXNi` (`https://kit-forecast-7on6653qp-michaelvaldes07-8585.vercel.app`) from commit `950d98f0048764bb058c9e9da7423b34d6c9f515` (`main` through PR #20) became ready on Dec 28, 2026 at 5:18 PM PT and is live at `https://kit-forecast.vercel.app` (rollback target: `dpl_6WiN1DnRFkq2pPfjx3AJgnVZM1sn` from `2227d4101b8c2ab0c30c396183c32908dcb29bde`, PR #17). PR #21–#23 are on `main` and are not in this production build. All required Production-only environment variables are set (`ALLOWED_ORIGINS`, `KIT_FORECAST_DB_URL`, `USAGE_IP_HASH_SALT`, `GEMINI_API_KEY`, `VERCEL_AUTH_PROTECTION_ENABLED`). Signed-out `GET /`, `GET /api/extract-study`, and `POST /api/extract-study` on both the production domain and the unique deployment URL redirected to Vercel sign-in. Authenticated `GET /` returned HTTP 200; authenticated `GET /api/extract-study` returned HTTP 405 `Method not allowed. Use POST.` On Dec 27, 2026 at 7:00 PM PT, authenticated `M6-15` posted a 4,049,999-byte synthetic AURORA-301 PDF to `https://kit-forecast.vercel.app/api/extract-study` and received HTTP 200 in 8 s with a `parseStudy`-valid study; Neon usage counters recorded the call. The three Vercel build-log TypeScript errors (`M6-16`) are fixed in this production build. The deployment and access details above describe Dec 27–28, 2026. Latest production deployment checked on Jan 1, 2027: `dpl_2Bmh3RNMzJgwUHyCJ8AGgH9TDzwr` (`https://kit-forecast-fheej4l6k-michaelvaldes07-8585.vercel.app`), from `e2d57af5d1c72831e368cf42c008ff57119132f6` (`main` through PR #32), created Jan 1, 2027 at 6:43 PM PT by a manual workflow run; the push to `main` had created the preceding deployment `dpl_GgccfNhGqAa8LGW3S1H2G5d3HqYb` from the same commit. At the time of this check, the Vercel project was linked to the GitHub repository, with Vercel's automatic Git deployments disabled (`gitProviderOptions.createDeployments: disabled` and `git.deploymentEnabled: false`). Production deployments since then, each created by the push to `main` after a merge and checked read-only on Jan 1, 2027: `dpl_6aYRKZg22DUx2dzENZCsw2hoCBmc` (`https://kit-forecast-9oafs4ic3-michaelvaldes07-8585.vercel.app`) from `77934f777cadc2ee26e88c60a5caa35ba3986a41` (PR #33), ready at 6:54 PM PT; `dpl_4wmNFRGFVmvWZ8GfA4nnNp5cnHyt` (`https://kit-forecast-k179w4p0g-michaelvaldes07-8585.vercel.app`) from `d0cc79f51be4f04ebda90fb93b8aac23f836e546` (PR #34), ready at 7:04 PM PT; `dpl_D5dKhsNPGEpqwquXJygic98atQ3m` (`https://kit-forecast-gps3154zr-michaelvaldes07-8585.vercel.app`) from `5da48480f67bca385fc780fb3139dc0fae3d5b7b` (PR #35), ready at 7:13 PM PT; `dpl_FVa1VLGkUYNpXWEANgdU81hgRNxx` (`https://kit-forecast-akxgou20o-michaelvaldes07-8585.vercel.app`) from `f1ce55dc1b158b63706ef06d3f1b34616b3860f0` (PR #36), ready at 8:28 PM PT; and `dpl_5PqbqBgMZfSwhmrEnTkwwdFLpAS7` (`https://kit-forecast-k4vvzh9ui-michaelvaldes07-8585.vercel.app`) from `a23bec5c17f5ce69078d5da69bd029a1d859739d` (`main` through PR #37), ready at 8:39 PM PT, which was the live production deployment when this entry was written.
- **Database (as of Dec 27, 2026, 5:59 PM PT):** Separate Neon Free project `kit-forecast` created in Mike's existing Neon organization `org-empty-scene-82014673` (keeping all projects under the same Neon account instead of a Vercel-managed store): Neon project ID `spring-math-43929687`, region `aws-us-west-2`, Postgres 18, default branch `main`, database `neondb`, not connected to Vercel. Migration `db/migrations/202612270001_extract_usage_limits.sql` (commit `d270f1520eb6fff8671f1bb0b573a6679cd75b04`) was **applied once, in a single transaction, on Dec 27, 2026 at 6:02 PM PT** (three tables, two functions, and restricted `kit_forecast_extract` role verified; the file's `STATUS: UNAPPLIED` comment is now outdated—do not edit or rerun). On Dec 27, 2026 at 6:05 PM PT, a random password was set for `kit_forecast_extract` (read-only login succeeded) and `KIT_FORECAST_DB_URL` was added to Vercel `kit-forecast` as a Sensitive Production-only variable (direct/unpooled connection with `sslmode=require`). On Dec 27, 2026 at 6:06 PM PT, `USAGE_IP_HASH_SALT` was set as a Sensitive Production-only variable in Vercel `kit-forecast`, and production deployment `dpl_6ww2QUf4VuYuMctnYbBuEMEbKw7f` went live at 6:08 PM PT. The earlier Vercel-managed `kit-forecast` database (`store_wdMR8sQBLiI7ifaH`, Neon project `long-base-21765437`) is unused and has not been deleted.
- **Honesty note:** A Vercel Function cannot programmatically verify Vercel Dashboard protection settings at runtime. `VERCEL_AUTH_PROTECTION_ENABLED=true` is intentionally set to enable AI import, subject to the usage limits and other checks described above. `/api/extract-study` rejects requests without an exact allowed origin, returns `503` if neither this flag nor `EXTRACT_AUTH_TOKEN` is configured, and rejects preview deployments by default.

## Persistent usage limits & free-tier guardrails (M6-12 / M6-14)

- **Persistent store:** **Neon Postgres (separate Neon Free project in existing Neon organization `org-empty-scene-82014673`, never Family To-Do's DB)** accessed over HTTPS via `@neondatabase/serverless` with a 12-second timeout for Neon cold-wake headroom. Migration `db/migrations/202612270001_extract_usage_limits.sql` (applied once on Dec 27, 2026 at 6:02 PM PT to `spring-math-43929687`; do not edit or rerun) creates a least-privilege SQL role (`kit_forecast_extract`, created via SQL rather than Neon Console/CLI so it is not silently added to `neon_superuser`, with no password in the migration) granted `EXECUTE` only on two `SECURITY DEFINER` RPCs (`extract_usage_reserve`, `extract_usage_set_billing_paused`) sharing one consistent `pg_advisory_xact_lock`. Daily counter rows older than 48 hours are deleted inside `extract_usage_reserve` on the next extraction request (old rows remain while the app is idle).
- **Daily caps (`America/Los_Angeles`):** **100** global Gemini calls/day and **15** calls/day per IP (IPs are hashed per day with SHA-256 and a strongly recommended random secret `USAGE_IP_HASH_SALT` so raw IPs are never stored and IPv4 addresses cannot be recovered from hashes). Usage is reserved before calling Gemini and never refunded on failure, so failed Gemini calls still count. If `KIT_FORECAST_DB_URL` is unconfigured or Neon is unavailable, `/api/extract-study` fails closed (`503`) without calling Gemini.
- **Output cap, paid-tier pause, and kill switch:** Always use a `GEMINI_API_KEY` from a project without billing enabled. Gemini requests set `maxOutputTokens: 8192` and return `422` on `MAX_TOKENS` truncation. Billing/paid-tier signals pause extraction persistently in `public.extract_billing_pause` with retries/logging and automatic resume once the owner deletes row `id = 1` (no retries or paid-model fallback; free-tier `429` / `RESOURCE_EXHAUSTED` quota responses do not trip the pause). `EXTRACTION_DISABLED=true` disables extraction on the server (requires a redeploy on Vercel; for an immediate no-redeploy pause across live instances, insert row `id = 1` into `public.extract_billing_pause` as owner). Existing 5-per-15-minute burst limit and 4 MB upload cap remain enforced, and user-facing errors point to the fictional demo or study JSON upload.


## 10. Multi-arm and multi-cohort projection requirements (proposed)

The current schemaVersion 1 model is a **single-population schedule**: `StudyPlan` has one `defaultEnrollment`, a flat `visits[]`, and no arm/cohort entities or applicability predicates. The current simulator therefore must not be described as supporting multi-arm projections. A manual that contains arm-specific or cohort-specific schedules must be flagged for review and cannot be represented faithfully by flattening those rules into universal visits.

The proposed next major capability is one study plan and one simulation containing multiple participant populations, with both population-specific and combined outputs. The detailed implementation requirements, acceptance criteria, data-model proposal, and test plan are maintained in [`docs/requirements/multi-arm-cohort-forecasting.md`](requirements/multi-arm-cohort-forecasting.md). Schema decisions for StudyPlan v2 are in [`docs/adrs/0001-studyplan-v2-populations.md`](adrs/0001-studyplan-v2-populations.md) (`src/study/schemaV2.ts`). `parseStudy` accepts schemaVersion 1 and authored schemaVersion 2. Extraction may return schemaVersion 2 drafts with arms, cohorts, allocation, and applicability; the simulator and Review gate still require schemaVersion 1.

### 10.1 Population semantics

- Distinguish treatment arms from cohorts, dose levels, strata, phases, and expansion groups. The model must name each dimension explicitly; a "cohort" is not automatically a mutually exclusive arm.
- Support a participant allocation model that can express mutually exclusive arms and, where needed, additional cohort/stratum membership without double-counting people.
- Represent shared schedule rules once and arm-/cohort-specific rules with explicit applicability. Applicability must be machine-checkable only for supported predicates; unsupported free-text conditions remain unresolved review items.
- Support arm-specific enrollment counts or allocation proportions, site activation/enrollment pacing, screening failure, and dropout only where the protocol or user supplies those assumptions. Never infer equal allocation or equal rates silently.
- Preserve rule identity and source citations through extraction, review, simulation, and visualization.

### 10.2 Combined projection semantics

- Generate participant visit events from the participant's assigned population and applicable schedule rules.
- A shared collection for an eligible participant is generated once, even if it is referenced by multiple arms.
- Arm-specific collections are generated only for eligible participants. Conditional collections with event-triggered or uncertain eligibility must be explicitly modeled as scenarios/probabilities or remain excluded pending review.
- Combined weekly totals are computed from all simulated participant-level events. For stochastic metrics, aggregate each simulation iteration first and then calculate P10/P50/P90; do not add per-arm percentile values.
- Keep arm/cohort labels on every generated tube, aliquot, shipment, loss, and receipt record while preserving physical sample lineage and shipment-level correlated loss.

### 10.3 Visualization requirements

- Default executive view: combined weekly demand, with a stacked series by arm and a visible total. Provide a toggle between stacked bars (composition), total line (overall demand), and arm overlays (compare timing and magnitude).
- Population comparison view: small multiples or aligned lines by arm/cohort, sharing the same date and quantity axes. Include an "All populations" view and filters for arm, cohort, site, tube code, and destination.
- Schedule view: swimlanes by arm/cohort showing shared visits as common rows and conditional visits as clearly labeled branches.
- Flow view: shared collection nodes appear once and branch into downstream aliquots/destinations; arm-specific branches carry labels. Flow widths represent counts/volume, with an accessible table alternative.
- Every chart states whether it displays planned collections, expected usable receipts, or simulated percentile values. Filters must not change the underlying study definition.

### 10.4 Additional product opportunities (proposed)

Prioritize forecast correctness before breadth:
1. Scenario comparison and sensitivity analysis (enrollment pace, site activation, allocation, dropout, loss assumptions).
2. Destination capacity planning (weekly workload, storage/freezer demand, configurable thresholds).
3. Kit and consumables planning (order quantities and editable safety buffer).
4. Protocol-aware stability/shipment feasibility checks and risk explanations.
5. Reproducible export package (CSV plus run manifest, assumptions, seed, schema version, citations).
6. Forecast-versus-actual tracking from carefully scoped aggregate operational data.
7. CTMS/EDC/LIMS integrations only after a concrete workflow, stable identifiers, and privacy/security design.
8. Stronger provenance and audit history for extracted rules, manual edits, reviewer decisions, and run configuration.

### 10.5 Guardrails

- Preserve schemaVersion 1 behavior and existing AURORA-301 outputs with regression tests.
- Do not silently flatten conditional rules, assume equal randomization, infer sample recollection eligibility, or sum percentiles.
- Unknown applicability, contradictory protocol statements, missing allocation, and overlapping population definitions must be surfaced in Review & Correct. A projection must display unresolved-rule warnings and clearly state what is excluded.
- The product remains a planning/simulation tool, not a validated clinical system. Do not add real patient data, confidential documents, regulated-use claims, or integrations without a separate approved security/privacy scope.
