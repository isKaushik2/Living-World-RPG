/**
 * Tests for ScheduleSystem.
 *
 * Uses Node's built-in test runner (node:test), so no extra packages are
 * needed. See the instructions at the bottom of this file for how to run it.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ScheduleSystem } from "./ScheduleSystem";
import { elderRowan } from "../data/npcs/elderRowan";
import type { DailySchedule } from "../data/npcTypes";

const scheduleSystem = new ScheduleSystem();

// Elder Rowan's real schedule, taken straight from his data file.
const rowanSchedule = elderRowan.profile.schedule;

// Place ids used in Rowan's schedule. If you rename them in elderRowan.ts,
// update them here too.
const HOME = "old-village-house";
const SQUARE = "village-square";

describe("ScheduleSystem: Elder Rowan's real schedule", () => {
  // [hour, expected activity, expected place]
  const expectedEntries: Array<[number, string, string]> = [
    [6, "relax", HOME],
    [7, "eat", HOME],
    [8, "work", SQUARE],
    [12, "eat", SQUARE],
    [13, "socialize", SQUARE],
    [17, "relax", HOME],
    [19, "eat", HOME],
    [20, "sleep", HOME],
  ];

  for (const [hour, activity, placeId] of expectedEntries) {
    it(`at ${String(hour).padStart(2, "0")}:00 Rowan should ${activity} at ${placeId}`, () => {
      const entry = scheduleSystem.getEntryAtHour(rowanSchedule, hour);

      assert.ok(entry, `expected an entry at hour ${hour}`);
      assert.equal(entry.activity, activity);
      assert.equal(entry.placeId, placeId);
    });
  }

  it("switches activity exactly on the hour (start inclusive, end exclusive)", () => {
    // 05:59 is still sleeping, 06:00 is the first moment of "relax"
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 5.99)?.activity,
      "sleep",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 6)?.activity,
      "relax",
    );

    // 07:59 is still "eat", 08:00 is the first moment of "work"
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 7.99)?.activity,
      "eat",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 8)?.activity,
      "work",
    );

    // 11:59 is still "work", 12:00 is "eat"
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 11.99)?.activity,
      "work",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(rowanSchedule, 12)?.activity,
      "eat",
    );
  });

  it("sleeps through the night on both sides of midnight", () => {
    for (const hour of [20, 21, 22, 23, 0, 1, 2, 3, 4, 5]) {
      assert.equal(
        scheduleSystem.getEntryAtHour(rowanSchedule, hour)?.activity,
        "sleep",
      );
    }
  });

  it("has a scheduled entry for every hour of the day", () => {
    for (let hour = 0; hour < 24; hour++) {
      assert.ok(
        scheduleSystem.getEntryAtHour(rowanSchedule, hour),
        `no schedule entry for hour ${hour}`,
      );
    }
  });
});

describe("ScheduleSystem: a schedule that crosses midnight", () => {
  // One entry runs 22:00 -> 06:00 (past midnight), the other fills the day.
  const nightShiftSchedule: DailySchedule = [
    { startHour: 22, endHour: 6, activity: "sleep", placeId: "cabin" },
    { startHour: 6, endHour: 22, activity: "work", placeId: "farm" },
  ];

  it("is active before midnight (22:00 and 23:00)", () => {
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 22)?.activity,
      "sleep",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 23)?.activity,
      "sleep",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 23.5)?.activity,
      "sleep",
    );
  });

  it("is active after midnight (00:00 to 05:59)", () => {
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 0)?.activity,
      "sleep",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 3)?.activity,
      "sleep",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 5.99)?.activity,
      "sleep",
    );
  });

  it("ends at 06:00 and does not start before 22:00", () => {
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 6)?.activity,
      "work",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 21.99)?.activity,
      "work",
    );
  });

  it("returns the location of the matching entry", () => {
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 2)?.placeId,
      "cabin",
    );
    assert.equal(
      scheduleSystem.getEntryAtHour(nightShiftSchedule, 12)?.placeId,
      "farm",
    );
  });
});

describe("ScheduleSystem: missing and empty schedules", () => {
  it("returns null for an undefined schedule", () => {
    assert.equal(scheduleSystem.getEntryAtHour(undefined, 8), null);
  });

  it("returns null for a null schedule", () => {
    assert.equal(scheduleSystem.getEntryAtHour(null, 8), null);
  });

  it("returns null for an empty schedule", () => {
    assert.equal(scheduleSystem.getEntryAtHour([], 8), null);
  });

  it("returns null when the hour falls in a gap in the schedule", () => {
    const gappySchedule: DailySchedule = [
      { startHour: 8, endHour: 10, activity: "work", placeId: "farm" },
    ];

    assert.equal(scheduleSystem.getEntryAtHour(gappySchedule, 12), null);
  });
});

describe("ScheduleSystem: invalid hours", () => {
  const invalidHours: Array<[string, number]> = [
    ["NaN", Number.NaN],
    ["a negative hour (-1)", -1],
    ["24 (outside 0-23)", 24],
    ["a large hour (100)", 100],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ];

  for (const [description, hour] of invalidHours) {
    it(`returns null for ${description}`, () => {
      assert.equal(scheduleSystem.getEntryAtHour(rowanSchedule, hour), null);
    });
  }
});

describe("ScheduleSystem: malformed entries", () => {
  it("skips unusable entries and still finds a valid one", () => {
    const messySchedule: DailySchedule = [
      {
        startHour: Number.NaN,
        endHour: 5,
        activity: "eat",
        placeId: "bad-nan",
      },
      { startHour: 5, endHour: 5, activity: "eat", placeId: "bad-zero-length" },
      {
        startHour: 30,
        endHour: 5,
        activity: "eat",
        placeId: "bad-out-of-range",
      },
      { startHour: 1, endHour: 9, activity: "relax", placeId: "good" },
    ];

    assert.equal(
      scheduleSystem.getEntryAtHour(messySchedule, 3)?.placeId,
      "good",
    );
  });
});

/*
 * HOW TO RUN (PowerShell, from the project root):
 *
 *   npx tsc -p tsconfig.test.json; node --test .test-build/game/ai/ScheduleSystem.test.js; Remove-Item -Recurse -Force .test-build
 *
 * The first command compiles this test (and the files it imports) into a
 * temporary .test-build folder, the second runs it with Node's built-in
 * test runner, and the third deletes the temporary folder.
 */
