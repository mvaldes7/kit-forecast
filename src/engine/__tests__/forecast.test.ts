import { describe, expect, it } from "vitest";
import type { StudyPlan } from "../../study/types";
import { buildForecast } from "../forecast";

const tinyStudy: StudyPlan = {
  schemaVersion: 1,
  studyCode: "TINY-01",
  title: "Hand-calculated verification study",
  isFictional: true,
  description: "Minimal study for deterministic forecast verification.",
  centralLabName: "Central Hub",
  destinations: [
    { id: "lab-a", name: "Lab A", shortName: "Lab A", role: "Safety", location: "City A" },
    { id: "lab-b", name: "Lab B", shortName: "Lab B", role: "PK", location: "City B" },
    { id: "lab-c", name: "Lab C", shortName: "Lab C", role: "Archive", location: "City C" },
  ],
  tubeTypes: [
    {
      code: "T-SPLIT",
      label: "Split tube",
      volumeMl: 6,
      matrix: "Plasma",
      defaultStorage: "frozen_20",
      defaultStabilityHours: 168,
    },
    {
      code: "T-DIRECT",
      label: "Direct tube",
      volumeMl: 4,
      matrix: "Whole blood",
      defaultStorage: "refrigerated",
      defaultStabilityHours: 48,
    },
  ],
  visits: [
    {
      id: "SCR",
      name: "Screening",
      dayOffset: -7,
      isScreening: true,
      collections: [
        {
          tubeCode: "T-DIRECT",
          tubesPerVisit: 1,
          storageCondition: "refrigerated",
          stabilityHours: 48,
          routing: { mode: "direct", destinationId: "lab-a" },
        },
      ],
    },
    {
      id: "D1",
      name: "Day 1",
      dayOffset: 0,
      isScreening: false,
      collections: [
        {
          tubeCode: "T-SPLIT",
          tubesPerVisit: 1,
          storageCondition: "frozen_20",
          stabilityHours: 168,
          routing: {
            mode: "split",
            aliquots: [
              { id: "a1", label: "Aliquot A", destinationId: "lab-a" },
              { id: "a2", label: "Aliquot B", destinationId: "lab-b" },
              { id: "a3", label: "Aliquot C", destinationId: "lab-c" },
            ],
          },
        },
      ],
    },
    {
      id: "D14",
      name: "Day 14",
      dayOffset: 14,
      isScreening: false,
      collections: [
        {
          tubeCode: "T-DIRECT",
          tubesPerVisit: 1,
          storageCondition: "refrigerated",
          stabilityHours: 48,
          routing: { mode: "direct", destinationId: "lab-b" },
        },
      ],
    },
  ],
  defaultEnrollment: {
    subjectCount: 4,
    siteCount: 2,
    startDate: "2027-03-08", // Monday in UTC right around US DST transition
    enrollmentWeeks: 1,
    screeningFailureRate: 0,
    dropoutRate: 0,
  },
  defaultAssumptions: {
    seed: 42,
    iterations: 50,
    missedCollection: 0,
    improperStorage: 0,
    transitLoss: 0,
    destruction: 0,
    stabilityExpiry: 0,
    siteHoldHours: 0,
    inboundTransitHours: 0,
    processingHours: 0,
    outboundTransitHours: 0,
  },
};

describe("buildForecast", () => {
  it("counts split tubes once as primary collections and N times as destination items", () => {
    const res = buildForecast(tinyStudy, tinyStudy.defaultEnrollment);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 4 subjects * 3 visits * 1 tube = 12 primary tubes total
    expect(res.totalPrimaryTubes).toBe(12);
    expect(res.totalsByTubeCode["T-DIRECT"]).toBe(8); // SCR + D14
    expect(res.totalsByTubeCode["T-SPLIT"]).toBe(4); // D1 only

    // 4 split tubes * 3 aliquots = 12 aliquots; plus 8 direct whole tubes = 20 destination items
    expect(res.totalAliquotsCreated).toBe(12);
    expect(res.totalDestinationItems).toBe(20);
    expect(res.totalsByDestination["lab-a"]).toBe(8); // 4 SCR direct + 4 D1 aliquot
    expect(res.totalsByDestination["lab-b"]).toBe(8); // 4 D1 aliquot + 4 D14 direct
    expect(res.totalsByDestination["lab-c"]).toBe(4); // 4 D1 aliquot

    // Even site split: 2 sites -> 6 primary tubes per site
    expect(res.totalsBySite["Site 01"]).toBe(6);
    expect(res.totalsBySite["Site 02"]).toBe(6);

    // Negative screening offset (-7 days from 2027-03-08) starts on 2027-03-01 UTC
    expect(res.firstWeekStartDate).toBe("2027-03-01");
  });

  it("adds screen-failed subjects to screening visits only and drops later visits for dropouts", () => {
    const res = buildForecast(tinyStudy, {
      ...tinyStudy.defaultEnrollment,
      subjectCount: 4,
      screeningFailureRate: 0.5, // adds 4 screen-failed subjects -> +4 SCR tubes only
      dropoutRate: 0.5, // 2 of 4 enrolled subjects drop out before D14 -> -2 D14 tubes
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.screenFailedSubjectCount).toBe(4);
    expect(res.dropoutSubjectCount).toBe(2);
    // Primary tubes: 8 SCR + 4 D1 + 2 D14 = 14
    expect(res.totalPrimaryTubes).toBe(14);
    // Destination items: 8 SCR (lab-a) + 12 D1 (4 each) + 2 D14 (lab-b) = 22
    expect(res.totalDestinationItems).toBe(22);
    expect(res.totalsByDestination["lab-a"]).toBe(12);
    expect(res.totalsByDestination["lab-b"]).toBe(6);
    expect(res.totalsByDestination["lab-c"]).toBe(4);
  });
});
