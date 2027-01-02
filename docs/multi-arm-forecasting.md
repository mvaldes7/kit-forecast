# Multi-Arm & Cohort-Aware Forecasting (StudyPlan v2)

This guide documents the population semantics, forecast aggregation, schema migration, limitations, and synthetic-only validation boundary for Kit Forecast's multi-arm and cohort-aware forecasting (`schemaVersion: 2`).

For schema design decisions, see [`docs/adrs/0001-studyplan-v2-populations.md`](adrs/0001-studyplan-v2-populations.md). For acceptance requirements, see [`docs/requirements/multi-arm-cohort-forecasting.md`](requirements/multi-arm-cohort-forecasting.md).

---

## 1. Synthetic-Only Validation Boundary

- **Planning estimates only:** Kit Forecast is an exploratory planning and visualization tool. It is **not** a validated clinical, statistical, or regulated system and must not be used for GxP, regulatory submissions, or clinical supply release decisions.
- **Synthetic / non-confidential data only:** All bundled studies (`AURORA-301`), demo manuals (`HELIOS-204`), and regression fixtures (`NOVA-301`) are synthetic. Do not upload real patient data, PHI, or employer-confidential protocols—especially when using AI import (which sends uploaded bytes or extracted text to Google Gemini's free tier).
- **Fictional default assumptions:** Default loss probabilities and dwell-time assumptions are illustrative placeholders until a team supplies its own planning assumptions.

---

## 2. Population Semantics

Kit Forecast models study populations explicitly rather than flattening multi-arm protocols into a single schedule:

- **Arms (`populations.arms`):** Mutually exclusive treatment groups. Every enrolled participant belongs to exactly one arm.
- **Cohorts / strata (`populations.cohorts`):** Optional sub-populations (either nested under a specific `armId` or defined across arms). Nested cohorts cannot be allocated to a different arm than their declared `armId`.
- **Allocation (`populations.allocations`):**
  - `mode: "counts"`: Exact subject counts per `(armId, cohortId?)` cell, which must sum to the target enrollment (or scale proportionally if `subjectCount` is adjusted in the simulator).
  - `mode: "proportions"`: Fractional weights resolved deterministically to integer subject counts using **Hamilton largest-remainder** (`allocateByLargestRemainder` in `src/study/schemaV2.ts`), breaking ties by earlier declaration index.
- **Screening failures & dropouts:** Screening failure rates and dropout rates may be specified globally or overridden per allocation cell. Screen-failed subjects attend screening visits (`isScreening: true` / `dayOffset < 0`) only; dropouts stop attending visits after their dropout timepoint.
- **Rule applicability & inheritance:**
  - Visit rules (`scheduleRules[]`) and collection rules (`collections[]`) can specify `includeArmIds`, `excludeArmIds`, `includeCohortIds`, or `excludeCohortIds`.
  - Collections inherit their parent visit's applicability and narrow it further if they declare their own filters.
  - Shared visits and collections apply **once per eligible participant**—they are never duplicated across arms.
- **Unresolved rules & conflicts (`unresolvedRules`):**
  - Contradictory source statements, unsupported conditional logic (e.g., biomarker-triggered draws), or empty/overlapping include-exclude filters are recorded in `unresolvedRules` with source page citations.
  - **Fail-closed default:** Trusted forecasts block whenever `unresolvedRules` is non-empty.
  - **Exploratory mode (`allowUnresolvedExploratory: true`):** Users may explicitly run an exploratory forecast with unresolved rules **excluded** (never silently defaulted to "all participants").

---

## 3. Forecast Aggregation & Monte Carlo Lineage

- **Additive reconciliation:** For additive metrics (primary tubes, aliquots, destination items, shipments), the combined study total equals the sum of the mutually exclusive arm totals. Cohort views slice eligible participants without double-counting shared upstream tubes.
- **Physical parent-to-aliquot lineage:** A split parent tube remains one physical primary tube at collection and inbound transit, then branches into child aliquots at central processing. Each tube and child aliquot retains `armId` and optional `cohortId` metadata.
- **Shipment-level loss correlation:** Samples are batched into weekly shipments by `(site, destination, week)`. Transit loss is drawn once per shipment, so all items in a lost shipment fail together regardless of arm or cohort.
- **Aggregate percentiles:** P10, P50 (median), and P90 are computed independently from each metric's combined per-iteration distribution. **Never sum arm-level percentiles** to estimate a combined percentile.

---

## 4. Schema Migration (`schemaVersion: 1` → `schemaVersion: 2`)

- **Full backward compatibility:** Existing `schemaVersion: 1` JSON files continue to parse, validate, forecast, and simulate without modification.
- **In-memory normalization:** `parseStudy()` accepts both `schemaVersion: 1` and `schemaVersion: 2`. `normalizeParsedStudyToV2()` maps a parsed v1 study in memory to a single implicit arm (`id: "all"`, `name: "All participants"`) without rewriting the user's file.
- **No-regression guarantee:** Running `AURORA-301` (`schemaVersion: 1`) directly vs. via `normalizeParsedStudyToV2()` produces identical forecast totals, weekly series, shipments, and seeded Monte Carlo distributions (verified in `src/engine/__tests__/multiArmRegression.test.ts`).
- **Authoring v2 directly:** Multi-arm studies use `schemaVersion: 2` with `populations` (`arms`, `cohorts`, `allocations`), `scheduleRules`, and `unresolvedRules`.

---

## 5. Known Limitations

- **No crossover or adaptive re-randomization:** Each participant remains in their assigned arm for the duration of the simulated study.
- **No dynamic protocol-permitted recollection:** Lost samples are not automatically redrawn (proposed for future work under M9-4).
- **No regulated audit trail or persistence:** Kit Forecast is stateless with respect to study data; edits and AI extractions live only in browser memory.
- **AI extraction boundaries:** Multi-arm lab manuals with complex prose conditions may emit `unresolvedRules` requiring manual review and resolution in the Review & Correct screen before a trusted forecast can run.
