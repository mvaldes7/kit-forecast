# ADR 0001: StudyPlan v2 population taxonomy

Status: Accepted (M8-1); parser landed (M8-2)
Date: 2026-12-28
Related: `docs/requirements/multi-arm-cohort-forecasting.md`, `ROADMAP.md` M8-1–M8-3, `src/study/schemaV2.ts`, `src/study/parseStudy.ts`, `src/study/extraction.ts`, `server/gemini.ts`

This ADR defines the StudyPlan v2 data model. `parseStudy()` accepts `schemaVersion: 1` and authored `schemaVersion: 2`. Extraction (M8-3) may return a schemaVersion 2 draft. Forecast, Review, and simulation still consume StudyPlan v1 via `asStudyPlanV1()`.

## 1. Context

Schema version 1 is a single-population schedule: one `defaultEnrollment`, a flat `visits[]`, and no arm, cohort, or applicability fields. Flattening a multi-arm lab manual into that shape overstates shared collections and cannot represent arm-only visits.

M8 needs one study plan and one projection that can answer both total demand and demand by arm/cohort, without duplicating physical samples.

## 2. Decisions

### 2.1 Dimensions

| Term | Meaning in v2 | Cardinality per participant |
|---|---|---|
| **Arm** | Mutually exclusive treatment / regimen assignment | Exactly one |
| **Cohort** | Protocol-defined group (dose, expansion, biomarker stratum). Nested under one arm when `armId` is set; study-wide when `armId` is omitted | At most one |
| **Stratum / phase / period** | Not first-class entities | Out of scope; extraction flags them unresolved |

Do not treat "arm", "cohort", "dose level", and "study phase" as interchangeable. Do not use "AMD" as a domain term.

A participant is never counted twice because they have both an arm and a cohort label. Combined additive totals are the sum of mutually exclusive participant-level events.

Independent overlapping cohort dimensions beyond one optional cohort per person are out of scope. Extraction must leave those statements unresolved rather than invent a second dimension.

### 2.2 Assignment over time

Initial v2 rejects crossover, treatment switching, response-adaptive allocation, and time-varying membership. There is no `assignmentChanges` field. Protocol language that implies reassignment becomes an unresolved rule (`crossover_or_adaptive`).

### 2.3 Catalog, allocations, and enrollment

`StudyPlanV2.populations` holds:

- `arms[]` — stable `id`, display `name`, optional `description`
- `cohorts[]` — stable `id`, display `name`, optional `description`, optional `armId` (must reference an arm when set)
- `allocations[]` — how enrolled subjects are split across (arm, optional cohort)

`defaultEnrollment` remains the study-wide envelope (subject count, site count, start date, duration, screening failure, dropout). Allocation rows may override `enrollmentWeeks`, `screeningFailureRate`, `dropoutRate`, and optional `siteIds` when the protocol supplies them. Omitted overrides inherit `defaultEnrollment`. Never infer equal allocation, equal rates, or 1:1 randomization.

Allocation mode is study-wide: every row is `counts` or every row is `proportions`. Mixing modes is invalid.

- **Counts:** `subjectCount` on each row; the sum must equal `defaultEnrollment.subjectCount`.
- **Proportions:** `proportion` in `[0, 1]` on each row; the sum must equal `1` within `1e-9`. Integer subject counts use Hamilton largest-remainder: floor each `proportion * total`, then give leftover subjects to the largest fractional parts, breaking ties by allocation array order.

Site catalogs are not introduced in v2. `siteIds`, when present, are opaque labels for a later engine; omitted means the current anonymous `siteCount` split.

### 2.4 Schedule rules (shared vs scoped)

v2 does **not** copy a full visit array per arm. Visits and collections are schedule rules with stable IDs and optional applicability.

- One `ScheduleRule` per protocol visit (`visitId` unique among schedule rules).
- Visit-level `applicability` omitted (or `{}`) means every defined population attends.
- Each collection has its own `ruleId` and optional `applicability`. Omitted collection applicability inherits the parent visit rule.
- An arm may share a visit and add a tube by scoping only that collection.
- A cohort-only visit sets visit-level `includeCohortIds`.
- Cohort-specific timing uses a distinct `visitId` (same display `visitName` allowed). Do not give one `visitId` two day offsets.

Rule IDs are stable across reorder, review, and extraction citations. They are not array indexes.

### 2.5 Applicability predicates

