# Requirements: multi-arm and multi-cohort forecasting

Status: M8-1 schema ADR and TypeScript types landed; M8-2 `parseStudy` accepts authored schemaVersion 2; M8-3 extraction prompt and `normalizeExtractionPayload` accept v2 populations, schedule branches, and unresolved applicability. Review UI, engine, and charts are not implemented.
Related: `docs/scope.md` §10; `ROADMAP.md` M8; schema ADR `docs/adrs/0001-studyplan-v2-populations.md`.

## 1. Problem and outcome

Kit Forecast currently models one enrollment population against one flat visit schedule. A multi-arm, umbrella, platform, dose-escalation, or expansion study may share some visits and specimen collections while requiring different visits, tubes, aliquot routes, timing, or enrollment assumptions for other participant groups. Flattening those rules into one schedule overstates demand and can send the wrong forecast to labs.

The desired outcome is one study plan and one reproducible projection that can answer both:
- What is the total sample/logistics demand across the study?
- How does demand differ by treatment arm, cohort, site, week, tube code, and destination?

This is logistics forecasting only. It does not model treatment efficacy, clinical endpoints, or clinical decision-making.

## 2. Terminology and domain rules

Do not use "AMD" as an internal domain term unless the product owner explicitly defines it. This requirements set uses **arm** for treatment assignment and **cohort** for a protocol-defined group. Also distinguish:
- **Arm:** treatment/regimen assignment, usually mutually exclusive at a given time.
- **Cohort:** enrollment or analysis grouping (e.g. dose level, expansion group); may be nested within an arm or overlap another dimension.
- **Stratum:** a randomization or balancing category; not necessarily a separate schedule.
- **Phase/period:** a temporal stage of the study; not necessarily a participant group.

A participant must not be counted twice merely because they have both an arm and a cohort label. The data model should represent participant populations and membership dimensions explicitly.

## 3. Functional requirements

### FR-1 Population definitions
- Define stable IDs, display names, descriptions, and type for arms and cohorts.
- Define the supported relationship between arms and cohorts (e.g. cohort belongs to arm, or independent classification dimension).
- Validate unique IDs and references.
- Represent the target enrollment for the whole study and/or per population, with a documented reconciliation rule.
- Support explicit allocation counts or proportions. Do not silently assume 1:1 allocation. Validate proportions and totals; surface rounding remainder policy.
- Support site-level enrollment allocation or site activation only when explicitly configured.

### FR-2 Rule applicability
- Visits and individual collection line items can be shared or scoped to explicit populations.
- A rule with no population restriction is shared across the explicitly defined eligible population, not duplicated once per arm.
- Support a constrained, typed applicability expression (initially allow-list / deny-list of arm and cohort IDs). Avoid arbitrary executable expressions.
- Preserve rule IDs so extraction citations and reviewer decisions remain attached after edits/reordering.
- Support visit-level and collection-level scope separately; an arm may share a visit but require an additional tube, or share a tube at a visit while another arm has an extra collection.
- Unknown, contradictory, overlapping, or unsupported applicability must remain unresolved and visible. It must not default to universal applicability.

### FR-3 Enrollment and schedule generation
- Assign simulated participants to populations using explicit counts/proportions and deterministic allocation.
- Generate visits only when applicable to the participant's population.
- Support arm-specific enrollment pacing, site activation, screening failure, and dropout assumptions when provided.
- Shared visits and collections are generated once per eligible participant.
- Support cohort-specific day offsets and visit schedules without changing the global visit timing for other groups.
- Define handling for participants who change arm/cohort over time as a separate future requirement; initial implementation may reject or flag crossover/adaptive reassignment rather than approximate it.

### FR-4 Specimen and logistics lineage
- Carry arm/cohort membership as metadata from subject/visit through original tube, aliquot, shipment, loss, and destination receipt.
- Do not duplicate the original tube when it splits. Shared source collections remain one physical collection with downstream children.
- Preserve current loss semantics: parent-tube failures affect all children; aliquot failures affect only that aliquot; shipment-level loss affects every item in the shipment.
- Permit future arm-specific loss assumptions only if a clear physical rationale and user-entered evidence exist. Initial release should retain current global and tube-code defaults unless explicitly scoped.
- Maintain stability-window checks and routing independently of population labels.

### FR-5 Combined and subgroup statistics
- Produce totals across all populations and breakdowns by arm, cohort, site, week, tube code, and destination.
- For additive counts, combined totals equal the sum of mutually exclusive participant-level events.
- For probabilistic results, aggregate per-iteration results across populations first, then calculate P10/P50/P90. Never sum arm-level percentile values.
- Explain denominator and metric meaning (planned tubes, collected tubes, shipments, usable destination receipts, etc.).
- Ensure filters and drilldowns reconcile to the combined view.

### FR-6 Review and extraction
- Extract arm/cohort definitions, allocation, visit applicability, collection applicability, and schedule branches from PDF, DOCX, and text.
- Every extracted rule must retain page/source citation and confidence/uncertainty state supported by the current extraction contract.
- Review UI must display population applicability next to each visit and collection.
- Surface missing allocation, conflicting statements, rules that could not be parsed, and cohort/arm terminology ambiguity.
- Do not enable a trusted simulation while required population definitions or material applicability conflicts remain unresolved. If an exploratory projection is permitted, label excluded rules and assumptions prominently.

