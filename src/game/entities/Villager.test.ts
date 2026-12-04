/**
 * Tests for Villager's schedule-driven walking.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 *
 * Phaser itself is NOT loaded. Villager only imports Phaser as a type, so
 * these tests give it a tiny fake scene, sprite and physics body, and move
 * the fake sprite by hand each frame (velocity x time), the way Arcade
 * physics would. A `blocked` flag simulates being pushed against a wall or
 * the player: the velocity is set but the sprite does not move.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  STUCK_CHECK_MS,
  STUCK_FAILED_CHECKS,
  STUCK_PAUSE_MS,
  VILLAGER_WALK_SPEED,
  Villager,
} from "./Villager";
import { NavigationSystem } from "../ai/NavigationSystem";
import { ScheduleSystem } from "../ai/ScheduleSystem";
import { elderRowan } from "../data/npcs/elderRowan";
import type { Route } from "../data/villagePlaces";

const HOME = "old-village-house";
const SQUARE = "village-square";

const FRAME_MS = 16;

const scheduleSystem = new ScheduleSystem();

type FakeScene = ConstructorParameters<typeof Villager>[0];

/** The schedule entry Rowan has at a given hour (fails the test if none). */
function entryAt(hour: number) {
  const entry = scheduleSystem.getEntryAtHour(
    elderRowan.profile.schedule,
    hour,
  );
  assert.ok(entry, `expected a schedule entry at hour ${hour}`);
  return entry;
}

const WORK_AT_SQUARE = entryAt(9);
const RELAX_AT_HOME = entryAt(18);
const SLEEP_AT_HOME = entryAt(2);

/** Builds a Villager on a fake scene and lets the test advance frames. */
function createRig(navigation: NavigationSystem = new NavigationSystem()) {
  const velocity = { x: 0, y: 0 };
  let resetCalls = 0;

  const sprite = {
    x: 0,
    y: 0,
    body: {
      setSize() {},
      setOffset() {},
      setMaxVelocity() {},
      setVelocity(x: number, y: number) {
        velocity.x = x;
        velocity.y = y;
      },
      reset(x: number, y: number) {
        resetCalls += 1;
        sprite.x = x;
        sprite.y = y;
        velocity.x = 0;
        velocity.y = 0;
      },
    },
    setCollideWorldBounds() {
      return sprite;
    },
    setDepth() {
      return sprite;
    },
  };

  const text = {
    setOrigin() {
      return text;
    },
    setDepth() {
      return text;
    },
    setPosition() {
      return text;
    },
  };

  const scene = {
    physics: {
      add: {
        sprite(x: number, y: number) {
          sprite.x = x;
          sprite.y = y;
          return sprite;
        },
      },
    },
    add: {
      text() {
        return text;
      },
    },
  } as unknown as FakeScene;

  const villager = new Villager(scene, elderRowan, navigation);

  const rig = {
    villager,
    sprite,
    velocity,
    now: 0,
    blocked: false,

    /** Number of times the body was teleported with body.reset(). */
    get resetCalls() {
      return resetCalls;
    },

    /** One frame: villager decides, then "physics" moves the sprite. */
    step(entry: Parameters<Villager["update"]>[1]) {
      rig.now += FRAME_MS;
      villager.update(rig.now, entry);
      if (!rig.blocked) {
        sprite.x += (velocity.x * FRAME_MS) / 1000;
        sprite.y += (velocity.y * FRAME_MS) / 1000;
      }
    },

    /**
     * Steps once (so a walk can begin), then until he has stopped walking.
     * The first step matters: before it, isWalking() is still false.
     */
    runUntilIdle(entry: Parameters<Villager["update"]>[1]) {
      rig.step(entry);
      rig.runUntil(entry, () => !villager.isWalking());
    },

    run(entry: Parameters<Villager["update"]>[1], ms: number) {
      const end = rig.now + ms;
      while (rig.now < end) rig.step(entry);
    },

    /** Steps until the condition is true. Fails if it takes longer than maxMs. */
    runUntil(
      entry: Parameters<Villager["update"]>[1],
      done: () => boolean,
      maxMs = 60_000,
    ) {
      const end = rig.now + maxMs;
      while (!done()) {
        assert.ok(rig.now < end, "condition not reached in time");
        rig.step(entry);
      }
    },
  };

  return rig;
}