Applicability is a constrained allow-list / deny-list, not an executable expression:

```ts
interface RuleApplicability {
  includeArmIds?: string[];
  excludeArmIds?: string[];
  includeCohortIds?: string[];
  excludeCohortIds?: string[];
}
```

- Omitted object, empty object, or omitted field: no restriction on that dimension (shared).
- Empty `include*Ids` array: **invalid / unresolved**. It does not mean "nobody" and must not default to "everybody".
- A participant matches when every specified dimension matches (AND). `includeArmIds` requires the participant's arm; `excludeArmIds` forbids it. Cohort lists match the participant's optional cohort; a participant with no cohort does not match `includeCohortIds` and is not removed by `excludeCohortIds`.
- Include and exclude of the same ID, unknown IDs, overlapping schedule rules that would generate the same visit+tube twice for one participant, and includeCohortIds for a nested cohort whose parent arm is missing from includeArmIds or listed in excludeArmIds, are unresolved.
- Unsupported free-text conditions are never stored as applicability. They go in `unresolvedRules`.

Unresolved rules stay visible and are excluded from a trusted projection. They must not be rewritten as shared.

### 2.6 Lineage, loss, and statistics (schema implications)

v2 does not change tube-to-aliquot lineage or shipment-level transit loss. Population membership is metadata on generated entities (engine: M8-5 / M8-6). Arm labels must not create a second physical parent tube.

Loss assumptions stay study-global plus optional per-`tubeCode` overrides already in v1. Arm-specific loss rates are not in v2.

Aggregate P10/P50/P90 are computed from per-iteration combined counts. The schema does not store pre-summed percentile fields per arm.

### 2.7 Deterministic random streams

v1 studies keep today's entity ID scheme. Mapping v1 to an in-memory v2 view must not change those IDs, so AURORA-301 outputs stay identical when the engine still runs on `StudyPlan` v1.

v2-authored studies (M8-2+) may include arm/cohort in participant assignment keys only for new plans. Do not change v1 ID format as a side effect of loading.

## 3. v1 → v2 migration

On-disk `schemaVersion: 1` files stay v1. `parseStudy()` does not upgrade them. An in-memory mapping (`mapStudyPlanV1ToV2`) is defined so later engine work can consume one shape:

| v1 | v2 |
|---|---|
| `schemaVersion: 1` | In-memory `schemaVersion: 2` view only |
| (no arms) | One arm `id: "all"`, name `"All participants"` |
| (no cohorts) | `cohorts: []` |
| `defaultEnrollment.subjectCount` | One `counts` allocation onto arm `all` |
| `visits[i]` | `scheduleRules[i]` with `ruleId = "visit:{visit.id}"` and no applicability |
| `visits[i].collections[j]` | Collection `ruleId = "visit:{visit.id}:collection:{j}:{tubeCode}"`, no applicability |
| (none) | `unresolvedRules: []` |

Reserved arm id `all` is forbidden in authored v2 JSON (M8-2). v1 files serialize back as schemaVersion 1; loading never rewrites the file.

## 4. Out of scope for this ADR / M8-1

- Parsing or validating authored v2 JSON — landed in M8-2 (`parseStudy`, `asStudyPlanV1`, `normalizeParsedStudyToV2`)
- Extraction prompt and output normalization — landed in M8-3 (`server/gemini.ts`, `normalizeExtractionPayload`)
- Review UI, engine, charts — M8-4–M8-8
- Adaptive randomization, event-triggered collections, recollection, CTMS integrations, real patient data

## 5. Consequences

- Types live in `src/study/schemaV2.ts`. Runtime `StudyPlan` in `types.ts` stays `schemaVersion: 1`.
- M8-2 validates unique IDs, reserved `all`, allocation totals, nested cohort `armId`, applicability issues, and unique `visitId`. Catalog/allocation integrity fails parse; empty include, unknown applicability IDs, include/exclude overlap, nested-cohort/arm contradictions, and overlapping visit+tube rules are stored on `unresolvedRules`.
- M8-3 extraction may emit schemaVersion 2 drafts. `normalizeExtractionPayload` keeps v2 `studyDraft`, surfaces `unresolvedRules` as flags/citations, and leaves `validStudy` null. Unknown applicability is never rewritten as shared. Unresolved-rule citations require an excerpt; `page` is optional so Word/plain-text extractions can omit it.
- AURORA-301 and other v1 fixtures remain the compatibility baseline.
