import { describe, expect, it } from "vitest";
import {
  RecommendationEngine,
  SLOT_WINDOWS,
  entryWindow,
  formatMinutes,
  parseTimeToMinutes,
  recommendWindow,
  type PlannedEntry,
} from "@/lib/planner/recommendation";
import { RuleBasedSummaryProvider } from "@/lib/planner/summary/rule-based";

function entry(partial: Partial<PlannedEntry> & { userId: string }): PlannedEntry {
  return {
    officeId: "pune-1",
    locationName: "Pune",
    slot: "flexible",
    ...partial,
  };
}

describe("slot presets", () => {
  it("documents the preset windows", () => {
    expect(SLOT_WINDOWS).toEqual({
      morning: { start: "08:00", end: "12:00" },
      afternoon: { start: "12:00", end: "16:00" },
      evening: { start: "16:00", end: "20:00" },
      night: { start: "20:00", end: "23:59" },
    });
  });

  it("maps a preset slot to its window at full weight", () => {
    expect(entryWindow(entry({ userId: "a", slot: "morning" }))).toMatchObject({
      startMinute: 480,
      endMinute: 720,
      weight: 1,
    });
    expect(entryWindow(entry({ userId: "a", slot: "night" }))).toMatchObject({
      startMinute: 1200,
      endMinute: 1440,
      weight: 1,
    });
  });

  it("gives plans with no time half weight", () => {
    const window = entryWindow(entry({ userId: "a", slot: "flexible" }));
    expect(window.weight).toBe(0.5);
    expect(window.timed).toBe(false);
  });

  it("a custom range beats the slot, and an invalid range falls back to the slot", () => {
    expect(
      entryWindow(entry({ userId: "a", slot: "morning", startTime: "13:00", endTime: "15:00" })),
    ).toMatchObject({ startMinute: 780, endMinute: 900, weight: 1 });
    expect(
      entryWindow(entry({ userId: "a", slot: "morning", startTime: "15:00", endTime: "13:00" })),
    ).toMatchObject({ startMinute: 480, endMinute: 720 });
    expect(
      entryWindow(entry({ userId: "a", slot: "flexible", startTime: "09:00", endTime: null })).weight,
    ).toBe(0.5);
  });
});

describe("time helpers", () => {
  it("parses and formats HH:MM", () => {
    expect(parseTimeToMinutes("09:30")).toBe(570);
    expect(parseTimeToMinutes("24:00")).toBeNull();
    expect(parseTimeToMinutes("9:30")).toBeNull();
    expect(parseTimeToMinutes(undefined)).toBeNull();
    expect(formatMinutes(570)).toBe("09:30");
    expect(formatMinutes(1440)).toBe("23:59");
  });
});