/** A navigation system with one long straight route, for stuck tests. */
function longRouteNavigation() {
  const routes: Route[] = [
    {
      fromPlaceId: HOME,
      toPlaceId: SQUARE,
      waypoints: [{ x: 2000, y: 625 }],
    },
  ];
  return new NavigationSystem(routes);
}

// ---------------------------------------------------------------------------

describe("Villager: starting state", () => {
  it("starts standing at home, not moving, with the data's activity", () => {
    const rig = createRig();

    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
    assert.equal(rig.villager.getPlaceId(), HOME);
    assert.equal(rig.villager.getActivity(), "sleep");
    assert.equal(rig.villager.isWalking(), false);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
  });
});

describe("Villager: staying put (no wandering)", () => {
  it("does not move at all while he is where the schedule says", () => {
    const rig = createRig();

    rig.run(RELAX_AT_HOME, 60_000);

    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
  });

  it("does not move when nothing is scheduled (null entry)", () => {
    const rig = createRig();

    rig.run(null, 60_000);

    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
  });

  it("stays still after arriving, instead of drifting off", () => {
    const rig = createRig();

    rig.runUntil(WORK_AT_SQUARE, () => rig.villager.getPlaceId() === SQUARE);
    rig.run(WORK_AT_SQUARE, 60_000);

    assert.equal(rig.sprite.x, 750);
    assert.equal(rig.sprite.y, 480);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
  });
});

describe("Villager: moving toward the next waypoint", () => {
  it("heads for the first waypoint at the villager walk speed", () => {
    const rig = createRig();

    rig.step(WORK_AT_SQUARE);

    // Home (950, 625) -> first waypoint (750, 625) is straight left.
    assert.equal(rig.villager.isWalking(), true);
    assert.equal(rig.villager.getPlaceId(), null);
    assert.equal(rig.velocity.x, -VILLAGER_WALK_SPEED);
    assert.equal(rig.velocity.y, 0);
  });

  it("walks diagonals at the same speed, not faster", () => {
    const routes: Route[] = [
      {
        fromPlaceId: HOME,
        toPlaceId: SQUARE,
        waypoints: [{ x: 980, y: 665 }], // 30 right, 40 down: a 3-4-5 triangle
      },
    ];
    const rig = createRig(new NavigationSystem(routes));

    rig.step(WORK_AT_SQUARE);

    assert.ok(Math.abs(rig.velocity.x - 27) < 1e-9);
    assert.ok(Math.abs(rig.velocity.y - 36) < 1e-9);
    assert.ok(Math.abs(Math.hypot(rig.velocity.x, rig.velocity.y) - 45) < 1e-9);
  });

  it("turns toward the second waypoint once the first is reached", () => {
    const rig = createRig();

    // First waypoint is (750, 625). Walk until close to it.
    rig.runUntil(WORK_AT_SQUARE, () => rig.sprite.x <= 760);
    rig.run(WORK_AT_SQUARE, 200);

    // The second waypoint (750, 480) is straight up from there.
    assert.equal(rig.villager.isWalking(), true);
    assert.ok(rig.velocity.y < -44, `vy was ${rig.velocity.y}`);
    assert.ok(Math.abs(rig.velocity.x) < 3, `vx was ${rig.velocity.x}`);
  });
});

describe("Villager: arriving at the destination", () => {
  it("stops exactly on the final standing point", () => {
    const rig = createRig();

    rig.runUntilIdle(WORK_AT_SQUARE);

    assert.equal(rig.sprite.x, 750);
    assert.equal(rig.sprite.y, 480);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
    assert.equal(rig.villager.getPlaceId(), SQUARE);
  });

  it("walks to the place without ever being teleported", () => {
    const rig = createRig();

    // Arrival makes one tiny correction (a few pixels) with body.reset().
    rig.runUntilIdle(WORK_AT_SQUARE);

    assert.equal(rig.resetCalls, 1);
  });

  it("walks home the other way when the schedule says so", () => {
    const rig = createRig();

    rig.runUntilIdle(WORK_AT_SQUARE);
    rig.runUntilIdle(RELAX_AT_HOME);

    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
    assert.equal(rig.villager.getPlaceId(), HOME);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
  });
});

