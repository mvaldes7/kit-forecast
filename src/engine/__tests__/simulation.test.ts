import { describe, expect, it } from "vitest";
import fictionalStudy from "../../study/fictionalStudy.json";
import { parseStudy } from "../../study/parseStudy";
import type { LossAssumptions, StudyPlan } from "../../study/types";
import { buildForecast } from "../forecast";
import { runMonteCarloSimulation } from "../simulation";

function getBundledStudy(): StudyPlan {
  const parsed = parseStudy(fictionalStudy);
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
});
