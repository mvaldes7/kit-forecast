# AGENTS.md — Kit Forecast (`mvaldes7/sample-simulator`)

## Project overview

**Kit Forecast** is a clinical trial sample forecasting and Monte Carlo logistics simulator built with Vite, React, TypeScript, plain CSS, and a stateless Node.js Vercel Function (`/api/extract-study`) for AI-assisted lab manual extraction from PDF, Word `.docx`, and plain text. It uses synthetic or non-confidential documents only (no real patient data, no employer-confidential data, separate Neon Free Postgres project for daily usage counters only, no upload storage or logging). Hosting targets **Vercel Hobby** (project `kit-forecast` in team `michaelvaldes07-8585`, Vercel Authentication set to Standard Protection, production deploys only on pushes to `main` and manual dispatch, with same-repo PRs building without deploying, via `.github/workflows/deploy-vercel-prod.yml`).

The GitHub repository `mvaldes7/kit-forecast` is **public** and remains unlicensed. The production domain `https://kit-forecast.vercel.app` is **public** under **Vercel Standard Protection** (`all_except_custom_domains`). Preview URLs and unique deployment URLs are still protected by Vercel Authentication. As reported by Product Lead, Mike approved two cards on Dec 31, 2026, titled "Make the mvaldes7/kit-forecast repo public" and "Approve changing kit-forecast Vercel Deployment Protection from All Deployments to Standard Protection (production public, previews protected)".

Despite its misleading name, `VERCEL_AUTH_PROTECTION_ENABLED=true` is set on purpose to keep AI import enabled for public visitors; Product Lead reported that Mike turned AI import back on for public visitors on Jan 1, 2027. In `server/extractHandler.ts`, `checkProtection` lets requests through without an extraction token when this flag is exactly `true`; the flag does not inspect or enforce Vercel's deployment protection. If the flag is not `true`, a valid `EXTRACT_AUTH_TOKEN` can still authorize a request when that token is configured; if neither is configured, the endpoint returns `503`, and if only the token is configured, a missing or invalid token returns `401`. Other checks still apply: POST requests must have an exact `Origin` from `ALLOWED_ORIGINS`; `EXTRACTION_DISABLED=true` (or `1`) disables extraction; and preview deployments reject extraction unless `ALLOW_PREVIEW_EXTRACT=true`. Browser and token-authenticated requests are both subject to persistent Neon usage limits of **15 AI import calls per IP per day** (`PER_IP_DAILY_GEMINI_CAP`) and **100 calls per day globally** (`GLOBAL_DAILY_GEMINI_CAP`), defined in `server/usageStore.ts` and counted by `America/Los_Angeles` day. Requests over either daily limit return `429`. There is also a limit of 5 requests per IP per 15 minutes within each function instance. If the usage database is unconfigured or unavailable, or billing is paused, extraction fails closed with `503`.

## Architecture

- `src/study/`: versioned study types, `parseStudy(unknown)` validator for schemaVersion 1 and authored schemaVersion 2 (M8-2; unique IDs, reserved arm `all`, allocation totals, nested cohort `armId`, applicability unresolved predicates), `asStudyPlanV1()` for the v1-only engine and Review path, StudyPlan v2 types and v1→v2 mapping in `schemaV2.ts`, `normalizeExtractionPayload()` (M8-3: v2 populations, allocation, schedule-branch applicability, and unresolved rules with citations; unknown applicability is never rewritten as shared), semantic diff helper, and bundled fictional study JSON (`fictionalStudy.json`). All study inputs (bundled, uploaded, edited in-app, and AI-extracted) must pass through `parseStudy`.
- `src/engine/`: pure TypeScript enrollment schedule, UTC date math, forecast aggregation, seeded PRNG, and Monte Carlo loss simulation. **No React imports** in `src/engine/` or `src/study/`.
- `src/ui/`: React setup, Review & Correct gate, and simulator visualization/controls. Plain CSS with custom properties in `src/index.css`.
- `api/extract-study.ts` & `server/`: single Node.js Vercel Function entrypoint and shared server modules (`extractHandler.ts`, `gemini.ts`, `docxText.ts`, `rateLimit.ts`, `usageStore.ts`). `EXTRACTION_SYSTEM_PROMPT` asks for schemaVersion 1 on a single shared schedule and schemaVersion 2 when arms, cohorts, allocation, or visit/collection branches are present. Keep relative imports in the function's import chain using explicit `.js` extensions for NodeNext ESM compatibility. `GEMINI_API_KEY` is server-side only (never prefixed with `VITE_`). Vercel typechecks this function from the root `tsconfig.json`; that file must keep `compilerOptions.module` and `strict: true`, because omitting `module` makes Vercel force `strict: false`. `npm run verify:api` repeats that Vercel-style function typecheck.

## Workflow & single-PR rule

- Every feature, bug fix, and audit finding goes into `ROADMAP.md` in the same PR (or before work starts) and is marked **Done** directly in `ROADMAP.md` inside the feature PR—never open a second follow-up PR just to mark items Done.
- Fold production deploy-log updates into the next regular PR rather than opening a standalone deploy-log PR.
- **Hosting and deployment changes must update the project Markdown files** (`README.md`, `ROADMAP.md`, `docs/scope.md`, and `AGENTS.md` where relevant) so documented state stays accurate.
- Keep existing roadmap IDs intact so they stay aligned with Plane.
- Never merge, self-approve, deploy, or create hosting/cloud resources without Mike's explicit approval.
- Never add a license file; this repository is public under Mike's Dec 31, 2026 approvals, as reported by Product Lead, and remains unlicensed.
- No temporary or workaround cloud resources (gists, preview deployments, buckets, extra branches).

UI & accessibility house rules are in [DESIGN.md](DESIGN.md). Before any UI work, read DESIGN.md and apply the web-interface-guidelines and make-interfaces-feel-better skills; note both in the PR body.

## AI extraction guardrails

- `server/usageStore.ts` enforces persistent daily Gemini limits via Neon Postgres over HTTPS (`@neondatabase/serverless`, dedicated `KIT_FORECAST_DB_URL` for a separate Neon Free project, 12 s cold-wake timeout) calling locked `SECURITY DEFINER` RPCs from `db/migrations/202612270001_extract_usage_limits.sql` (100 global calls / `America/Los_Angeles` day, 15 per-IP calls / `America/Los_Angeles` day with daily-rotated salted SHA-256 IP hashes; rows older than 48 hours are deleted on the next extraction request; never store raw IPs).
- `/api/extract-study` fails closed (`503`) if Neon Postgres is unconfigured or unavailable, counts every call sent to Gemini (including failed ones), sets `maxOutputTokens: 8192` (returning `422` on `MAX_TOKENS` truncation), pauses persistently in `public.extract_billing_pause` on billing/paid-tier signals with retries/logging (no retries or paid-model fallback), and supports `EXTRACTION_DISABLED=true` as a server-side kill switch (requires a redeploy on Vercel; insert row `id = 1` in `public.extract_billing_pause` for an immediate no-redeploy pause).

## Local verification

Always unset `DATABASE_URL` before running local checks:

```bash
unset DATABASE_URL
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:api
```