describe("Villager: schedule changes", () => {
  it("starts walking as soon as the schedule moves him elsewhere", () => {
    const rig = createRig();

    rig.run(SLEEP_AT_HOME, 5_000);
    assert.equal(rig.villager.isWalking(), false);

    rig.step(WORK_AT_SQUARE);
    assert.equal(rig.villager.isWalking(), true);
  });

  it("finishes the current leg, then walks to the new place", () => {
    const rig = createRig();

    // Set off for the square, then the schedule changes to "go home".
    rig.run(WORK_AT_SQUARE, 2_000);
    assert.equal(rig.villager.isWalking(), true);

    // He keeps heading for the square first (still going left).
    rig.run(RELAX_AT_HOME, 500);
    assert.equal(rig.velocity.x, -VILLAGER_WALK_SPEED);

    // He arrives at the square...
    rig.runUntil(RELAX_AT_HOME, () => rig.villager.getPlaceId() === SQUARE);
    assert.equal(rig.sprite.x, 750);
    assert.equal(rig.sprite.y, 480);

    // ...and then continues home.
    rig.runUntil(RELAX_AT_HOME, () => rig.villager.getPlaceId() === HOME);
    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
  });

  it("keeps walking if the schedule briefly has no entry", () => {
    const rig = createRig();

    rig.run(WORK_AT_SQUARE, 1_000);
    rig.runUntilIdle(null);

    assert.equal(rig.villager.getPlaceId(), SQUARE);
    assert.equal(rig.sprite.x, 750);
    assert.equal(rig.sprite.y, 480);
  });

  it("remembers the activity from the latest entry, and keeps it on null", () => {
    const rig = createRig();

    rig.step(WORK_AT_SQUARE);
    assert.equal(rig.villager.getActivity(), "work");

    rig.step(null);
    assert.equal(rig.villager.getActivity(), "work");

    rig.step(RELAX_AT_HOME);
    assert.equal(rig.villager.getActivity(), "relax");
  });

  it("follows Rowan's real schedule through the day", () => {
    const rig = createRig();
    const MS_PER_GAME_HOUR = 60_000; // the default clock speed
    const START_HOUR = 6;

    // Same as MainScene: look the entry up from the game hour every frame.
    function runUntilHour(hour: number) {
      while (START_HOUR + rig.now / MS_PER_GAME_HOUR < hour) {
        const currentHour = Math.floor(START_HOUR + rig.now / MS_PER_GAME_HOUR);
        rig.step(
          scheduleSystem.getEntryAtHour(
            elderRowan.profile.schedule,
            currentHour,
          ),
        );
      }
    }

    const checkpoints: Array<[number, number, number, string]> = [
      [7.5, 950, 625, HOME],
      [9, 750, 480, SQUARE], // walked there after 08:00
      [12.5, 750, 480, SQUARE],
      [16, 750, 480, SQUARE],
      [18, 950, 625, HOME], // walked back after 17:00
      [22, 950, 625, HOME],
    ];

    for (const [hour, x, y, placeId] of checkpoints) {
      runUntilHour(hour);
      assert.equal(rig.sprite.x, x, `x at ${hour}:00`);
      assert.equal(rig.sprite.y, y, `y at ${hour}:00`);
      assert.equal(rig.villager.getPlaceId(), placeId, `place at ${hour}:00`);
      assert.deepEqual(rig.velocity, { x: 0, y: 0 }, `velocity at ${hour}:00`);
    }
  });
});