describe("recommendWindow", () => {
  it("returns an empty low-confidence result when there are no plans", () => {
    expect(recommendWindow([])).toEqual({
      bestWindow: null,
      headcount: 0,
      perOffice: [],
      confidence: "low",
    });
  });

  it("finds the overlap of custom ranges", () => {
    const result = recommendWindow([
      entry({ userId: "a", startTime: "09:00", endTime: "13:00" }),
      entry({ userId: "b", startTime: "10:00", endTime: "14:00" }),
      entry({ userId: "c", startTime: "10:00", endTime: "12:00" }),
    ]);
    expect(result.bestWindow).toEqual({ start: "10:00", end: "12:00" });
    expect(result.headcount).toBe(3);
    expect(result.confidence).toBe("high");
  });

  it("buckets in 30-minute steps and rounds a custom range outward", () => {
    const result = recommendWindow([entry({ userId: "a", startTime: "09:15", endTime: "10:10" })]);
    expect(result.bestWindow).toEqual({ start: "09:00", end: "10:30" });
  });

  it("uses slot presets", () => {
    const result = recommendWindow([
      entry({ userId: "a", slot: "morning" }),
      entry({ userId: "b", slot: "morning" }),
    ]);
    expect(result.bestWindow).toEqual({ start: "08:00", end: "12:00" });
    expect(result.confidence).toBe("medium");
  });

  it("a night slot ends at 23:59", () => {
    const result = recommendWindow([entry({ userId: "a", slot: "night" })]);
    expect(result.bestWindow).toEqual({ start: "20:00", end: "23:59" });
  });

  it("plans with no time are spread over the working day at half weight", () => {
    const result = recommendWindow([entry({ userId: "a" }), entry({ userId: "b" })]);
    expect(result.bestWindow).toEqual({ start: "09:00", end: "18:00" });
    expect(result.headcount).toBe(2);
    // Peak is 1 (two half weights), so confidence stays low.
    expect(result.confidence).toBe("low");
  });

  it("a timed plan outweighs an untimed plan", () => {
    const result = recommendWindow([
      entry({ userId: "a", startTime: "14:00", endTime: "16:00" }),
      entry({ userId: "b" }),
    ]);
    expect(result.bestWindow).toEqual({ start: "14:00", end: "16:00" });
  });

  it("one person with two offices counts once in headcount and once per bucket", () => {
    const result = recommendWindow([
      entry({ userId: "a", officeId: "pune-1", officeName: "Pune Tower A", slot: "morning" }),
      entry({ userId: "a", officeId: "blr-1", locationName: "Bangalore", slot: "morning" }),
      entry({ userId: "b", officeId: "pune-1", officeName: "Pune Tower A", slot: "morning" }),
    ]);
    // Peak is 2, not 3: user a is not counted twice in the same bucket.
    expect(result.confidence).toBe("medium");
    expect(result.headcount).toBe(2);
    expect(result.perOffice).toEqual([
      { officeName: "Pune Tower A", count: 2 },
      { officeName: "Bangalore", count: 1 },
    ]);
    expect(result.bestWindow).toEqual({ start: "08:00", end: "12:00" });
  });

  it("sorts perOffice by count then name", () => {
    const result = recommendWindow([
      entry({ userId: "a", locationName: "Kolkata", officeId: "k" }),
      entry({ userId: "b", locationName: "Pune", officeId: "p" }),
      entry({ userId: "c", locationName: "Pune", officeId: "p" }),
      entry({ userId: "d", locationName: "Delhi", officeId: "d" }),
    ]);
    expect(result.perOffice.map((o) => o.officeName)).toEqual(["Pune", "Delhi", "Kolkata"]);
  });

  it("picks the heavier run when two separate windows qualify", () => {
    const result = recommendWindow([
      entry({ userId: "a", startTime: "08:00", endTime: "09:00" }),
      entry({ userId: "b", startTime: "08:00", endTime: "09:00" }),
      entry({ userId: "c", startTime: "15:00", endTime: "17:00" }),
      entry({ userId: "d", startTime: "15:00", endTime: "17:00" }),
    ]);
    // Equal peak and the later run has a larger sum.
    expect(result.bestWindow).toEqual({ start: "15:00", end: "17:00" });
  });

  it("breaks exact ties toward the earliest window", () => {
    const result = recommendWindow([
      entry({ userId: "a", startTime: "08:00", endTime: "09:00" }),
      entry({ userId: "b", startTime: "15:00", endTime: "16:00" }),
    ]);
    expect(result.bestWindow).toEqual({ start: "08:00", end: "09:00" });
  });

  it("is deterministic and does not mutate its input", () => {
    const entries = [
      entry({ userId: "a", slot: "morning" }),
      entry({ userId: "b", slot: "evening" }),
      entry({ userId: "c" }),
    ];
    const snapshot = JSON.stringify(entries);
    const first = recommendWindow(entries);
    const second = recommendWindow([...entries].reverse());
    expect(first).toEqual(second);
    expect(JSON.stringify(entries)).toBe(snapshot);
    expect(new RecommendationEngine().recommend(entries)).toEqual(first);
  });

  it("ignores malformed times", () => {
    const result = recommendWindow([
      entry({ userId: "a", slot: "afternoon", startTime: "bad", endTime: "17:00" }),
    ]);
    expect(result.bestWindow).toEqual({ start: "12:00", end: "16:00" });
  });
});

