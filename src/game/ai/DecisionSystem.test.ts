/**
 * Tests for DecisionSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DecisionSystem } from "./DecisionSystem";
import type { DecisionInput } from "./DecisionSystem";
import { NavigationSystem } from "./NavigationSystem";
import { NeedsSystem, resolveEffectiveActivity } from "./NeedsSystem";
import type { NeedsAssessment } from "./NeedsSystem";
import { ScheduleSystem } from "./ScheduleSystem";
import { MIN_COMMIT_GAME_HOURS } from "../data/decisionRates";
import { elderRowan } from "../data/npcs/elderRowan";
import type {
  NeedType,
  NpcActivity,
  NpcData,
  NpcGoal,
  NpcNeeds,
  PlaceId,
  ScheduleEntry,
} from "../data/npcTypes";

const HOUSE = "old-village-house";
const SQUARE = "village-square";
const ROWAN = elderRowan.profile.id;
const HEALTHY: NpcNeeds = { hunger: 80, energy: 80, social: 80, fun: 80 };

function makeNpc(
  id: string,
  options: { goals?: NpcGoal[]; schedule?: ScheduleEntry[] } = {},
): NpcData {
  return {
    profile: {
      ...elderRowan.profile,
      id,
      schedule: options.schedule ?? elderRowan.profile.schedule,
    },
    state: {
      ...elderRowan.state,
      npcId: id,
      needs: { ...HEALTHY },
      goals:
        options.goals ?? elderRowan.state.goals.map((goal) => ({ ...goal })),
    },
  };
}

/** A real NeedsAssessment for the given needs (others are healthy). */
function assess(needs: Partial<NpcNeeds> = {}): NeedsAssessment {
  const npc = makeNpc("probe");
  npc.state.needs = { ...HEALTHY, ...needs };
  const system = new NeedsSystem();
  system.registerNpc(npc, 0);
  return system.getAssessment("probe");
}

function entry(activity: NpcActivity, placeId: PlaceId): ScheduleEntry {
  return { startHour: 0, endHour: 24, activity, placeId };
}

function input(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    nowGameHours: 8,
    scheduledEntry: entry("work", SQUARE),
    currentPlaceId: SQUARE,
    isWalking: false,
    needs: assess(),
    ...overrides,
  };
}

function setup(npc: NpcData = elderRowan, navigation = new NavigationSystem()) {
  const system = new DecisionSystem(navigation);
  system.registerNpc(npc);
  return system;
}

const goalAt = (
  id: string,
  priority: number,
  activity: NpcActivity,
  placeId: PlaceId,
): NpcGoal => ({
  id,
  description: id,
  priority,
  status: "active",
  progress: 0,
  pursuit: { activity, placeId },
});

describe("DecisionSystem: schedule fallback", () => {
  it("follows every entry of Rowan's schedule when needs are healthy", () => {
    for (const scheduled of elderRowan.profile.schedule) {
      const decision = setup().decide(
        ROWAN,
        input({ scheduledEntry: scheduled, currentPlaceId: scheduled.placeId }),
      );

      assert.equal(decision.activity, scheduled.activity);
      assert.equal(decision.placeId, scheduled.placeId);
      assert.equal(decision.source, "schedule");
    }
  });

  it("pursues the top goal when nothing is scheduled", () => {
    const decision = setup().decide(
      ROWAN,
      input({ scheduledEntry: null, currentPlaceId: HOUSE }),
    );

    assert.equal(decision.source, "goal");
    assert.equal(decision.goalId, "help-younger-villagers");
    assert.equal(decision.activity, "socialize");
    assert.equal(decision.placeId, SQUARE);
  });

  it("keeps what it is doing when nothing is scheduled and there is no goal", () => {
    const system = setup(makeNpc("mira", { goals: [] }));

    const first = system.decide("mira", input({ scheduledEntry: null }));
    assert.equal(first.source, "hold");
    assert.equal(first.activity, "sleep");
    assert.equal(first.placeId, HOUSE);

    system.decide("mira", input({ nowGameHours: 9 }));
    const held = system.decide(
      "mira",
      input({ nowGameHours: 10, scheduledEntry: null }),
    );
    assert.equal(held.source, "hold");
    assert.equal(held.activity, "work");
    assert.equal(held.placeId, SQUARE);
  });
});

