/**
 * Tests for GameClock.getTotalGameHours() and for the existing clock
 * behaviour it must not change.
 *
 * Uses Node's built-in test runner (node:test). Run instructions are at the
 * bottom of this file.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { GameClock } from "./GameClock";

/** Default speed: 60 real seconds = 1 game hour, so 1 game hour = 60,000 ms. */
const MS_PER_GAME_HOUR = 60_000;

function assertClose(actual: number, expected: number, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

describe("GameClock.getTotalGameHours()", () => {
  it("starts at 6 (06:00 on day 1)", () => {
    assert.equal(new GameClock().getTotalGameHours(), 6);
  });

  it("advances with game time, including fractions", () => {
    const clock = new GameClock();
    clock.update(MS_PER_GAME_HOUR / 2); // +30 game minutes
    assertClose(clock.getTotalGameHours(), 6.5);
  });

  it("does not drop back at midnight", () => {
    const clock = new GameClock();
    clock.update(17.5 * MS_PER_GAME_HOUR); // 23:30 on day 1
    assert.equal(clock.getFormattedTime(), "11:30 PM");
    assertClose(clock.getTotalGameHours(), 23.5);

    clock.update(MS_PER_GAME_HOUR); // 00:30 on day 2
    assert.equal(clock.getDay(), 2);
    assert.equal(clock.getFormattedTime(), "12:30 AM");
    assertClose(clock.getTotalGameHours(), 24.5);
  });

  it("is monotonically increasing across many small steps and 3 midnights", () => {
    const clock = new GameClock();
    let previous = clock.getTotalGameHours();

    // One game minute (1000 ms) per step, for 3 full days.
    for (let step = 0; step < 3 * 24 * 60; step += 1) {
      clock.update(1000);
      const current = clock.getTotalGameHours();
      assert.ok(current > previous, `went backwards at step ${step}`);
      previous = current;
    }

    assert.equal(clock.getDay(), 4);
    assertClose(previous, 6 + 72, 1e-6);
  });

  it("is also correct when one huge delta spans several days", () => {
    const clock = new GameClock();
    clock.update(72 * MS_PER_GAME_HOUR); // exactly 3 days later, 06:00 on day 4
    assert.equal(clock.getDay(), 4);
    assert.equal(clock.getHour(), 6);
    assertClose(clock.getTotalGameHours(), 78, 1e-6);
  });

  it("follows speed changes (the clock is the only time source)", () => {
    const clock = new GameClock();
    clock.setRealSecondsPerGameHour(30); // twice as fast
    clock.update(30_000); // 30 real seconds = 1 game hour now
    assertClose(clock.getTotalGameHours(), 7);
  });

  it("ignores invalid and non-positive deltas, like the rest of the clock", () => {
    const clock = new GameClock();
    clock.update(-5000);
    clock.update(Number.NaN);
    clock.update(0);
    assert.equal(clock.getTotalGameHours(), 6);
  });
});

describe("GameClock: existing behaviour is unchanged", () => {
  it("still reports day, hour, minute and formatted time", () => {
    const clock = new GameClock();
    assert.equal(clock.getDay(), 1);
    assert.equal(clock.getHour(), 6);
    assert.equal(clock.getMinute(), 0);
    assert.equal(clock.getFormattedTime(), "06:00 AM");

    clock.update(7.5 * MS_PER_GAME_HOUR); // 13:30
    assert.equal(clock.getHour(), 13);
    assert.equal(clock.getMinute(), 30);
    assert.equal(clock.getFormattedTime(), "01:30 PM");
  });

  it("still wraps the day at midnight", () => {
    const clock = new GameClock();
    clock.update(18 * MS_PER_GAME_HOUR); // exactly midnight
    assert.equal(clock.getDay(), 2);
    assert.equal(clock.getHour(), 0);
    assert.equal(clock.getFormattedTime(), "12:00 AM");
  });

  it("still rejects an invalid speed", () => {
    assert.throws(() => new GameClock(0));
    assert.throws(() => new GameClock(-1));
  });
});

/*
 * HOW TO RUN (PowerShell, from the project root):
 *
 *   npx tsc -p tsconfig.test.json; node --test .test-build/game/systems/GameClock.test.js; Remove-Item -Recurse -Force .test-build
 */
