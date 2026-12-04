/**
 * Tests for NeedsSystem.
 *
 * Uses Node's built-in test runner (node:test), so no extra packages are
 * needed. See the instructions at the bottom of this file for how to run it.
 *
 * Time is always given to the system as "total game hours". Where a test is
 * about midnight, a real GameClock produces those numbers.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  NeedsSystem,
  getNeedUrgency,
  resolveEffectiveActivity,
} from "./NeedsSystem";
import { ScheduleSystem } from "./ScheduleSystem";
import { GameClock } from "../systems/GameClock";
import {
  ACTIVITY_NEED_RATES,
  DEFAULT_UPDATE_INTERVAL_GAME_HOURS,
  NEED_TYPES,
  URGENCY_THRESHOLDS,
} from "../data/needRates";
import type { NeedRates, NeedUrgency } from "../data/needRates";
import { elderRowan } from "../data/npcs/elderRowan";
import type {
  NeedType,
  NpcActivity,
  NpcData,
  NpcNeeds,
} from "../data/npcTypes";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const HOUR = 1;
const MINUTE = 1 / 60;
/** Default clock speed: 60 real seconds = 1 game hour. */
const MS_PER_GAME_HOUR = 60_000;

/**
 * Every NpcActivity. Typing it as a Record makes TypeScript complain here if
 * a new activity is ever added to npcTypes.ts and forgotten.
 */
const ACTIVITY_FLAGS: Record<NpcActivity, true> = {
  sleep: true,
  eat: true,
  work: true,
  socialize: true,
  relax: true,
  wander: true,
  errand: true,
};
const ALL_ACTIVITIES = Object.keys(ACTIVITY_FLAGS) as NpcActivity[];