describe("DecisionSystem: needs and priorities", () => {
  it("lets a critical need override the schedule", () => {
    const decision = setup().decide(
      ROWAN,
      input({ needs: assess({ hunger: 5 }) }),
    );

    assert.equal(decision.source, "need");
    assert.equal(decision.need, "hunger");
    assert.equal(decision.activity, "eat");
    assert.match(decision.reason, /Hunger is critical/);
  });

  it("stays where it is when the remedy is equally good there", () => {
    const decision = setup().decide(
      ROWAN,
      input({ needs: assess({ hunger: 5 }), currentPlaceId: SQUARE }),
    );
    assert.equal(decision.placeId, SQUARE);
  });

  it("goes to the only place that restores the need", () => {
    const decision = setup().decide(
      ROWAN,
      input({ needs: assess({ energy: 5 }) }),
    );

    assert.equal(decision.activity, "sleep");
    assert.equal(decision.placeId, HOUSE);
  });

  it("does not override when the schedule already restores the need", () => {
    const decision = setup().decide(
      ROWAN,
      input({
        scheduledEntry: entry("sleep", HOUSE),
        currentPlaceId: HOUSE,
        needs: assess({ energy: 5 }),
      }),
    );
    assert.equal(decision.source, "schedule");
  });

  it("does not override for a need that is urgent but not critical", () => {
    const decision = setup().decide(
      ROWAN,
      input({ needs: assess({ energy: 25 }) }),
    );
    assert.equal(decision.source, "schedule");
  });

  it("handles the lowest critical need first", () => {
    const decision = setup().decide(
      ROWAN,
      input({ needs: assess({ hunger: 8, energy: 4 }) }),
    );
    assert.equal(decision.need, "energy");
  });

  it("falls back to the schedule when no reachable place restores the need", () => {
    const system = setup(elderRowan, new NavigationSystem([]));
    const decision = system.decide(
      ROWAN,
      input({ needs: assess({ energy: 5 }) }),
    );

    assert.equal(decision.source, "schedule");
    assert.equal(decision.activity, "work");
    assert.match(decision.reason, /nothing reachable/);
  });

  it("uses goals to break a tie between equally good places", () => {
    const mira = makeNpc("mira", {
      goals: [goalAt("dine-home", 90, "eat", HOUSE)],
    });
    const decision = setup(mira).decide(
      "mira",
      input({ needs: assess({ hunger: 5 }) }),
    );

    assert.equal(decision.activity, "eat");
    assert.equal(decision.placeId, HOUSE);
  });

  it("does not let a goal beat a clearly better remedy", () => {
    const mira = makeNpc("mira", {
      goals: [goalAt("chat", 100, "socialize", SQUARE)],
    });
    const decision = setup(mira).decide(
      "mira",
      input({ needs: assess({ fun: 5 }), currentPlaceId: SQUARE }),
    );

    assert.equal(decision.activity, "relax");
    assert.equal(decision.placeId, HOUSE);
  });
});

