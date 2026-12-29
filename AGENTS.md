# AGENTS.md — Kit Forecast (`mvaldes7/sample-simulator`)

## Project overview

**Kit Forecast** is a clinical trial sample forecasting and Monte Carlo logistics simulator built with Vite, React, TypeScript, plain CSS, and a stateless Node.js Vercel Function (`/api/extract-study`) for AI-assisted lab manual extraction from PDF, Word `.docx`, and plain text. It uses synthetic or non-confidential documents only (no real patient data, no employer-confidential data, separate Neon Free Postgres project for daily usage counters only, no upload storage or logging). Private hosting targets **Vercel Hobby** (project `kit-forecast` in team `michaelvaldes07-8585`, manual deployments only, Vercel Authentication set to All Deployments).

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
- Never add a license file; this repository is private and unlicensed.
- No temporary or workaround cloud resources (gists, preview deployments, buckets, extra branches).

## UI & accessibility house rules

- Load and apply `web-interface-guidelines` and `make-interfaces-feel-better` on every UI PR, and note both in the PR body.
- Light theme only, plain CSS, system fonts (no paid fonts), no new motion libraries, no emojis in UI copy.
- Sentence case for headings, buttons, and labels.
- Mobile tap targets at least 44×44 px; form inputs at least 16 px font size; never disable browser zoom.
- Use `font-variant-numeric: tabular-nums` for numeric readouts, counts, percentages, and tables.
- Colorblind-safe chart palette with text/icon redundancy (never color-only status cues) and a table alternative for chart data.
- Honor `prefers-reduced-motion`.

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