function assertClose(actual: number, expected: number, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function assertNeedsClose(
  actual: NpcNeeds,
  expected: NpcNeeds,
  epsilon = 1e-9,
) {
  for (const need of NEED_TYPES) {
    assert.ok(
      Math.abs(actual[need] - expected[need]) <= epsilon,
      `${need}: expected ${actual[need]} to be within ${epsilon} of ${expected[need]}`,
    );
  }
}

/** Builds a throwaway NPC (a copy of Rowan's profile with another id). */
function makeNpc(
  id: string,
  needs: NpcNeeds,
  activity: NpcActivity = "relax",
): NpcData {
  return {
    profile: { ...elderRowan.profile, id },
    state: {
      npcId: id,
      currentLocation: { ...elderRowan.profile.homeLocation },
      currentActivity: activity,
      needs: { ...needs },
      goals: [],
      relationships: [],
    },
  };
}

const FIFTY: NpcNeeds = { hunger: 50, energy: 50, social: 50, fun: 50 };

/** Recursively freezes an object, so any write to it throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value as object)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------
// The approved rate table, written out independently of the data file.
// If someone changes a rate, the "rates" test below fails on purpose.
// ---------------------------------------------------------------------------

const APPROVED_RATES: Record<NpcActivity, NeedRates> = {
  sleep: { hunger: -2, energy: 8, social: -1, fun: -0.5 },
  eat: { hunger: 25, energy: -2, social: -1, fun: 1 },
  work: { hunger: -5, energy: -7, social: -2, fun: -4 },
  socialize: { hunger: -4, energy: -4, social: 12, fun: 3 },
  relax: { hunger: -4, energy: -1, social: -2, fun: 8 },
  wander: { hunger: -5, energy: -4, social: -2, fun: 4 },
  errand: { hunger: -5, energy: -5, social: -2, fun: -2 },
};

// ---------------------------------------------------------------------------
// Registering and copying
// ---------------------------------------------------------------------------

describe("NeedsSystem: registering NPCs", () => {
  it("copies the initial needs", () => {
    const npc = makeNpc("a", { hunger: 70, energy: 60, social: 50, fun: 40 });
    const system = new NeedsSystem();
    system.registerNpc(npc, 0);

    assert.deepEqual(system.getNeeds("a"), {
      hunger: 70,
      energy: 60,
      social: 50,
      fun: 40,
    });

    // Changing the source afterwards does not affect the system...
    npc.state.needs.hunger = 5;
    assert.equal(system.getNeeds("a").hunger, 70);

    // ...and the system never wrote into the source either.
    system.updateNpc("a", 5, "work");
    assert.equal(npc.state.needs.hunger, 5);
    assert.equal(npc.state.needs.energy, 60);
  });

  it("clamps out-of-range starting needs to 0-100", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc("a", { hunger: 150, energy: -20, social: 100, fun: 0 }),
      0,
    );
    assert.deepEqual(system.getNeeds("a"), {
      hunger: 100,
      energy: 0,
      social: 100,
      fun: 0,
    });
  });

  it("rejects starting needs that are not finite numbers", () => {
    const system = new NeedsSystem();
    assert.throws(
      () => system.registerNpc(makeNpc("a", { ...FIFTY, fun: Number.NaN }), 0),
      /invalid fun value/,
    );
    assert.equal(system.hasNpc("a"), false);
  });

  it("rejects a duplicate id, an unknown activity and a bad start time", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY), 0);

    assert.throws(
      () => system.registerNpc(makeNpc("a", FIFTY), 0),
      /already registered/,
    );
    assert.throws(
      () =>
        system.registerNpc(
          makeNpc("b", FIFTY, "dance" as unknown as NpcActivity),
          0,
        ),
      /unknown activity/,
    );
    assert.throws(
      () => system.registerNpc(makeNpc("c", FIFTY), Number.NaN),
      /finite/,
    );
  });

  it("throws a clear error for an unknown NPC", () => {
    const system = new NeedsSystem();
    assert.throws(() => system.getNeeds("ghost"), /not registered/);
    assert.throws(() => system.updateNpc("ghost", 1, "work"), /not registered/);
    assert.throws(() => system.settle("ghost", 1), /not registered/);
  });

  it("can unregister an NPC", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY), 0);
    assert.equal(system.unregisterNpc("a"), true);
    assert.equal(system.hasNpc("a"), false);
    assert.equal(system.unregisterNpc("a"), false);
  });
});

// ---------------------------------------------------------------------------
// Multiple NPCs
// ---------------------------------------------------------------------------

describe("NeedsSystem: multiple NPCs", () => {
  it("keeps NPCs independent (different needs and different activities)", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc(
        "sleeper",
        { hunger: 80, energy: 20, social: 60, fun: 40 },
        "sleep",
      ),
      0,
    );
    system.registerNpc(
      makeNpc(
        "worker",
        { hunger: 30, energy: 90, social: 10, fun: 70 },
        "work",
      ),
      0,
    );

    system.updateNpc("sleeper", 2 * HOUR, "sleep");
    system.updateNpc("worker", 2 * HOUR, "work");

    assertNeedsClose(system.getNeeds("sleeper"), {
      hunger: 80 - 2 * 2,
      energy: 20 + 8 * 2,
      social: 60 - 1 * 2,
      fun: 40 - 0.5 * 2,
    });
    assertNeedsClose(system.getNeeds("worker"), {
      hunger: 30 - 5 * 2,
      energy: 90 - 7 * 2,
      social: 10 - 2 * 2,
      fun: 70 - 4 * 2,
    });
  });

  it("an update to one NPC does not move another", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);
    system.registerNpc(makeNpc("b", FIFTY, "work"), 0);

    system.updateNpc("a", HOUR, "work");

    assert.notDeepEqual(system.getNeeds("a"), FIFTY);
    assert.deepEqual(system.getNeeds("b"), FIFTY);
  });

  it("supports NPCs registered at different times", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("early", FIFTY, "work"), 0);
    system.registerNpc(makeNpc("late", FIFTY, "work"), 10 * HOUR);

    system.updateNpc("early", 11 * HOUR, "work");
    system.updateNpc("late", 11 * HOUR, "work");

    // "late" only lived 1 hour; "early" lived 11 (and hit the floor for energy).
    assertClose(system.getNeeds("late").energy, 50 - 7);
    assert.equal(system.getNeeds("early").energy, 0);
  });
});

// ---------------------------------------------------------------------------
// Clamping
// ---------------------------------------------------------------------------

describe("NeedsSystem: clamping", () => {
  it("never goes above 100", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", { ...FIFTY, hunger: 90 }, "eat"), 0);
    system.updateNpc("a", 10 * HOUR, "eat");
    assert.equal(system.getNeeds("a").hunger, 100);
  });

  it("never goes below 0", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", { ...FIFTY, energy: 10 }, "work"), 0);
    system.updateNpc("a", 10 * HOUR, "work");
    assert.equal(system.getNeeds("a").energy, 0);
  });

  it("keeps every need within 0-100 for every activity over a long time", () => {
    for (const activity of ALL_ACTIVITIES) {
      const system = new NeedsSystem();
      system.registerNpc(makeNpc("a", FIFTY, activity), 0);
      system.updateNpc("a", 500 * HOUR, activity);

      for (const need of NEED_TYPES) {
        const value = system.getNeeds("a")[need];
        assert.ok(value >= 0 && value <= 100, `${activity}/${need} = ${value}`);
      }
    }
  });

  it("recovers from the floor normally", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", { ...FIFTY, hunger: 0 }, "eat"), 0);
    system.updateNpc("a", 1 * HOUR, "eat");
    assertClose(system.getNeeds("a").hunger, 25);
  });
});

// ---------------------------------------------------------------------------
// Rates for every activity
// ---------------------------------------------------------------------------

describe("NeedsSystem: activity rates", () => {
  it("the central rate table matches the approved table exactly", () => {
    assert.deepEqual(ACTIVITY_NEED_RATES, APPROVED_RATES);
  });

  it("the rate table is frozen (cannot be changed by accident)", () => {
    assert.ok(Object.isFrozen(ACTIVITY_NEED_RATES));
    for (const activity of ALL_ACTIVITIES) {
      assert.ok(Object.isFrozen(ACTIVITY_NEED_RATES[activity]), activity);
    }
  });

  it("covers all four needs in a fixed order", () => {
    assert.deepEqual([...NEED_TYPES], ["hunger", "energy", "social", "fun"]);
  });

  for (const activity of Object.keys(APPROVED_RATES) as NpcActivity[]) {
    it(`"${activity}": one game hour applies exactly its rates`, () => {
      const system = new NeedsSystem();
      system.registerNpc(makeNpc("a", FIFTY, activity), 0);
      system.updateNpc("a", HOUR, activity);

      const expected = {} as NpcNeeds;
      for (const need of NEED_TYPES) {
        expected[need] = 50 + APPROVED_RATES[activity][need];
      }
      assertNeedsClose(system.getNeeds("a"), expected);
    });

    it(`"${activity}": half an hour applies half the rates`, () => {
      const system = new NeedsSystem();
      system.registerNpc(makeNpc("a", FIFTY, activity), 0);
      system.updateNpc("a", 0.5 * HOUR, activity);

      const expected = {} as NpcNeeds;
      for (const need of NEED_TYPES) {
        expected[need] = 50 + APPROVED_RATES[activity][need] * 0.5;
      }
      assertNeedsClose(system.getNeeds("a"), expected);
    });
  }

  it("each restoring activity raises the need it is meant to restore", () => {
    const restores: [NpcActivity, NeedType][] = [
      ["eat", "hunger"],
      ["sleep", "energy"],
      ["socialize", "social"],
      ["relax", "fun"],
      ["wander", "fun"],
    ];
    for (const [activity, need] of restores) {
      assert.ok(APPROVED_RATES[activity][need] > 0, `${activity} -> ${need}`);
    }
  });

  it("ordinary activities (work, errand) drain every need", () => {
    for (const activity of ["work", "errand"] as NpcActivity[]) {
      for (const need of NEED_TYPES) {
        assert.ok(APPROVED_RATES[activity][need] < 0, `${activity}/${need}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Activity changes
// ---------------------------------------------------------------------------

describe("NeedsSystem: activity changes settle the previous activity first", () => {
  it("bills the time before the change at the OLD rates", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "sleep"), 0);

    // 30 minutes pass, then the NPC starts working.
    system.updateNpc("a", 0.5 * HOUR, "work");

    // Only the old activity (sleep) has been applied so far.
    assertNeedsClose(system.getNeeds("a"), {
      hunger: 50 - 2 * 0.5,
      energy: 50 + 8 * 0.5,
      social: 50 - 1 * 0.5,
      fun: 50 - 0.5 * 0.5,
    });
    assert.equal(system.getCurrentActivity("a"), "work");

    // The next 30 minutes are billed at the NEW (work) rates.
    system.updateNpc("a", 1 * HOUR, "work");
    assertNeedsClose(system.getNeeds("a"), {
      hunger: 50 - 2 * 0.5 - 5 * 0.5,
      energy: 50 + 8 * 0.5 - 7 * 0.5,
      social: 50 - 1 * 0.5 - 2 * 0.5,
      fun: 50 - 0.5 * 0.5 - 4 * 0.5,
    });
  });

  it("settles even when the change comes before one full interval", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "eat"), 0);

    // 20 game seconds is far less than the one-minute interval.
    const tiny = (1 / 3) * MINUTE;
    system.updateNpc("a", tiny, "work");

    assertClose(system.getNeeds("a").hunger, 50 + 25 * tiny);
  });

  it("a day of changing activities equals the sum of its blocks", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "sleep"), 0);

    // 2h sleep, 1h eat, 3h work, 1h relax (clamping never reached).
    system.updateNpc("a", 2 * HOUR, "eat");
    system.updateNpc("a", 3 * HOUR, "work");
    system.updateNpc("a", 6 * HOUR, "relax");
    system.updateNpc("a", 7 * HOUR, "relax");

    const hours: [NpcActivity, number][] = [
      ["sleep", 2],
      ["eat", 1],
      ["work", 3],
      ["relax", 1],
    ];
    const expected = { ...FIFTY };
    for (const [activity, h] of hours) {
      for (const need of NEED_TYPES) {
        expected[need] += APPROVED_RATES[activity][need] * h;
      }
    }
    // hunger would exceed 100 here? 50 -4 +25 -15 -4 = 52, so no clamping.
    assertNeedsClose(system.getNeeds("a"), expected);
  });

  it("calling again with the same activity keeps the same rates", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);
    system.updateNpc("a", 0.5 * HOUR, "work");
    system.updateNpc("a", 1 * HOUR, "work");
    assertClose(system.getNeeds("a").energy, 50 - 7);
  });
});

// ---------------------------------------------------------------------------
// Midnight and large time jumps
// ---------------------------------------------------------------------------

describe("NeedsSystem: midnight and large time jumps", () => {
  it("elapsed time is exact across midnight (using a real GameClock)", () => {
    const clock = new GameClock();
    clock.update(17.5 * MS_PER_GAME_HOUR); // 23:30 on day 1

    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), clock.getTotalGameHours());

    clock.update(1 * MS_PER_GAME_HOUR); // 00:30 on day 2
    assert.equal(clock.getDay(), 2);
    system.updateNpc("a", clock.getTotalGameHours(), "work");

    assertClose(system.getNeeds("a").energy, 50 - 7 * 1);
    assertClose(system.getNeeds("a").hunger, 50 - 5 * 1);
  });

  it("stepping minute by minute across midnight equals one big step", () => {
    const clock = new GameClock();
    clock.update(17 * MS_PER_GAME_HOUR); // 23:00

    const stepped = new NeedsSystem();
    const jumped = new NeedsSystem();
    const start = clock.getTotalGameHours();
    stepped.registerNpc(makeNpc("a", FIFTY, "work"), start);
    jumped.registerNpc(makeNpc("a", FIFTY, "work"), start);

    for (let minute = 0; minute < 120; minute += 1) {
      clock.update(1000); // 1 game minute
      stepped.updateNpc("a", clock.getTotalGameHours(), "work");
    }
    jumped.updateNpc("a", clock.getTotalGameHours(), "work");

    assert.equal(clock.getFormattedTime(), "01:00 AM");
    assertNeedsClose(stepped.getNeeds("a"), jumped.getNeeds("a"), 1e-6);
    assertClose(stepped.getNeeds("a").energy, 50 - 7 * 2, 1e-6);
  });

  it("a huge jump clamps instead of overflowing", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "sleep"), 0);
    system.updateNpc("a", 1000 * HOUR, "sleep");

    const needs = system.getNeeds("a");
    assert.equal(needs.energy, 100); // restored, capped
    assert.equal(needs.hunger, 0); // drained, floored
    assert.equal(needs.social, 0);
    assert.equal(needs.fun, 0);
  });

  it("a multi-day jump (using GameClock) gives the same result as hourly steps", () => {
    const clock = new GameClock();
    const jumped = new NeedsSystem();
    const hourly = new NeedsSystem();
    const start = clock.getTotalGameHours();
    jumped.registerNpc(makeNpc("a", { ...FIFTY, energy: 100 }, "relax"), start);
    hourly.registerNpc(makeNpc("a", { ...FIFTY, energy: 100 }, "relax"), start);

    // relax drains energy by 1/h, so 30 hours is a safe, unclamped comparison.
    for (let h = 0; h < 30; h += 1) {
      clock.update(MS_PER_GAME_HOUR);
      hourly.updateNpc("a", clock.getTotalGameHours(), "relax");
    }
    jumped.updateNpc("a", clock.getTotalGameHours(), "relax");

    assert.ok(clock.getDay() >= 2);
    assertClose(jumped.getNeeds("a").energy, 70, 1e-6);
    assertNeedsClose(jumped.getNeeds("a"), hourly.getNeeds("a"), 1e-6);
  });

  it("when time goes backwards nothing is applied and the NPC is re-anchored", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 100);
    system.updateNpc("a", 101, "work");
    const before = system.getNeeds("a");

    system.updateNpc("a", 50, "work"); // e.g. a fresh clock after loading
    assert.deepEqual(system.getNeeds("a"), before);

    system.updateNpc("a", 51, "work"); // one hour after the new anchor
    assertClose(system.getNeeds("a").energy, before.energy - 7);
  });

  it("ignores a non-finite time", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);
    system.updateNpc("a", Number.NaN, "work");
    system.updateNpc("a", Number.POSITIVE_INFINITY, "work");
    assert.deepEqual(system.getNeeds("a"), FIFTY);
  });
});

// ---------------------------------------------------------------------------
// One-game-minute throttling
// ---------------------------------------------------------------------------

describe("NeedsSystem: update interval (throttling)", () => {
  it("the default interval is one game minute", () => {
    assert.equal(DEFAULT_UPDATE_INTERVAL_GAME_HOURS, 1 / 60);
  });

  it("does nothing until a full interval has passed", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);

    system.updateNpc("a", 0.1 * MINUTE, "work");
    system.updateNpc("a", 0.5 * MINUTE, "work");
    system.updateNpc("a", 0.99 * MINUTE, "work");
    assert.deepEqual(system.getNeeds("a"), FIFTY);

    system.updateNpc("a", 1 * MINUTE, "work");
    assertClose(system.getNeeds("a").energy, 50 - 7 * MINUTE);
  });

  it("measures the next interval from the last settle", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);

    system.updateNpc("a", 1 * MINUTE, "work"); // settles
    const afterFirst = system.getNeeds("a");

    system.updateNpc("a", 1.5 * MINUTE, "work"); // only 0.5 min since settle
    assert.deepEqual(system.getNeeds("a"), afterFirst);

    system.updateNpc("a", 2 * MINUTE, "work"); // 1 min since settle
    assertClose(system.getNeeds("a").energy, 50 - 7 * 2 * MINUTE);
  });

  it("settles exactly once per game minute at 60 frames per real second", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);

    // 60 fps at the default clock speed: each frame is 1/3600 of a game hour.
    const frames = 3600; // one full game hour
    let changes = 0;
    let last = system.getNeeds("a").energy;

    for (let frame = 1; frame <= frames; frame += 1) {
      system.updateNpc("a", frame / 3600, "work");
      const energy = system.getNeeds("a").energy;
      if (energy !== last) {
        changes += 1;
        last = energy;
      }
    }

    assert.equal(changes, 60); // not 3600
    assertClose(system.getNeeds("a").energy, 50 - 7, 1e-6);
  });

  it("supports a custom interval", () => {
    const system = new NeedsSystem({ updateIntervalGameHours: 0.25 });
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);

    system.updateNpc("a", 0.2, "work");
    assert.deepEqual(system.getNeeds("a"), FIFTY);

    system.updateNpc("a", 0.25, "work");
    assertClose(system.getNeeds("a").energy, 50 - 7 * 0.25);
  });

  it("rejects an invalid interval", () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => new NeedsSystem({ updateIntervalGameHours: bad }),
        /greater than 0/,
        String(bad),
      );
    }
  });

  it("settle() and settleAll() bring needs up to date inside an interval", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);
    system.registerNpc(makeNpc("b", FIFTY, "sleep"), 0);

    system.updateNpc("a", 0.5 * MINUTE, "work");
    assert.deepEqual(system.getNeeds("a"), FIFTY);

    system.settle("a", 0.5 * MINUTE);
    assertClose(system.getNeeds("a").energy, 50 - 7 * 0.5 * MINUTE);
    assert.deepEqual(system.getNeeds("b"), FIFTY);

    system.settleAll(0.5 * MINUTE);
    assertClose(system.getNeeds("b").energy, 50 + 8 * 0.5 * MINUTE);
  });
});

// ---------------------------------------------------------------------------
// Copies and export
// ---------------------------------------------------------------------------

describe("NeedsSystem: returns copies and exports needs", () => {
  it("getNeeds() returns a copy each time", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY), 0);

    const first = system.getNeeds("a");
    first.hunger = 1;
    first.energy = 2;

    assert.deepEqual(system.getNeeds("a"), FIFTY);
    assert.notEqual(system.getNeeds("a"), system.getNeeds("a"));
  });

  it("getAssessment() returns copies", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY), 0);

    const assessment = system.getAssessment("a");
    (assessment.needs as NpcNeeds).hunger = 1;
    (assessment.urgency as Record<NeedType, NeedUrgency>).hunger = "critical";

    assert.equal(system.getNeeds("a").hunger, 50);
    assert.equal(system.getAssessment("a").urgency.hunger, "low");
  });

  it("exportAllNeeds() exports every NPC as copies", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY), 0);
    system.registerNpc(
      makeNpc("b", { hunger: 10, energy: 20, social: 30, fun: 40 }),
      0,
    );

    const exported = system.exportAllNeeds();
    assert.deepEqual(Object.keys(exported).sort(), ["a", "b"]);
    assert.deepEqual(exported.b, {
      hunger: 10,
      energy: 20,
      social: 30,
      fun: 40,
    });

    // Changing the export does not change the system.
    exported.a.hunger = 0;
    assert.equal(system.getNeeds("a").hunger, 50);
  });

  it("the export survives JSON (so it can be saved) and can be loaded again", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "work"), 0);
    system.updateNpc("a", 2 * HOUR, "work");
    system.settleAll(2 * HOUR);

    const saved = JSON.parse(JSON.stringify(system.exportAllNeeds())) as Record<
      string,
      NpcNeeds
    >;
    assertClose(saved.a.energy, 50 - 14);

    // "Load": a new system registered with the saved needs.
    const loaded = new NeedsSystem();
    loaded.registerNpc(makeNpc("a", saved.a, "work"), 500);
    assert.deepEqual(loaded.getNeeds("a"), saved.a);
  });
});

// ---------------------------------------------------------------------------
// Assessment and urgency
// ---------------------------------------------------------------------------

describe("NeedsSystem: assessment and urgency", () => {
  it("the thresholds are 10 / 30 / 50", () => {
    assert.deepEqual(
      { ...URGENCY_THRESHOLDS },
      {
        critical: 10,
        urgent: 30,
        low: 50,
      },
    );
  });

  it("maps values to bands, including the exact boundaries", () => {
    const cases: [number, NeedUrgency][] = [
      [100, "satisfied"],
      [50.01, "satisfied"],
      [50, "low"],
      [30.01, "low"],
      [30, "urgent"],
      [10.01, "urgent"],
      [10, "critical"],
      [0, "critical"],
    ];
    for (const [value, band] of cases) {
      assert.equal(getNeedUrgency(value), band, `value ${value}`);
    }
  });

  it("builds an assessment with a band for each need", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc("a", { hunger: 5, energy: 25, social: 45, fun: 80 }),
      0,
    );

    const assessment = system.getAssessment("a");
    assert.deepEqual(assessment.needs, {
      hunger: 5,
      energy: 25,
      social: 45,
      fun: 80,
    });
    assert.deepEqual(assessment.urgency, {
      hunger: "critical",
      energy: "urgent",
      social: "low",
      fun: "satisfied",
    });
    assert.equal(assessment.mostUrgentNeed, "hunger");
    assert.equal(assessment.overallUrgency, "critical");
  });

  it("reports the need with the lowest value as most urgent", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc("a", { hunger: 90, energy: 70, social: 20, fun: 60 }),
      0,
    );
    const assessment = system.getAssessment("a");
    assert.equal(assessment.mostUrgentNeed, "social");
    assert.equal(assessment.overallUrgency, "urgent");
  });

  it("breaks ties in the fixed need order", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc("a", { hunger: 60, energy: 40, social: 40, fun: 40 }),
      0,
    );
    assert.equal(system.getAssessment("a").mostUrgentNeed, "energy");
  });

  it("overall urgency is 'satisfied' when every need is above 50", () => {
    const system = new NeedsSystem();
    system.registerNpc(
      makeNpc("a", { hunger: 100, energy: 90, social: 80, fun: 70 }),
      0,
    );
    assert.equal(system.getAssessment("a").overallUrgency, "satisfied");
  });

  it("follows needs as they drain", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", { ...FIFTY, hunger: 60 }, "work"), 0);

    assert.equal(system.getAssessment("a").urgency.hunger, "satisfied");

    // work drains hunger by 5/h: 60 -> 25 after 7 hours.
    system.updateNpc("a", 7 * HOUR, "work");
    assert.equal(system.getAssessment("a").urgency.hunger, "urgent");

    // 25 -> 5 after 4 more hours.
    system.updateNpc("a", 11 * HOUR, "work");
    assert.equal(system.getAssessment("a").urgency.hunger, "critical");
  });
});

// ---------------------------------------------------------------------------
// Effective activity (what the scene passes in)
// ---------------------------------------------------------------------------

describe("resolveEffectiveActivity (strict rule)", () => {
  it("walking is an errand, whatever the scheduled activity", () => {
    assert.equal(
      resolveEffectiveActivity({
        actualActivity: "sleep",
        scheduledPlaceId: "old-village-house",
        currentPlaceId: null,
        isWalking: true,
      }),
      "errand",
    );
  });

  it("not being at the scheduled place is an errand", () => {
    assert.equal(
      resolveEffectiveActivity({
        actualActivity: "work",
        scheduledPlaceId: "village-square",
        currentPlaceId: "old-village-house",
        isWalking: false,
      }),
      "errand",
    );
  });

  it("standing still with no known place is an errand when a place is scheduled", () => {
    assert.equal(
      resolveEffectiveActivity({
        actualActivity: "eat",
        scheduledPlaceId: "village-square",
        currentPlaceId: null,
        isWalking: false,
      }),
      "errand",
    );
  });

  it("at the scheduled place the actual activity applies", () => {
    assert.equal(
      resolveEffectiveActivity({
        actualActivity: "socialize",
        scheduledPlaceId: "village-square",
        currentPlaceId: "village-square",
        isWalking: false,
      }),
      "socialize",
    );
  });

  it("with nothing scheduled the actual activity applies", () => {
    assert.equal(
      resolveEffectiveActivity({
        actualActivity: "relax",
        scheduledPlaceId: null,
        currentPlaceId: "village-square",
        isWalking: false,
      }),
      "relax",
    );
  });

  it("walking away from sleep stops energy recovery in the NeedsSystem", () => {
    const system = new NeedsSystem();
    system.registerNpc(makeNpc("a", FIFTY, "sleep"), 0);

    // 1 hour of "sleeping" while actually walking -> errand rates.
    const effective = resolveEffectiveActivity({
      actualActivity: "sleep",
      scheduledPlaceId: "old-village-house",
      currentPlaceId: null,
      isWalking: true,
    });
    system.updateNpc("a", 1 * HOUR, effective);
    system.updateNpc("a", 2 * HOUR, effective);

    // Sleep would have restored energy; errand drains it.
    assertClose(system.getNeeds("a").energy, 50 + 8 * 1 - 5 * 1);
    // (the first hour was settled with the registered "sleep" activity)
  });
});

// ---------------------------------------------------------------------------
// Shared data is never mutated
// ---------------------------------------------------------------------------

describe("NeedsSystem: shared NPC data is never mutated", () => {
  it("works with a deep-frozen NPC (any write would throw)", () => {
    const frozen = deepFreeze(
      JSON.parse(JSON.stringify(elderRowan)) as NpcData,
    );

    const system = new NeedsSystem();
    system.registerNpc(frozen, 0);

    const activities = ALL_ACTIVITIES;
    let time = 0;
    for (let i = 0; i < 50; i += 1) {
      time += 0.37 * HOUR;
      system.updateNpc(
        frozen.state.npcId,
        time,
        activities[i % activities.length],
      );
    }
    system.settleAll(time + 1);
    system.getAssessment(frozen.state.npcId);
    system.exportAllNeeds();

    assert.ok(true);
  });

  it("leaves the real elderRowan object exactly as it was", () => {
    const before = JSON.stringify(elderRowan);
    const needsObjectBefore = elderRowan.state.needs;

    const system = new NeedsSystem();
    system.registerNpc(elderRowan, 0);
    for (let h = 1; h <= 200; h += 1) {
      system.updateNpc(elderRowan.state.npcId, h, ALL_ACTIVITIES[h % 7]);
    }
    system.settleAll(500);

    assert.equal(JSON.stringify(elderRowan), before);
    assert.equal(elderRowan.state.needs, needsObjectBefore);
    assert.deepEqual(elderRowan.state.needs, {
      hunger: 70,
      energy: 60,
      social: 50,
      fun: 50,
    });
  });

  it("never hands out the shared needs object itself", () => {
    const system = new NeedsSystem();
    system.registerNpc(elderRowan, 0);

    assert.notEqual(
      system.getNeeds(elderRowan.state.npcId),
      elderRowan.state.needs,
    );
    assert.notEqual(
      system.exportAllNeeds()[elderRowan.state.npcId],
      elderRowan.state.needs,
    );
  });

  it("two systems built from the same NPC do not affect each other", () => {
    const one = new NeedsSystem();
    const two = new NeedsSystem();
    one.registerNpc(elderRowan, 0);
    two.registerNpc(elderRowan, 0);

    one.updateNpc("elder-rowan", 5 * HOUR, "work");
    assert.deepEqual(two.getNeeds("elder-rowan"), elderRowan.state.needs);
  });
});

// ---------------------------------------------------------------------------
// 7-day simulation of Elder Rowan's real schedule
// ---------------------------------------------------------------------------

describe("NeedsSystem: 7-day simulation of Elder Rowan's real schedule", () => {
  it("runs a week of his actual schedule and reports the final needs", () => {
    const clock = new GameClock(); // starts 06:00 on day 1
    const scheduleSystem = new ScheduleSystem();
    const system = new NeedsSystem();
    const id = elderRowan.profile.id;
    const before = JSON.stringify(elderRowan);

    system.registerNpc(elderRowan, clock.getTotalGameHours());

    // The scene would pass Rowan's real activity on the very first frame.
    const firstEntry = scheduleSystem.getEntryAtHour(
      elderRowan.profile.schedule,
      clock.getHour(),
    );
    assert.ok(firstEntry);
    system.updateNpc(id, clock.getTotalGameHours(), firstEntry.activity);

    const startOfSteadyState = 30; // total game hours = day 2, 06:00
    const fresh = (value: number): NpcNeeds => ({
      hunger: value,
      energy: value,
      social: value,
      fun: value,
    });

    // Lowest values on day 1 (still settling in from the starting needs)
    // and from day 2, 06:00 onward, kept apart on purpose.
    const day1Minimum = fresh(100);
    const steadyMinimum = fresh(100);
    const minimum = fresh(100);
    const maximum = fresh(0);
    const dailySnapshots: string[] = [];

    // 7 days x 24 hours x 60 minutes, one game minute (1000 ms) per step.
    // Rowan is assumed to be at his scheduled place the whole time (no
    // walking), so his scheduled activity is his effective activity.
    const steps = 7 * 24 * 60;
    for (let step = 1; step <= steps; step += 1) {
      clock.update(1000);

      const entry = scheduleSystem.getEntryAtHour(
        elderRowan.profile.schedule,
        clock.getHour(),
      );
      assert.ok(entry, `no schedule entry at ${clock.getFormattedTime()}`);
      system.updateNpc(id, clock.getTotalGameHours(), entry.activity);

      const needs = system.getNeeds(id);
      const phaseMinimum =
        clock.getTotalGameHours() < startOfSteadyState
          ? day1Minimum
          : steadyMinimum;
      for (const need of NEED_TYPES) {
        minimum[need] = Math.min(minimum[need], needs[need]);
        phaseMinimum[need] = Math.min(phaseMinimum[need], needs[need]);
        maximum[need] = Math.max(maximum[need], needs[need]);
      }

      // Snapshot at 06:00 each morning.
      if (clock.getHour() === 6 && clock.getMinute() === 0) {
        dailySnapshots.push(
          `day ${clock.getDay()} 06:00  ` +
            NEED_TYPES.map((n) => `${n} ${needs[n].toFixed(1)}`).join("  "),
        );
      }
    }

    system.settleAll(clock.getTotalGameHours());
    const final = system.getNeeds(id);
    const assessment = system.getAssessment(id);

    const fmt = (needs: NpcNeeds) =>
      NEED_TYPES.map((n) => `${n} ${needs[n].toFixed(1)}`).join("  ");
    console.log("\n=== 7-day simulation: Elder Rowan ===");
    console.log(`Start (day 1 06:00):  ${fmt(elderRowan.state.needs)}`);
    for (const line of dailySnapshots) console.log(line);
    console.log(
      `End (day ${clock.getDay()} ${clock.getFormattedTime()}):  ${fmt(final)}`,
    );
    console.log(`Lowest seen, day 1 (settling in): ${fmt(day1Minimum)}`);
    console.log(`Lowest seen, day 2 06:00 onward:  ${fmt(steadyMinimum)}`);
    console.log(`Highest seen:                     ${fmt(maximum)}`);
    console.log(
      `Final urgency: ${NEED_TYPES.map((n) => `${n} ${assessment.urgency[n]}`).join(", ")}`,
    );
    console.log("=====================================\n");

    // It really simulated 7 days.
    assert.equal(clock.getDay(), 8);
    assert.equal(clock.getFormattedTime(), "06:00 AM");
    assert.equal(dailySnapshots.length, 7);

    // Every value stayed within 0-100.
    for (const need of NEED_TYPES) {
      assert.ok(minimum[need] >= 0 && maximum[need] <= 100, need);
    }

    // Once he has had his first full night, a Rowan who follows his
    // schedule never reaches a critical need. (Day 1 is not asserted: he
    // starts with energy 60 and dips lower than that before his first
    // night's sleep. That is reported above, not hidden.)
    for (const need of NEED_TYPES) {
      assert.ok(
        steadyMinimum[need] > URGENCY_THRESHOLDS.critical,
        `${need} dropped to ${steadyMinimum[need].toFixed(1)} after day 1`,
      );
    }

    // ...and his days repeat: the last two mornings are identical.
    const lastTwo = dailySnapshots.slice(-2);
    assert.equal(
      lastTwo[0].replace(/^day \d+/, ""),
      lastTwo[1].replace(/^day \d+/, ""),
    );

    // The shared data was not touched.
    assert.equal(JSON.stringify(elderRowan), before);
  });
});

/*
 * HOW TO RUN (PowerShell, from the project root):
 *
 *   npx tsc -p tsconfig.test.json; node --test .test-build/game/ai/NeedsSystem.test.js; Remove-Item -Recurse -Force .test-build
 *
 * (GameClock's own tests: .test-build/game/systems/GameClock.test.js)
 */