describe("DecisionSystem: stability", () => {
  it("keeps an override until the need is satisfied again", () => {
    const system = setup();

    const start = system.decide(ROWAN, input({ needs: assess({ energy: 5 }) }));
    assert.equal(start.changed, true);
    assert.equal(start.placeId, HOUSE);

    for (const [hours, energy] of [
      [9, 30],
      [12, 50],
    ]) {
      const decision = system.decide(
        ROWAN,
        input({
          nowGameHours: hours,
          currentPlaceId: HOUSE,
          needs: assess({ energy }),
        }),
      );
      assert.equal(decision.source, "need");
      assert.equal(decision.activity, "sleep");
      assert.equal(decision.changed, false);
    }

    const released = system.decide(
      ROWAN,
      input({
        nowGameHours: 13,
        currentPlaceId: HOUSE,
        needs: assess({ energy: 51 }),
      }),
    );
    assert.equal(released.source, "schedule");
    assert.equal(released.activity, "work");
    assert.equal(released.changed, true);
  });

  it("keeps a new decision for the minimum commitment time", () => {
    const system = setup();
    system.decide(ROWAN, input({ nowGameHours: 8 }));

    const nextEntry = entry("relax", HOUSE);
    const early = system.decide(
      ROWAN,
      input({
        nowGameHours: 8 + MIN_COMMIT_GAME_HOURS / 2,
        scheduledEntry: nextEntry,
      }),
    );
    assert.equal(early.activity, "work");
    assert.equal(early.changed, false);

    const later = system.decide(
      ROWAN,
      input({
        nowGameHours: 8 + MIN_COMMIT_GAME_HOURS,
        scheduledEntry: nextEntry,
      }),
    );
    assert.equal(later.activity, "relax");
    assert.equal(later.changed, true);
  });

  it("lets a newly critical need interrupt the commitment", () => {
    const system = setup();
    system.decide(ROWAN, input({ nowGameHours: 8 }));

    const decision = system.decide(
      ROWAN,
      input({ nowGameHours: 8.05, needs: assess({ energy: 5 }) }),
    );
    assert.equal(decision.source, "need");
    assert.equal(decision.changed, true);
  });

  it("does not change its decision while walking", () => {
    const system = setup();
    system.decide(ROWAN, input({ nowGameHours: 8 }));

    const decision = system.decide(
      ROWAN,
      input({
        nowGameHours: 10,
        isWalking: true,
        currentPlaceId: null,
        scheduledEntry: entry("relax", HOUSE),
        needs: assess({ energy: 5 }),
      }),
    );
    assert.equal(decision.activity, "work");
    assert.equal(decision.changed, false);
  });

  it("returns the same decision for the same situation", () => {
    const system = setup();
    system.decide(ROWAN, input());

    const again = system.decide(ROWAN, input({ nowGameHours: 8.01 }));
    const third = system.decide(ROWAN, input({ nowGameHours: 8.02 }));

    assert.equal(again.changed, false);
    assert.equal(third, again);
  });

  /** Runs one NPC for several days; it only moves along NavigationSystem routes. */
  function simulate(days: number) {
    const navigation = new NavigationSystem();
    const schedule = new ScheduleSystem();
    const needs = new NeedsSystem();
    const decisions = new DecisionSystem(navigation);
    const start = 6;

    needs.registerNpc(elderRowan, start);
    decisions.registerNpc(elderRowan);

    let placeId: PlaceId | null = elderRowan.state.currentLocation.placeId;
    let destination: PlaceId = HOUSE;
    let walkMinutesLeft = 0;
    const log: string[] = [];
    const sources: string[] = [];
    const overrides = new Set<NeedType>();
    let minEnergy = 100;

    for (let minute = 0; minute < days * 24 * 60; minute++) {
      const now = start + minute / 60;
      const decision = decisions.decide(ROWAN, {
        nowGameHours: now,
        scheduledEntry: schedule.getEntryAtHour(
          elderRowan.profile.schedule,
          now % 24,
        ),
        currentPlaceId: placeId,
        isWalking: walkMinutesLeft > 0,
        needs: needs.getAssessment(ROWAN),
      });

      if (decision.changed) {
        log.push(`${minute}:${decision.activity}@${decision.placeId}`);
        if (decision.need) overrides.add(decision.need);
      }
      if (
        !sources.length ||
        !sources[sources.length - 1].endsWith(decision.source)
      ) {
        sources.push(`${minute}:${decision.source}`);
      }

      if (walkMinutesLeft > 0) {
        walkMinutesLeft -= 1;
        if (walkMinutesLeft === 0) placeId = destination;
      } else if (placeId !== null && decision.placeId !== placeId) {
        assert.notEqual(
          navigation.getRoute(placeId, decision.placeId),
          null,
          "decided to go somewhere with no route",
        );
        destination = decision.placeId;
        walkMinutesLeft = 8;
        placeId = null;
      }

      needs.updateNpc(
        ROWAN,
        now,
        resolveEffectiveActivity({
          actualActivity: decision.activity,
          scheduledPlaceId: decision.placeId,
          currentPlaceId: placeId,
          isWalking: walkMinutesLeft > 0,
        }),
      );
      minEnergy = Math.min(minEnergy, needs.getNeeds(ROWAN).energy);
    }

    return { log, sources, overrides, minEnergy };
  }

  it("does not flip-flop over three days and is deterministic", () => {
    const first = simulate(3);
    const second = simulate(3);

    assert.deepEqual(first.log, second.log);
    assert.ok(first.log.length <= 3 * 12, `changes: ${first.log.join(" ")}`);
    assert.ok(first.overrides.has("energy"), "energy override never happened");
    assert.ok(first.minEnergy > 0, `energy hit ${first.minEnergy}`);
  });

  it("ends Rowan's energy override when satisfied, then resumes the schedule", () => {
    // The simulation starts at 06:00, so minute 960 is 22:00 and 1020 is 23:00.
    const { log, sources } = simulate(2);

    assert.equal(sources.length, 3, sources.join(" "));
    assert.match(sources[0], /:schedule$/);
    assert.match(sources[1], /:need$/);
    assert.match(sources[2], /:schedule$/);
    const released = Number(sources[2].split(":")[0]);
    assert.ok(
      released > 960 && released < 1020,
      `released at minute ${released}`,
    );

    // The override skips the 19:00 dinner, but nothing after it is lost.
    const activities = log.map((change) => change.split(":")[1]);
    const sleepAt = activities.findIndex((a) => a === `sleep@${HOUSE}`);
    assert.deepEqual(activities.slice(sleepAt, sleepAt + 4), [
      `sleep@${HOUSE}`,
      `relax@${HOUSE}`,
      `eat@${HOUSE}`,
      `work@${SQUARE}`,
    ]);
    assert.ok(log[sleepAt + 1].startsWith("1440:"), log[sleepAt + 1]);
  });
});

