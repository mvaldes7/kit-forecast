# AGENTS.md — Kit Forecast (`mvaldes7/sample-simulator`)

## Project overview

**Kit Forecast** is a clinical trial sample forecasting and Monte Carlo logistics simulator built with Vite, React, TypeScript, plain CSS, and a stateless Node.js Vercel Function (`/api/extract-study`) for AI-assisted lab manual PDF extraction. It uses synthetic or non-confidential documents only (no real patient data, no employer-confidential data, no database, no upload storage or logging). Private hosting targets **Vercel Hobby** (project `kit-forecast` in team `michaelvaldes07-8585`, manual deployments only, Vercel Authentication set to All Deployments).

## Architecture

- `src/study/`: versioned `schemaVersion: 1` study types, `parseStudy(unknown)` validator, `normalizeExtractionPayload()`, semantic diff helper, and bundled fictional study JSON (`fictionalStudy.json`). All study inputs (bundled, uploaded, edited in-app, and AI-extracted) must pass through `parseStudy`.
- `src/engine/`: pure TypeScript enrollment schedule, UTC date math, forecast aggregation, seeded PRNG, and Monte Carlo loss simulation. **No React imports** in `src/engine/` or `src/study/`.
- `src/ui/`: React setup, Review & Correct gate, and simulator visualization/controls. Plain CSS with custom properties in `src/index.css`.
- `api/extract-study.ts` & `server/`: single Node.js Vercel Function entrypoint and shared server modules (`extractHandler.ts`, `gemini.ts`, `rateLimit.ts`). Keep relative imports in the function's import chain using explicit `.js` extensions for NodeNext ESM compatibility. `GEMINI_API_KEY` is server-side only (never prefixed with `VITE_`).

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
