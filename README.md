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
