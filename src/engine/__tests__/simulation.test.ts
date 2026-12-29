import { describe, expect, it } from "vitest";
import fictionalStudy from "../../study/fictionalStudy.json";
import { asStudyPlanV1, parseStudy } from "../../study/parseStudy";
import type { LossAssumptions, StudyPlan } from "../../study/types";
import { buildForecast } from "../forecast";
import { runMonteCarloSimulation } from "../simulation";

function getBundledStudy(): StudyPlan {
  const parsed = asStudyPlanV1(parseStudy(fictionalStudy));
  if (!parsed.ok) throw new Error("Bundled study failed validation");
  return parsed.study;
}

describe("runMonteCarloSimulation", () => {
  it("is deterministic for the same seed", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const runA = runMonteCarloSimulation(study, forecast, study.defaultAssumptions);
    const runB = runMonteCarloSimulation(study, forecast, study.defaultAssumptions);

    expect(runA.usableDestinationItems).toEqual(runB.usableDestinationItems);
    expect(runA.byDestination).toEqual(runB.byDestination);
    expect(runA.representativeTrace.tubes.length).toBe(runB.representativeTrace.tubes.length);
  });

  it("delivers 100% of planned tubes and destination items when all loss probabilities are 0", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 12,
      siteCount: 3,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const zeroLoss: LossAssumptions = {
      seed: 100,
      iterations: 40,
      missedCollection: 0,
      improperStorage: 0,
      transitLoss: 0,
      destruction: 0,
      stabilityExpiry: 0,
      siteHoldHours: 0,
      inboundTransitHours: 0,
      processingHours: 0,
      outboundTransitHours: 0,
    };

    const sim = runMonteCarloSimulation(study, forecast, zeroLoss);
    expect(sim.tubesCollected.p50).toBe(forecast.totalPrimaryTubes);
    expect(sim.usableDestinationItems.p10).toBe(forecast.totalDestinationItems);
    expect(sim.usableDestinationItems.p50).toBe(forecast.totalDestinationItems);
    expect(sim.usableDestinationItems.p90).toBe(forecast.totalDestinationItems);
    expect(sim.preSplitCascadeLostItems.p50).toBe(0);
    expect(sim.postSplitLostItems.p50).toBe(0);
  });

  it("cascades a 100% pre-split failure to all downstream aliquots", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 10,
      siteCount: 2,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const allMissed: LossAssumptions = {
      seed: 7,
      iterations: 25,
      missedCollection: 1,
      improperStorage: 0,
      transitLoss: 0,
      destruction: 0,
      stabilityExpiry: 0,
      siteHoldHours: 0,
      inboundTransitHours: 0,
      processingHours: 0,
      outboundTransitHours: 0,
    };

    const sim = runMonteCarloSimulation(study, forecast, allMissed);
    expect(sim.tubesCollected.p50).toBe(0);
    expect(sim.usableDestinationItems.p50).toBe(0);
    expect(sim.preSplitCascadeLostItems.p50).toBe(forecast.totalDestinationItems);
    expect(sim.postSplitLostItems.p50).toBe(0);
    for (const tube of sim.representativeTrace.tubes) {
      expect(tube.status).toBe("lost_pre_split");
      for (const child of tube.childItems) {
        expect(child.status).toBe("lost_pre_split_cascade");
      }
    }
  });

  it("isolates post-split aliquot losses while preserving exact conservation and ordered percentiles", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 24,
      siteCount: 4,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, {
      ...study.defaultAssumptions,
      iterations: 80,
      improperStorage: 0.08,
      destruction: 0.08,
    });

    // Percentile ordering
    expect(sim.usableDestinationItems.p10).toBeLessThanOrEqual(sim.usableDestinationItems.p50);
    expect(sim.usableDestinationItems.p50).toBeLessThanOrEqual(sim.usableDestinationItems.p90);

    // Exact conservation on representative trace: every child item is usable, pre-split cascade lost, or post-split lost
    let usable = 0;
    let preCascade = 0;
    let postLost = 0;
    let foundPartialSplitTube = false;

    for (const tube of sim.representativeTrace.tubes) {
      if (tube.status === "partial_aliquot_loss") {
        const hasUsable = tube.childItems.some((c) => c.status === "usable");
        const hasPostLost = tube.childItems.some((c) => c.status === "lost_post_split");
        if (hasUsable && hasPostLost) {
          foundPartialSplitTube = true;
        }
      }
      for (const child of tube.childItems) {
        if (child.status === "usable") usable++;
        else if (child.status === "lost_pre_split_cascade") preCascade++;
        else if (child.status === "lost_post_split") postLost++;
      }
    }

    expect(usable + preCascade + postLost).toBe(forecast.totalDestinationItems);
    expect(foundPartialSplitTube).toBe(true);

    // Shipment-level transit loss: any shipment flagged lostInTransit must deliver 0 items
    for (const shp of sim.representativeTrace.shipments) {
      if (shp.lostInTransit) {
        expect(shp.deliveredItems).toBe(0);
      } else {
        expect(shp.deliveredItems).toBe(shp.dispatchedItems);
      }
    }
  });

  it("expires samples when realized dwell exceeds study stability hours even with other losses at 0", () => {
    const base = getBundledStudy();
    const study: StudyPlan = {
      ...base,
      visits: [
        {
          id: "SCR",
          name: "Screening",
          dayOffset: -1,
          isScreening: true,
          collections: [
            {
              tubeCode: base.tubeTypes[0].code,
              tubesPerVisit: 1,
              storageCondition: "refrigerated",
              stabilityHours: 1,
              routing: { mode: "direct", destinationId: base.destinations[0].id },
            },
          ],
        },
      ],
    };
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 6,
      siteCount: 2,
      enrollmentWeeks: 1,
      screeningFailureRate: 0,
      dropoutRate: 0,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const longDwell: LossAssumptions = {
      seed: 11,
      iterations: 20,
      missedCollection: 0,
      improperStorage: 0,
      transitLoss: 0,
      destruction: 0,
      stabilityExpiry: 0,
      siteHoldHours: 12,
      inboundTransitHours: 12,
      processingHours: 0,
      outboundTransitHours: 0,
    };

    const sim = runMonteCarloSimulation(study, forecast, longDwell);
    expect(sim.usableDestinationItems.p50).toBe(0);
    expect(sim.failureBreakdown.stabilityExpiry.p50).toBe(forecast.totalDestinationItems);

    const expired = sim.representativeTrace.tubes.filter(
      (t) => t.preSplitLossStage === "stability_expired_pre_split"
    );
    expect(expired.length).toBe(forecast.totalPrimaryTubes);
    for (const tube of expired) {
      expect(tube.inboundDwellHours).not.toBeNull();
      if (tube.inboundDwellHours !== null) {
        expect(tube.inboundDwellHours).toBeGreaterThan(tube.stabilityHours);
      }
    }
  });

  it("does not use the leftover stabilityExpiry probability when dwell fits the window", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 8,
      siteCount: 2,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, {
      seed: 99,
      iterations: 25,
      missedCollection: 0,
      improperStorage: 0,
      transitLoss: 0,
      destruction: 0,
      stabilityExpiry: 1,
      siteHoldHours: 0,
      inboundTransitHours: 0,
      processingHours: 0,
      outboundTransitHours: 0,
    });

    expect(sim.usableDestinationItems.p50).toBe(forecast.totalDestinationItems);
    expect(sim.failureBreakdown.stabilityExpiry.p50).toBe(0);
  });

  it("keeps bundled-seed results identical when tube-code overrides are omitted or empty", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, study.defaultEnrollment);
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const baseline = runMonteCarloSimulation(study, forecast, study.defaultAssumptions);
    const emptyOverrides = runMonteCarloSimulation(study, forecast, {
      ...study.defaultAssumptions,
      tubeLossOverrides: {},
    });

    expect(emptyOverrides.usableDestinationItems).toEqual(baseline.usableDestinationItems);
    expect(emptyOverrides.byDestination).toEqual(baseline.byDestination);
    expect(emptyOverrides.byTubeCode).toEqual(baseline.byTubeCode);
    expect(emptyOverrides.failureBreakdown).toEqual(baseline.failureBreakdown);
  });

  it("applies a missed-collection override to one tube code, including split aliquots", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 16,
      siteCount: 2,
      screeningFailureRate: 0,
      dropoutRate: 0,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const splitTube = forecast.primaryTubes.find((t) => t.routingMode === "split");
    expect(splitTube).toBeDefined();
    if (!splitTube) return;
    const targetCode = splitTube.tubeCode;
    const otherCodes = study.tubeTypes.map((t) => t.code).filter((code) => code !== targetCode);

    const zeroExceptTarget: LossAssumptions = {
      seed: 21,
      iterations: 30,
      missedCollection: 0,
      improperStorage: 0,
      transitLoss: 0,
      destruction: 0,
      stabilityExpiry: 0,
      siteHoldHours: 0,
      inboundTransitHours: 0,
      processingHours: 0,
      outboundTransitHours: 0,
      tubeLossOverrides: {
        [targetCode]: { missedCollection: 1 },
      },
    };

    const sim = runMonteCarloSimulation(study, forecast, zeroExceptTarget);
    const targetRow = sim.byTubeCode.find((row) => row.tubeCode === targetCode);
    expect(targetRow).toBeDefined();
    expect(targetRow?.usable.p50).toBe(0);
    expect(targetRow?.plannedItems).toBeGreaterThan(0);

    for (const code of otherCodes) {
      const row = sim.byTubeCode.find((r) => r.tubeCode === code);
      if (!row || row.plannedItems === 0) continue;
      expect(row.usable.p50).toBe(row.plannedItems);
    }

    const tracedTarget = sim.representativeTrace.tubes.filter((t) => t.tubeCode === targetCode);
    expect(tracedTarget.length).toBeGreaterThan(0);
    for (const tube of tracedTarget) {
      expect(tube.status).toBe("lost_pre_split");
      expect(tube.preSplitLossStage).toBe("missed_collection");
      for (const child of tube.childItems) {
        expect(child.status).toBe("lost_pre_split_cascade");
      }
    }
  });

  it("keeps transit loss shipment-level when tube-code overrides are present", () => {
    const study = getBundledStudy();
    const forecast = buildForecast(study, {
      ...study.defaultEnrollment,
      subjectCount: 12,
      siteCount: 2,
    });
    expect(forecast.ok).toBe(true);
    if (!forecast.ok) return;

    const sim = runMonteCarloSimulation(study, forecast, {
      ...study.defaultAssumptions,
      iterations: 40,
      missedCollection: 0,
      improperStorage: 0,
      destruction: 0,
      transitLoss: 1,
      siteHoldHours: 0,
      inboundTransitHours: 0,
      processingHours: 0,
      outboundTransitHours: 0,
      tubeLossOverrides: {
        "PAX-2.5ML": { missedCollection: 0.5, destruction: 0.5 },
      },
    });

    expect(sim.usableDestinationItems.p50).toBe(0);
    for (const shp of sim.representativeTrace.shipments) {
      if (shp.dispatchedItems > 0) {
        expect(shp.lostInTransit).toBe(true);
        expect(shp.deliveredItems).toBe(0);
      }
    }
  });
});