describe("DecisionSystem: multiple NPCs", () => {
  it("decides for each NPC independently", () => {
    const system = new DecisionSystem(new NavigationSystem());
    system.registerNpc(elderRowan);
    system.registerNpc(makeNpc("mira"));

    const rowan = system.decide(ROWAN, input({ needs: assess({ energy: 5 }) }));
    const mira = system.decide("mira", input());

    assert.equal(rowan.source, "need");
    assert.equal(rowan.npcId, ROWAN);
    assert.equal(mira.source, "schedule");
    assert.equal(mira.npcId, "mira");
    assert.equal(system.getDecision(ROWAN), rowan);
    assert.equal(system.getDecision("mira"), mira);
  });

  it("gives each NPC its own goals", () => {
    const system = new DecisionSystem(new NavigationSystem());
    system.registerNpc(elderRowan);
    system.registerNpc(
      makeNpc("mira", { goals: [goalAt("tend-home", 60, "relax", HOUSE)] }),
    );

    const none = input({ scheduledEntry: null, currentPlaceId: SQUARE });
    assert.equal(system.decide(ROWAN, none).goalId, "help-younger-villagers");
    assert.equal(system.decide("mira", none).goalId, "tend-home");
  });

  it("rejects duplicate and unknown NPCs", () => {
    const system = setup();

    assert.throws(() => system.registerNpc(elderRowan), /already registered/);
    assert.throws(() => system.decide("nobody", input()), /not registered/);
    assert.equal(system.unregisterNpc(ROWAN), true);
    assert.equal(system.hasNpc(ROWAN), false);
  });

  it("never changes the shared NPC data and returns frozen decisions", () => {
    const before = JSON.stringify(elderRowan);
    const system = setup();

    const decision = system.decide(
      ROWAN,
      input({ needs: assess({ energy: 5 }) }),
    );
    system.decide(
      ROWAN,
      input({ nowGameHours: 20, needs: assess({ energy: 60 }) }),
    );

    assert.equal(JSON.stringify(elderRowan), before);
    assert.ok(Object.isFrozen(decision));
    assert.throws(() => {
      (decision as { activity: NpcActivity }).activity = "work";
    }, TypeError);
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/DecisionSystem.test.js
 */
