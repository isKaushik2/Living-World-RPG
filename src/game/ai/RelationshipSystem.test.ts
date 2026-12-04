/**
 * Tests for RelationshipSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { PLAYER_ID, RelationshipSystem } from "./RelationshipSystem";
import {
  DEFAULT_RELATIONSHIP,
  RELATIONSHIP_ACTION_EFFECTS,
  RELATIONSHIP_STATS,
} from "../data/relationshipRates";
import type { RelationshipAction } from "../data/relationshipRates";
import { elderRowan } from "../data/npcs/elderRowan";
import type { NpcData, NpcRelationship } from "../data/npcTypes";

const ROWAN = elderRowan.profile.id;

function makeNpc(id: string, relationships: NpcRelationship[] = []): NpcData {
  return {
    profile: { ...elderRowan.profile, id },
    state: { ...elderRowan.state, npcId: id, relationships },
  };
}

function setup(...npcs: NpcData[]): RelationshipSystem {
  const system = new RelationshipSystem();
  for (const npc of npcs.length ? npcs : [elderRowan]) system.registerNpc(npc);
  return system;
}

const startingToward = (
  targetId: string,
  affinity: number,
  trust: number,
): NpcRelationship => ({
  targetId,
  kind: "friend",
  affinity,
  trust,
  notes: "",
});

describe("RelationshipSystem: initialization", () => {
  it("reads untouched pairs as the defaults, for the player and for NPCs", () => {
    const system = setup(elderRowan, makeNpc("mira"));

    assert.deepEqual(
      system.getRelationship(ROWAN, PLAYER_ID),
      DEFAULT_RELATIONSHIP,
    );
    assert.deepEqual(
      system.getRelationship(PLAYER_ID, ROWAN),
      DEFAULT_RELATIONSHIP,
    );
    assert.deepEqual(
      system.getRelationship(ROWAN, "mira"),
      DEFAULT_RELATIONSHIP,
    );
    assert.deepEqual(system.getRelationshipsOf(ROWAN), []);
  });

  it("copies starting relationships, mapping affinity -100..100 to 0..100", () => {
    const rowan = makeNpc("rowan-2", [
      startingToward("mira", 40, 65),
      startingToward(PLAYER_ID, -100, 10),
    ]);
    const system = setup(rowan, makeNpc("mira"));

    assert.deepEqual(system.getRelationship("rowan-2", "mira"), {
      affinity: 70,
      trust: 65,
      respect: DEFAULT_RELATIONSHIP.respect,
      familiarity: DEFAULT_RELATIONSHIP.familiarity,
    });
    assert.equal(system.getRelationship("rowan-2", PLAYER_ID).affinity, 0);
    assert.deepEqual(
      system.getRelationshipsOf("rowan-2").map((entry) => entry.targetId),
      ["mira", PLAYER_ID],
    );
  });

  it("rejects duplicate registration, unknown ids, and self relationships", () => {
    const system = setup();

    assert.throws(() => system.registerNpc(elderRowan), /already registered/);
    assert.throws(
      () => system.getRelationship(ROWAN, "nobody"),
      /not registered/,
    );
    assert.throws(() => system.getRelationship(ROWAN, ROWAN), /itself/);
    assert.throws(
      () => system.registerNpc(makeNpc("bad", [startingToward("x", NaN, 50)])),
      /invalid value/,
    );
  });
});

describe("RelationshipSystem: updates", () => {
  const actions = Object.keys(
    RELATIONSHIP_ACTION_EFFECTS,
  ) as RelationshipAction[];

  it("applies each action's configured change", () => {
    for (const action of actions) {
      const system = setup();
      const result = system.applyAction(ROWAN, PLAYER_ID, action);
      const effect = RELATIONSHIP_ACTION_EFFECTS[action];

      for (const stat of RELATIONSHIP_STATS) {
        const expected = Math.min(
          100,
          Math.max(0, DEFAULT_RELATIONSHIP[stat] + (effect[stat] ?? 0)),
        );
        assert.equal(result[stat], expected, `${action} ${stat}`);
      }
      assert.deepEqual(system.getRelationship(ROWAN, PLAYER_ID), result);
    }
  });

  it("makes good actions better and bad actions worse", () => {
    const system = setup();

    const gift = system.applyAction(ROWAN, PLAYER_ID, "gift");
    assert.ok(gift.affinity > DEFAULT_RELATIONSHIP.affinity);

    const betrayal = system.applyAction(ROWAN, PLAYER_ID, "betrayal");
    assert.ok(betrayal.trust < gift.trust);
    assert.ok(betrayal.respect < gift.respect);
  });

  it("scales a change by intensity", () => {
    const system = setup();
    const result = system.applyAction(ROWAN, PLAYER_ID, "conversation", 2);

    assert.equal(result.familiarity, DEFAULT_RELATIONSHIP.familiarity + 6);
    assert.throws(
      () => system.applyAction(ROWAN, PLAYER_ID, "gift", -1),
      /intensity/,
    );
    assert.throws(
      () => system.applyAction(ROWAN, PLAYER_ID, "gift", NaN),
      /intensity/,
    );
  });

  it("uses a custom effects table", () => {
    const system = new RelationshipSystem({
      ...RELATIONSHIP_ACTION_EFFECTS,
      gift: { respect: 10 },
    });
    system.registerNpc(elderRowan);

    const result = system.applyAction(ROWAN, PLAYER_ID, "gift");
    assert.equal(result.respect, DEFAULT_RELATIONSHIP.respect + 10);
    assert.equal(result.affinity, DEFAULT_RELATIONSHIP.affinity);
  });

  it("rejects an unknown action and changes nothing on a bad adjust", () => {
    const system = setup();

    assert.throws(
      () => system.applyAction(ROWAN, PLAYER_ID, "hug" as RelationshipAction),
      /unknown action/,
    );
    assert.throws(
      () => system.adjust(ROWAN, PLAYER_ID, { affinity: 5, trust: NaN }),
      /finite/,
    );
    assert.deepEqual(
      system.getRelationship(ROWAN, PLAYER_ID),
      DEFAULT_RELATIONSHIP,
    );
  });

  it("is deterministic: the same actions give the same result", () => {
    const run = () => {
      const system = setup();
      for (const action of [
        "conversation",
        "help",
        "brokenPromise",
        "gift",
      ] as const) {
        system.applyAction(ROWAN, PLAYER_ID, action);
      }
      return system.getRelationship(ROWAN, PLAYER_ID);
    };

    assert.deepEqual(run(), run());
  });
});

describe("RelationshipSystem: clamping", () => {
  it("never goes above 100", () => {
    const system = setup();
    for (let i = 0; i < 50; i++) system.applyAction(ROWAN, PLAYER_ID, "help");

    for (const stat of RELATIONSHIP_STATS) {
      assert.ok(system.getRelationship(ROWAN, PLAYER_ID)[stat] <= 100);
    }
    assert.equal(system.getRelationship(ROWAN, PLAYER_ID).trust, 100);
  });

  it("never goes below 0", () => {
    const system = setup();
    for (let i = 0; i < 10; i++)
      system.applyAction(ROWAN, PLAYER_ID, "betrayal");

    for (const stat of RELATIONSHIP_STATS) {
      assert.ok(system.getRelationship(ROWAN, PLAYER_ID)[stat] >= 0);
    }
    assert.equal(system.getRelationship(ROWAN, PLAYER_ID).trust, 0);
  });

  it("clamps huge manual changes", () => {
    const system = setup();

    assert.equal(
      system.adjust(ROWAN, PLAYER_ID, { affinity: 1e9 }).affinity,
      100,
    );
    assert.equal(
      system.adjust(ROWAN, PLAYER_ID, { affinity: -1e9 }).affinity,
      0,
    );
  });
});

describe("RelationshipSystem: independent values", () => {
  it("changes one stat without touching the others", () => {
    const system = setup();
    system.adjust(ROWAN, PLAYER_ID, { trust: 20 });

    assert.deepEqual(system.getRelationship(ROWAN, PLAYER_ID), {
      ...DEFAULT_RELATIONSHIP,
      trust: DEFAULT_RELATIONSHIP.trust + 20,
    });
  });

  it("lets stats move in opposite directions", () => {
    const system = setup();
    system.applyAction(ROWAN, PLAYER_ID, "gift");
    const after = system.applyAction(ROWAN, PLAYER_ID, "brokenPromise");

    assert.ok(after.trust < DEFAULT_RELATIONSHIP.trust);
    assert.ok(after.familiarity > DEFAULT_RELATIONSHIP.familiarity);
  });

  it("keeps each direction separate", () => {
    const system = setup(elderRowan, makeNpc("mira"));
    system.applyAction(ROWAN, PLAYER_ID, "gift");
    system.applyAction(ROWAN, "mira", "betrayal");

    assert.deepEqual(
      system.getRelationship(PLAYER_ID, ROWAN),
      DEFAULT_RELATIONSHIP,
    );
    assert.deepEqual(
      system.getRelationship("mira", ROWAN),
      DEFAULT_RELATIONSHIP,
    );
    assert.ok(system.getRelationship(ROWAN, PLAYER_ID).affinity > 50);
    assert.ok(system.getRelationship(ROWAN, "mira").affinity < 50);
  });
});

describe("RelationshipSystem: multiple NPCs", () => {
  it("tracks every NPC's relationships separately", () => {
    const system = setup(elderRowan, makeNpc("mira"), makeNpc("tomas"));

    system.applyAction(ROWAN, PLAYER_ID, "help");
    system.applyAction("mira", PLAYER_ID, "betrayal");
    system.applyAction("mira", "tomas", "conversation");

    assert.ok(system.getRelationship(ROWAN, PLAYER_ID).trust > 50);
    assert.ok(system.getRelationship("mira", PLAYER_ID).trust < 50);
    assert.deepEqual(
      system.getRelationship("tomas", PLAYER_ID),
      DEFAULT_RELATIONSHIP,
    );
    assert.deepEqual(
      system.getRelationship("tomas", "mira"),
      DEFAULT_RELATIONSHIP,
    );
    assert.equal(system.getRelationship("mira", "tomas").familiarity, 3);
    assert.deepEqual(
      system.getRelationshipsOf("mira").map((entry) => entry.targetId),
      [PLAYER_ID, "tomas"],
    );
  });

  it("removes an NPC's relationships when it is unregistered", () => {
    const system = setup(elderRowan, makeNpc("mira"));
    system.applyAction(ROWAN, "mira", "gift");

    assert.equal(system.unregisterNpc("mira"), true);
    assert.equal(system.unregisterNpc("mira"), false);
    assert.deepEqual(system.getRelationshipsOf(ROWAN), []);
    assert.throws(
      () => system.getRelationship(ROWAN, "mira"),
      /not registered/,
    );
  });
});

describe("RelationshipSystem: shared data protection", () => {
  it("never changes the shared NPC data", () => {
    const withStart = makeNpc("mira", [startingToward(ROWAN, 20, 60)]);
    const before = JSON.stringify([elderRowan, withStart]);
    const system = setup(elderRowan, withStart);

    system.applyAction(ROWAN, PLAYER_ID, "gift");
    system.applyAction("mira", ROWAN, "betrayal");
    system.adjust("mira", PLAYER_ID, { respect: 30 });

    assert.equal(JSON.stringify([elderRowan, withStart]), before);
  });

  it("returns copies that cannot change the system", () => {
    const system = setup();
    const read = system.getRelationship(ROWAN, PLAYER_ID);
    read.affinity = 0;
    const changed = system.applyAction(ROWAN, PLAYER_ID, "gift");
    changed.trust = 0;

    assert.equal(system.getRelationship(ROWAN, PLAYER_ID).affinity, 58);
    assert.equal(system.getRelationship(ROWAN, PLAYER_ID).trust, 52);
    assert.equal(DEFAULT_RELATIONSHIP.affinity, 50);
    assert.ok(Object.isFrozen(DEFAULT_RELATIONSHIP));
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/RelationshipSystem.test.js
 */