describe("follower context", () => {
  const entries = [
    entry({ userId: "me", slot: "morning" }),
    entry({ userId: "friend", slot: "morning" }),
    entry({ userId: "stranger", slot: "morning" }),
    entry({ userId: "kolkata-person", locationName: "Kolkata", officeId: "k", slot: "morning" }),
  ];

  it("keeps only followed users and subscribed locations, and drops the viewer", () => {
    const result = recommendWindow(entries, {
      followedUserIds: ["friend", "me"],
      subscribedLocationNames: ["kolkata"],
      excludeUserId: "me",
    });
    expect(result.headcount).toBe(2);
    expect(result.perOffice.map((o) => o.officeName).sort()).toEqual(["Kolkata", "Pune"]);
  });

  it("filters by followed users alone", () => {
    const result = recommendWindow(entries, { followedUserIds: ["friend"] });
    expect(result.headcount).toBe(1);
  });

  it("filters by locations alone", () => {
    const result = recommendWindow(entries, { subscribedLocationNames: ["Kolkata"] });
    expect(result.headcount).toBe(1);
    expect(result.perOffice).toEqual([{ officeName: "Kolkata", count: 1 }]);
  });

  it("considers every entry when the context has no follows or subscriptions", () => {
    expect(recommendWindow(entries, {}).headcount).toBe(4);
    expect(recommendWindow(entries, { excludeUserId: "me" }).headcount).toBe(3);
  });
});

describe("RuleBasedSummaryProvider", () => {
  const provider = new RuleBasedSummaryProvider();
  const dayLabel = "Wednesday 9 December";

  it("handles an empty recommendation", () => {
    const summary = provider.summarize({
      dayLabel,
      recommendation: recommendWindow([]),
    });
    expect(summary.provider).toBe("rules");
    expect(summary.recommendedWindow).toBeNull();
    expect(summary.headline).toBe(
      "No one you follow has a plan to be in the office on Wednesday 9 December.",
    );
    expect(summary.bullets).toHaveLength(1);
  });

  it("builds a headline, per-office bullets and a window from engine output", () => {
    const recommendation = recommendWindow([
      entry({ userId: "a", officeName: "Pune Tower A", startTime: "10:00", endTime: "13:00" }),
      entry({ userId: "b", officeName: "Pune Tower A", startTime: "10:00", endTime: "13:00" }),
      entry({
        userId: "c",
        officeId: "k",
        locationName: "Kolkata",
        startTime: "10:00",
        endTime: "12:00",
      }),
    ]);
    const summary = provider.summarize({ dayLabel, recommendation });
    expect(summary.headline).toBe(
      "3 people plan to be in the office on Wednesday 9 December. The busiest time is 10:00 to 12:00.",
    );
    expect(summary.bullets).toEqual([
      "Pune Tower A: 2 people",
      "Kolkata: 1 person",
      "Recommended arrival window: 10:00 to 12:00.",
      "Confidence is high because many plans with a set time overlap in this window.",
    ]);
    expect(summary.recommendedWindow).toEqual({ start: "10:00", end: "12:00" });
  });

  it("uses singular wording for one person", () => {
    const recommendation = recommendWindow([entry({ userId: "a", slot: "afternoon" })]);
    const summary = provider.summarize({ dayLabel, recommendation });
    expect(summary.headline).toBe(
      "1 person plans to be in the office on Wednesday 9 December. The busiest time is 12:00 to 16:00.",
    );
    expect(summary.bullets.at(-1)).toContain("Confidence is low");
  });

  it("is deterministic and returns a copy of the window", () => {
    const recommendation = recommendWindow([entry({ userId: "a", slot: "morning" })]);
    const first = provider.summarize({ dayLabel, recommendation });
    const second = provider.summarize({ dayLabel, recommendation });
    expect(first).toEqual(second);
    expect(first.recommendedWindow).not.toBe(recommendation.bestWindow);
  });

  it("uses plain text: no emoji, no dash glyphs, no filler words", () => {
    const recommendation = recommendWindow([
      entry({ userId: "a", slot: "morning" }),
      entry({ userId: "b", slot: "morning" }),
      entry({ userId: "c" }),
    ]);
    for (const rec of [recommendation, recommendWindow([])]) {
      const summary = provider.summarize({ dayLabel, recommendation: rec });
      const text = [summary.headline, ...summary.bullets].join("\n");
      expect(text).not.toMatch(/[^\x00-\x7F]/);
      expect(text).not.toMatch(/seamless|leverage|robust|delve|elevate/i);
    }
  });
});
