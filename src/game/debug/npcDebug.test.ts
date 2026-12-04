/**
 * Tests for the NPC debug snapshot helpers.
 * Uses Node's built-in test runner (node:test). Phaser and React are not
 * loaded: the module under test imports neither.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { NeedsSystem, resolveEffectiveActivity } from "../ai/NeedsSystem";
import { elderRowan } from "../data/npcs/elderRowan";
import {
  IN_TRANSIT_LABEL,
  NPC_DEBUG_PUBLISH_INTERVAL_MS,
  NpcDebugPublisher,
  buildNpcDebugSnapshot,
  getPlaceLabel,
  snapshotsEqual,
} from "./npcDebug";
import type { NpcDebugSnapshot } from "./npcDebug";

function snapshotFromRealSystem(
  placeId: string | null,
  hours = 0,
): NpcDebugSnapshot {
  const needs = new NeedsSystem();
  needs.registerNpc(elderRowan, 6);
  needs.updateNpc(
    elderRowan.profile.id,
    6 + hours,
    resolveEffectiveActivity({
      actualActivity: "work",
      scheduledPlaceId: "village-square",
      currentPlaceId: placeId,
      isWalking: placeId === null,
    }),
  );
  needs.settle(elderRowan.profile.id, 6 + hours);

  return buildNpcDebugSnapshot({
    npcId: elderRowan.profile.id,
    name: elderRowan.profile.name,
    activity: needs.getCurrentActivity(elderRowan.profile.id),
    placeId,
    assessment: needs.getAssessment(elderRowan.profile.id),
  });
}

describe("buildNpcDebugSnapshot", () => {
  it("copies runtime values from the NeedsSystem assessment", () => {
    const snapshot = snapshotFromRealSystem("village-square");

    assert.equal(snapshot.npcId, "elder-rowan");
    assert.equal(snapshot.name, "Elder Rowan");
    assert.equal(snapshot.location, "Village Square");
    assert.deepEqual(snapshot.needs, elderRowan.state.needs);
    assert.equal(snapshot.activity, "work");
  });

  it("shows a transit label and the errand activity while walking", () => {
    const snapshot = snapshotFromRealSystem(null);

    assert.equal(snapshot.location, IN_TRANSIT_LABEL);
    assert.equal(snapshot.activity, "errand");
  });

  it("is frozen and detached from the shared NPC data", () => {
    const snapshot = snapshotFromRealSystem("village-square");

    assert.ok(Object.isFrozen(snapshot));
    assert.ok(Object.isFrozen(snapshot.needs));
    assert.notEqual(snapshot.needs, elderRowan.state.needs);
    assert.throws(() => {
      (snapshot.needs as { hunger: number }).hunger = 0;
    }, TypeError);
  });

  it("does not modify the shared elderRowan data", () => {
    const before = JSON.stringify(elderRowan);
    snapshotFromRealSystem("village-square", 5);
    assert.equal(JSON.stringify(elderRowan), before);
  });
});

describe("getPlaceLabel", () => {
  it("falls back to the id for an unknown place", () => {
    assert.equal(getPlaceLabel("nowhere"), "nowhere");
  });
});

describe("snapshotsEqual", () => {
  it("is true for equal values and false after a need changes", () => {
    const a = snapshotFromRealSystem("village-square");
    const b = snapshotFromRealSystem("village-square");
    const later = snapshotFromRealSystem("village-square", 1);

    assert.equal(snapshotsEqual(a, b), true);
    assert.equal(snapshotsEqual(a, later), false);
    assert.equal(snapshotsEqual(a, null), false);
    assert.equal(snapshotsEqual(null, null), true);
  });

  it("notices a different activity", () => {
    const a = snapshotFromRealSystem("village-square");
    const walking = snapshotFromRealSystem(null);
    assert.equal(snapshotsEqual(a, walking), false);
  });
});

describe("NpcDebugPublisher", () => {
  it("publishes immediately, then at most once per interval", () => {
    const snapshot = snapshotFromRealSystem("village-square");
    const received: NpcDebugSnapshot[] = [];
    const publisher = new NpcDebugPublisher(
      () => snapshot,
      (s) => received.push(s),
    );

    // Simulate ~60 fps for 1 second.
    for (let t = 0; t <= 1000; t += 16) publisher.publishIfDue(t);

    const expected = Math.floor(1000 / NPC_DEBUG_PUBLISH_INTERVAL_MS) + 1;
    assert.ok(received.length <= expected + 1, `got ${received.length}`);
    assert.ok(received.length >= expected - 1, `got ${received.length}`);
  });

  it("publishNow ignores the interval and skips a missing snapshot", () => {
    let current: NpcDebugSnapshot | null = null;
    const received: NpcDebugSnapshot[] = [];
    const publisher = new NpcDebugPublisher(
      () => current,
      (s) => received.push(s),
      1000,
    );

    publisher.publishNow(0);
    assert.equal(received.length, 0);

    current = snapshotFromRealSystem("village-square");
    publisher.publishNow(1);
    assert.equal(received.length, 1);
  });
});

/*
 * HOW TO RUN: add it to the "node --test" list in the instructions at the
 * bottom of Villager.test.ts, e.g. .test-build/game/debug/npcDebug.test.js
 */