### FR-7 Visualization
- Combined demand chart: default stacked weekly bars by arm with a clearly visible total; allow switching to total-only and arm-overlay modes.
- Arm comparison: aligned small multiples or line series with shared axes and common date buckets.
- Cohort drilldown: filter or facet by cohort without double-counting overlapping dimensions.
- Schedule swimlane: common visits shown once as shared; conditional visits shown in arm/cohort lanes with clear branch labels.
- Sample flow: shared upstream collection node(s) shown once, then branch to aliquots/destinations; labels retain arm/cohort scope. Flow width means count or volume and is identified.
- All charts distinguish planned collection, simulated collection, and usable receipt. Include accessible table equivalents, legends, empty states, and visible filter state.

## 4. Proposed data model (conceptual, not final TypeScript)

Prefer stable rule-level scope over embedding a single `armId` field everywhere. A collection can be shared across multiple arms, and a cohort may be a separate dimension. Exact schema is an ADR deliverable.

```ts
type PopulationDimension = "arm" | "cohort";

interface ArmSpec {
  id: string;
  name: string;
  description?: string;
}

interface CohortSpec {
  id: string;
  name: string;
  description?: string;
  armIds?: string[]; // only if cohorts are nested within arms
}

interface PopulationAllocation {
  armId: string;
  targetSubjects?: number;
  proportion?: number;
  siteIds?: string[];
  enrollmentWeeks?: number;
}

interface RuleApplicability {
  includeArmIds?: string[];
  excludeArmIds?: string[];
  includeCohortIds?: string[];
  excludeCohortIds?: string[];
  // Omitted scope means shared; unresolved conditions are not representable
  // as an empty array or silently treated as shared.
}

interface ScopedVisitRule {
  ruleId: string;
  visit: VisitSpec;
  applicability?: RuleApplicability;
}
```

The example is illustrative only. The accepted schema is `docs/adrs/0001-studyplan-v2-populations.md` and `src/study/schemaV2.ts`, covering:
- whether cohorts are nested or orthogonal to arms;
- whether allocations are fixed counts or stochastic proportions;
- whether subjects may change assignment over time;
- how shared rules and overlapping inclusion/exclusion predicates resolve;
- how v1 single-population plans normalize and serialize;
- how deterministic random streams remain stable across schema versions.

A normalized participant-population model plus stable schedule-rule IDs may be safer than copying full visit arrays per arm.

## 5. Graph and UX recommendation

The primary graph should answer "how many samples will all arms need?" at a glance, while allowing arm comparisons.

Recommended default:
1. Weekly stacked columns, one segment per arm, total label/line on top.
2. A mode toggle: **Total**, **Stacked by arm**, **Compare arms**.
3. Filters for cohort, site, tube code, and destination.
4. Hover/click drilldown to the visit/collection rules contributing to a bar.
5. A companion schedule swimlane for *why* arms differ.
6. A separate Sankey/flow view for *where* specimens go after collection.

Avoid plotting P10/P50/P90 as if independent arm percentiles add to a valid total. For the aggregate band, compute the combined outcome per Monte Carlo iteration and derive the percentiles from those combined observations.

## 6. Non-functional and quality requirements

- Backward compatibility: existing schemaVersion 1 studies parse and simulate with unchanged behavior and regression snapshots.
- Determinism: same seed, schema, inputs, and simulator version produce reproducible outputs.
- Performance: establish a baseline for existing iteration counts and participant caps before adding population dimensions; define a target before implementation.
- Explainability: every material rule can be traced to source page or user edit and its review status.
- Accessibility: charts have text/table alternatives, keyboard-operable filters, and non-color-only population labels.
- Safety: no real patient identifiers or confidential documents in fixtures; no clinical recommendations or claims of validation.
- Privacy/security: integrations, persisted study content, audit histories, or non-synthetic uploads require a separate threat model and explicit approval.

## 7. Acceptance test scenarios

1. **Single-arm compatibility:** v1 AURORA-301 produces the same outputs under the same seed and assumptions.
2. **Shared baseline:** two arms with 100 participants each and one shared baseline collection produce 200 baseline tubes, not 400.
3. **Arm-only PK:** only Arm A receives a PK collection; Arm B contributes zero PK tubes.
4. **Unequal allocation:** 2:1 allocation produces the configured arm counts and the documented rounding behavior.
5. **Cohort-only visit:** a cohort-specific visit is generated only for cohort members.
6. **Visit shared, collection scoped:** both arms attend the visit; only one arm receives the extra tube.
7. **Aliquot lineage:** one shared parent tube split to two destinations remains one parent with two children and correct population metadata.
8. **Shipment correlation:** a lost shipment fails all items in that shipment across relevant populations; no item is independently marked received.
9. **Aggregate percentiles:** aggregate P10/P50/P90 are derived from per-iteration combined counts and are not computed by summing arm percentiles.
10. **Conflict handling:** contradictory source statements about applicability block trusted projection or remain visibly excluded in an explicitly exploratory run.
11. **Unknown applicability:** unsupported conditional prose is flagged, never treated as "all participants".
12. **Filter reconciliation:** sum of mutually exclusive arm counts equals the combined count for additive metrics; overlapping cohort facets are labeled non-additive where applicable.

## 8. Out of scope for first multi-arm release

- Adaptive randomization, response-adaptive allocation, crossover, treatment switching, and dynamic re-randomization.
- Event-triggered collections (e.g. adverse-event draws) unless explicitly added as a separately validated probability/scenario feature.
- Clinical endpoint or treatment outcome simulation.
- Automatic CTMS/EDC/LIMS integrations.
- Real patient-level data, regulated deployment, or Part 11 compliance claims.
- Automatic recollection unless protocol eligibility and timing are explicitly modeled.

## 9. Delivery sequence

See M8-1 through M8-10 in `ROADMAP.md`. Implement schema and semantics first, then extraction/review, then engine, then graphs. Do not build attractive multi-arm charts over incorrectly flattened data.