describe("Villager: stuck recovery", () => {
  it("does not stop after only two failed checks", () => {
    const rig = createRig(longRouteNavigation());

    rig.step(WORK_AT_SQUARE);
    rig.blocked = true;

    // Failed checks happen at about 1 s and 2 s. Stop before the third.
    const end = rig.now + (STUCK_FAILED_CHECKS - 1) * STUCK_CHECK_MS + 400;
    while (rig.now < end) {
      rig.step(WORK_AT_SQUARE);
      assert.equal(rig.velocity.x, VILLAGER_WALK_SPEED, "should keep trying");
    }
  });

  it("stops briefly after the third failed check, then retries the same waypoint", () => {
    const rig = createRig(longRouteNavigation());

    rig.step(WORK_AT_SQUARE);
    rig.blocked = true;
    const blockedAt = rig.now;

    // Third failed check: he stops.
    rig.runUntil(WORK_AT_SQUARE, () => rig.velocity.x === 0, 10_000);
    const stoppedFor = rig.now - blockedAt;
    assert.ok(
      stoppedFor >= STUCK_FAILED_CHECKS * STUCK_CHECK_MS &&
        stoppedFor <= STUCK_FAILED_CHECKS * STUCK_CHECK_MS + 2 * FRAME_MS,
      `stopped after ${stoppedFor} ms`,
    );
    assert.equal(rig.velocity.y, 0);

    // The pause lasts about STUCK_PAUSE_MS...
    const pauseStart = rig.now;
    rig.runUntil(WORK_AT_SQUARE, () => rig.velocity.x !== 0, 10_000);
    const paused = rig.now - pauseStart;
    assert.ok(
      paused >= STUCK_PAUSE_MS - FRAME_MS &&
        paused <= STUCK_PAUSE_MS + FRAME_MS,
      `paused for ${paused} ms`,
    );

    // ...and then he heads for the same waypoint again.
    assert.equal(rig.velocity.x, VILLAGER_WALK_SPEED);
    assert.equal(rig.velocity.y, 0);
    assert.equal(rig.villager.isWalking(), true);
  });

  it("never teleports while stuck, even through many retries", () => {
    const rig = createRig(longRouteNavigation());

    rig.step(WORK_AT_SQUARE);
    rig.blocked = true;
    const { x, y } = rig.sprite;
    rig.run(WORK_AT_SQUARE, 20_000);

    assert.equal(rig.resetCalls, 0);
    assert.equal(rig.sprite.x, x);
    assert.equal(rig.sprite.y, y);
    assert.equal(rig.villager.isWalking(), true);
  });

  it("carries on to the destination once the way is clear", () => {
    const rig = createRig();

    rig.step(WORK_AT_SQUARE);
    rig.blocked = true;
    rig.run(WORK_AT_SQUARE, 5_000); // stuck, pauses, retries
    rig.blocked = false;

    rig.runUntilIdle(WORK_AT_SQUARE);

    assert.equal(rig.sprite.x, 750);
    assert.equal(rig.sprite.y, 480);
    assert.equal(rig.villager.getPlaceId(), SQUARE);
  });

  it("counts failed checks in a row: real progress resets the count", () => {
    const rig = createRig(longRouteNavigation());

    rig.step(WORK_AT_SQUARE);

    // Two failed checks, then a clear stretch, then two more failed checks.
    // That is never three in a row, so he must never stop.
    const phases: Array<[boolean, number]> = [
      [true, 2_500],
      [false, 1_500],
      [true, 2_500],
    ];

    for (const [blocked, ms] of phases) {
      rig.blocked = blocked;
      const end = rig.now + ms;
      while (rig.now < end) {
        rig.step(WORK_AT_SQUARE);
        assert.equal(rig.velocity.x, VILLAGER_WALK_SPEED, "should not pause");
      }
    }
  });
});

describe("Villager: no route", () => {
  it("stays put and warns once when there is no route", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const rig = createRig(new NavigationSystem([]));

    rig.run(WORK_AT_SQUARE, 5_000);

    assert.equal(rig.villager.isWalking(), false);
    assert.equal(rig.sprite.x, 950);
    assert.equal(rig.sprite.y, 625);
    assert.deepEqual(rig.velocity, { x: 0, y: 0 });
    assert.equal(warn.mock.callCount(), 1);
  });
});

describe("Villager: shared data", () => {
  it("never changes the shared elderRowan object", () => {
    const before = JSON.stringify(elderRowan);
    const rig = createRig();

    rig.runUntilIdle(WORK_AT_SQUARE);
    rig.runUntilIdle(RELAX_AT_HOME);

    assert.equal(JSON.stringify(elderRowan), before);
    assert.equal(elderRowan.state.currentActivity, "sleep");
    assert.deepEqual(elderRowan.state.currentLocation, {
      x: 950,
      y: 625,
      placeId: HOME,
    });
  });
});

/*
 * HOW TO RUN (PowerShell, from the project root). List each compiled test
 * file after "node --test":
 *
 *   npx tsc -p tsconfig.tests.json; node --test .test-build/game/ai/ScheduleSystem.test.js .test-build/game/ai/NavigationSystem.test.js .test-build/game/entities/Villager.test.js; Remove-Item -Recurse -Force .test-build
 */
