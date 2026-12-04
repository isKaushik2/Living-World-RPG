/**
 * Tests for MemorySystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MemorySystem } from "./MemorySystem";
import type { MemoryInput } from "./MemorySystem";
import { PLAYER_ID } from "./RelationshipSystem";
import {
  DEFAULT_MEMORY_IMPORTANCE,
  MEMORY_CATEGORIES,
} from "../data/memoryLimits";
import { elderRowan } from "../data/npcs/elderRowan";
import type { NpcData } from "../data/npcTypes";

const ROWAN = elderRowan.profile.id;

function makeNpc(id: string): NpcData {
  return {
    profile: { ...elderRowan.profile, id },
    state: { ...elderRowan.state, npcId: id },
  };
}

function setup(
  options?: ConstructorParameters<typeof MemorySystem>[0],
  ...npcs: NpcData[]
): MemorySystem {
  const system = new MemorySystem(options);
  for (const npc of npcs.length ? npcs : [elderRowan]) system.registerNpc(npc);
  return system;
}

function input(overrides: Partial<MemoryInput> = {}): MemoryInput {
  return {
    description: "The player helped repair the well.",
    gameTime: 10,
    category: "player",
    importance: 70,
    participants: [PLAYER_ID],
    ...overrides,
  };
}

function descriptions(
  system: MemorySystem,
  npcId = ROWAN,
  query = {},
): string[] {
  return system.getMemories(npcId, query).map((memory) => memory.description);
}

describe("MemorySystem: creation", () => {
  it("stores a memory with all its fields", () => {
    const system = setup();
    const result = system.remember(
      ROWAN,
      input({ participants: ["tomas", PLAYER_ID] }),
    );

    assert.equal(result.status, "added");
    assert.ok(result.status === "added");
    assert.deepEqual(result.memory, {
      id: `${ROWAN}:memory-1`,
      description: "The player helped repair the well.",
      gameTime: 10,
      importance: 70,
      category: "player",
      participants: [PLAYER_ID, "tomas"],
      source: "experienced",
      learnedFrom: null,
    });
  });

  it("uses defaults, a given id, and the learned source", () => {
    const system = setup();
    const result = system.remember(ROWAN, {
      id: "well-story",
      description: "  The well was dug long ago. ",
      gameTime: 3,
      category: "story",
      source: "learned",
      learnedFrom: "mira",
    });

    assert.ok(result.status === "added");
    assert.equal(result.memory.id, "well-story");
    assert.equal(result.memory.description, "The well was dug long ago.");
    assert.equal(result.memory.importance, DEFAULT_MEMORY_IMPORTANCE);
    assert.deepEqual(result.memory.participants, []);
    assert.equal(result.memory.learnedFrom, "mira");
  });

  it("clamps importance to 0-100 and sorts participants without repeats", () => {
    const system = setup();
    const high = system.remember(
      ROWAN,
      input({ description: "a", importance: 500 }),
    );
    const low = system.remember(
      ROWAN,
      input({
        description: "b",
        importance: -5,
        participants: ["z", "a", "z"],
      }),
    );

    assert.ok(high.status === "added" && low.status === "added");
    assert.equal(high.memory.importance, 100);
    assert.equal(low.memory.importance, 0);
    assert.deepEqual(low.memory.participants, ["a", "z"]);
  });

  it("rejects invalid input and unknown NPCs", () => {
    const system = setup();

    assert.throws(
      () => system.remember(ROWAN, input({ description: "  " })),
      /description/,
    );
    assert.throws(
      () => system.remember(ROWAN, input({ category: "dream" as never })),
      /category/,
    );
    assert.throws(
      () => system.remember(ROWAN, input({ gameTime: NaN })),
      /gameTime/,
    );
    assert.throws(
      () => system.remember(ROWAN, input({ importance: NaN })),
      /importance/,
    );
    assert.throws(() => system.remember(ROWAN, input({ id: " " })), /id/);
    assert.throws(
      () => system.remember(ROWAN, input({ participants: [""] })),
      /participant/,
    );
    assert.throws(
      () => system.remember(ROWAN, input({ learnedFrom: "mira" })),
      /learnedFrom/,
    );
    assert.throws(() => system.remember("nobody", input()), /not registered/);
    assert.throws(() => system.registerNpc(elderRowan), /already registered/);
    assert.equal(system.getMemories(ROWAN).length, 0);
  });
});

describe("MemorySystem: retrieval", () => {
  function filled(): MemorySystem {
    const system = setup();
    system.remember(
      ROWAN,
      input({ description: "first", gameTime: 1, importance: 30 }),
    );
    system.remember(
      ROWAN,
      input({ description: "second", gameTime: 5, importance: 90 }),
    );
    system.remember(
      ROWAN,
      input({ description: "third", gameTime: 5, importance: 60 }),
    );
    return system;
  }

  it("gets one memory by id, or null", () => {
    const system = filled();
    const [newest] = system.getMemories(ROWAN);

    assert.equal(system.getMemory(ROWAN, newest.id), newest);
    assert.equal(system.getMemory(ROWAN, "missing"), null);
  });

  it("sorts newest first by default, with ties by order added", () => {
    assert.deepEqual(descriptions(filled()), ["third", "second", "first"]);
  });

  it("can sort oldest first or by importance, and limit the count", () => {
    const system = filled();

    assert.deepEqual(descriptions(system, ROWAN, { sort: "oldest" }), [
      "first",
      "second",
      "third",
    ]);
    assert.deepEqual(descriptions(system, ROWAN, { sort: "importance" }), [
      "second",
      "third",
      "first",
    ]);
    assert.deepEqual(
      descriptions(system, ROWAN, { sort: "importance", limit: 1 }),
      ["second"],
    );
    assert.deepEqual(descriptions(system, ROWAN, { limit: 0 }), []);
  });
});

describe("MemorySystem: filtering", () => {
  function filled(): MemorySystem {
    const system = setup();
    system.remember(ROWAN, {
      description: "gift",
      gameTime: 2,
      category: "player",
      importance: 40,
      participants: [PLAYER_ID],
    });
    system.remember(ROWAN, {
      description: "gossip",
      gameTime: 6,
      category: "social",
      importance: 20,
      participants: ["mira", "tomas"],
      source: "learned",
      learnedFrom: "mira",
    });
    system.remember(ROWAN, {
      description: "founding",
      gameTime: 9,
      category: "story",
      importance: 95,
    });
    system.remember(ROWAN, {
      description: "wife",
      gameTime: 12,
      category: "personal",
      importance: 100,
    });
    return system;
  }

  it("filters by category", () => {
    const system = filled();
    for (const category of MEMORY_CATEGORIES) {
      const found = system.getMemories(ROWAN, { category });
      assert.equal(found.length, 1);
      assert.equal(found[0].category, category);
    }
  });

  it("filters by participant, importance, time range and source", () => {
    const system = filled();

    assert.deepEqual(descriptions(system, ROWAN, { participantId: "tomas" }), [
      "gossip",
    ]);
    assert.deepEqual(descriptions(system, ROWAN, { minImportance: 95 }), [
      "wife",
      "founding",
    ]);
    assert.deepEqual(descriptions(system, ROWAN, { since: 6, until: 9 }), [
      "founding",
      "gossip",
    ]);
    assert.deepEqual(descriptions(system, ROWAN, { source: "learned" }), [
      "gossip",
    ]);
  });

  it("requires every set field to match", () => {
    const system = filled();

    assert.deepEqual(
      descriptions(system, ROWAN, { category: "social", minImportance: 50 }),
      [],
    );
    assert.deepEqual(
      descriptions(system, ROWAN, {
        category: "social",
        participantId: "mira",
      }),
      ["gossip"],
    );
  });
});

describe("MemorySystem: duplicate prevention", () => {
  it("returns the stored memory for the same event", () => {
    const system = setup();
    const first = system.remember(ROWAN, input());
    assert.ok(first.status === "added");

    const again = system.remember(
      ROWAN,
      input({
        description: "  the PLAYER helped   repair the well. ",
        participants: [PLAYER_ID, PLAYER_ID],
        importance: 5,
      }),
    );

    assert.equal(again.status, "duplicate");
    assert.ok(again.status === "duplicate");
    assert.equal(again.memory, first.memory);
    assert.equal(system.getMemories(ROWAN).length, 1);
    assert.equal(system.getMemories(ROWAN)[0].importance, 70);
  });

  it("treats the same text at another time, in another category, or with other people as new", () => {
    const system = setup();
    system.remember(ROWAN, input());

    for (const change of [
      { gameTime: 11 },
      { category: "social" as const },
      { participants: [PLAYER_ID, "mira"] },
    ]) {
      assert.equal(system.remember(ROWAN, input(change)).status, "added");
    }
    assert.equal(system.getMemories(ROWAN).length, 4);
  });

  it("treats a repeated explicit id as a duplicate", () => {
    const system = setup();
    system.remember(ROWAN, input({ id: "m1" }));

    const again = system.remember(
      ROWAN,
      input({ id: "m1", description: "different" }),
    );
    assert.equal(again.status, "duplicate");
    assert.equal(system.getMemories(ROWAN).length, 1);
  });
});

describe("MemorySystem: retention", () => {
  it("forgets the least important memory when over the limit", () => {
    const system = setup({ maxMemoriesPerNpc: 3 });
    system.remember(
      ROWAN,
      input({ description: "a", importance: 50, gameTime: 1 }),
    );
    system.remember(
      ROWAN,
      input({ description: "b", importance: 20, gameTime: 2 }),
    );
    system.remember(
      ROWAN,
      input({ description: "c", importance: 80, gameTime: 3 }),
    );

    const result = system.remember(
      ROWAN,
      input({ description: "d", importance: 60, gameTime: 4 }),
    );

    assert.equal(result.status, "added");
    assert.deepEqual(descriptions(system, ROWAN, { sort: "oldest" }), [
      "a",
      "c",
      "d",
    ]);
  });

  it("forgets the oldest of equally important memories", () => {
    const system = setup({ maxMemoriesPerNpc: 2 });
    system.remember(ROWAN, input({ description: "old", gameTime: 1 }));
    system.remember(ROWAN, input({ description: "mid", gameTime: 5 }));
    system.remember(ROWAN, input({ description: "new", gameTime: 9 }));

    assert.deepEqual(descriptions(system, ROWAN, { sort: "oldest" }), [
      "mid",
      "new",
    ]);
  });

  it("drops a new memory that is weaker than everything kept", () => {
    const system = setup({ maxMemoriesPerNpc: 2 });
    system.remember(
      ROWAN,
      input({ description: "a", importance: 90, gameTime: 1 }),
    );
    system.remember(
      ROWAN,
      input({ description: "b", importance: 80, gameTime: 2 }),
    );

    const result = system.remember(
      ROWAN,
      input({ description: "trivia", importance: 5, gameTime: 3 }),
    );

    assert.equal(result.status, "dropped");
    assert.deepEqual(descriptions(system, ROWAN, { sort: "oldest" }), [
      "a",
      "b",
    ]);
  });

  it("applies per-category limits", () => {
    const system = setup({ maxMemoriesPerCategory: { social: 1 } });
    system.remember(
      ROWAN,
      input({ description: "s1", category: "social", importance: 10 }),
    );
    system.remember(
      ROWAN,
      input({ description: "s2", category: "social", importance: 30 }),
    );
    system.remember(
      ROWAN,
      input({ description: "p1", category: "player", importance: 5 }),
    );

    assert.deepEqual(descriptions(system, ROWAN, { sort: "oldest" }), [
      "s2",
      "p1",
    ]);
  });

  it("limits each NPC separately and validates the limits", () => {
    const system = setup({ maxMemoriesPerNpc: 1 }, elderRowan, makeNpc("mira"));
    system.remember(ROWAN, input({ description: "a" }));
    system.remember("mira", input({ description: "b" }));

    assert.equal(system.getMemories(ROWAN).length, 1);
    assert.equal(system.getMemories("mira").length, 1);
    assert.throws(
      () => new MemorySystem({ maxMemoriesPerNpc: 0 }),
      /maxMemoriesPerNpc/,
    );
    assert.throws(
      () => new MemorySystem({ maxMemoriesPerCategory: { story: 1.5 } }),
      /story/,
    );
  });

  it("is deterministic: the same additions keep the same memories", () => {
    const run = () => {
      const system = setup({ maxMemoriesPerNpc: 3 });
      for (let i = 0; i < 10; i++) {
        system.remember(
          ROWAN,
          input({
            description: `m${i}`,
            gameTime: i % 4,
            importance: (i * 37) % 100,
          }),
        );
      }
      return system.getMemories(ROWAN, { sort: "importance" });
    };

    assert.deepEqual(run(), run());
  });
});

describe("MemorySystem: forgetting", () => {
  it("forgets one memory by id", () => {
    const system = setup();
    const result = system.remember(ROWAN, input());
    assert.ok(result.status === "added");

    assert.equal(system.forget(ROWAN, result.memory.id), true);
    assert.equal(system.forget(ROWAN, result.memory.id), false);
    assert.equal(system.getMemory(ROWAN, result.memory.id), null);
  });

  it("forgets every memory that matches a filter", () => {
    const system = setup();
    system.remember(ROWAN, input({ description: "a", category: "social" }));
    system.remember(ROWAN, input({ description: "b", category: "social" }));
    system.remember(ROWAN, input({ description: "c", category: "story" }));

    assert.equal(system.forgetWhere(ROWAN, { category: "social" }), 2);
    assert.deepEqual(descriptions(system), ["c"]);
  });

  it("lets a forgotten event be remembered again, with a new id", () => {
    const system = setup();
    const first = system.remember(ROWAN, input());
    assert.ok(first.status === "added");
    system.forget(ROWAN, first.memory.id);

    const second = system.remember(ROWAN, input());
    assert.ok(second.status === "added");
    assert.notEqual(second.memory.id, first.memory.id);
  });

  it("forgets everything when an NPC is unregistered", () => {
    const system = setup();
    system.remember(ROWAN, input());

    assert.equal(system.unregisterNpc(ROWAN), true);
    assert.equal(system.unregisterNpc(ROWAN), false);
    assert.throws(() => system.getMemories(ROWAN), /not registered/);
  });
});

describe("MemorySystem: NPC isolation", () => {
  it("keeps each NPC's memories to itself", () => {
    const system = setup(
      undefined,
      elderRowan,
      makeNpc("mira"),
      makeNpc("tomas"),
    );

    system.remember(ROWAN, input({ description: "rowan only" }));
    system.remember("mira", input({ description: "mira only" }));

    assert.deepEqual(descriptions(system, ROWAN), ["rowan only"]);
    assert.deepEqual(descriptions(system, "mira"), ["mira only"]);
    assert.deepEqual(descriptions(system, "tomas"), []);
  });

  it("does not share an event even when another NPC took part in it", () => {
    const system = setup(undefined, elderRowan, makeNpc("mira"));
    system.remember(
      ROWAN,
      input({ description: "talked", participants: ["mira"] }),
    );

    assert.deepEqual(descriptions(system, "mira"), []);
  });

  it("only knows what it is told: learning is an explicit add", () => {
    const system = setup(undefined, elderRowan, makeNpc("mira"));
    const told = system.remember(
      ROWAN,
      input({ description: "secret", participants: ["mira"] }),
    );
    assert.ok(told.status === "added");

    system.remember("mira", {
      description: told.memory.description,
      gameTime: 11,
      category: "social",
      source: "learned",
      learnedFrom: ROWAN,
    });

    assert.deepEqual(
      system
        .getMemories("mira", { source: "learned" })
        .map((m) => m.learnedFrom),
      [ROWAN],
    );
    assert.equal(
      system.getMemories("mira", { source: "experienced" }).length,
      0,
    );
  });

  it("forgetting or limits for one NPC do not touch another", () => {
    const system = setup({ maxMemoriesPerNpc: 1 }, elderRowan, makeNpc("mira"));
    const a = system.remember(ROWAN, input());
    system.remember("mira", input());
    assert.ok(a.status === "added");

    assert.equal(system.forget("mira", a.memory.id), false);
    assert.equal(system.forget(ROWAN, a.memory.id), true);
    assert.equal(system.getMemories("mira").length, 1);
  });
});

describe("MemorySystem: shared data protection", () => {
  it("never changes the shared NPC data", () => {
    const before = JSON.stringify(elderRowan);
    const system = setup();

    system.remember(ROWAN, input());
    system.remember(ROWAN, input({ description: "other", importance: 1 }));
    system.forgetWhere(ROWAN, { category: "player" });

    assert.equal(JSON.stringify(elderRowan), before);
  });

  it("returns frozen memories and ignores later changes to the input", () => {
    const system = setup();
    const participants = [PLAYER_ID];
    const result = system.remember(ROWAN, input({ participants }));
    assert.ok(result.status === "added");

    participants.push("mira");

    assert.deepEqual(result.memory.participants, [PLAYER_ID]);
    assert.ok(Object.isFrozen(result.memory));
    assert.ok(Object.isFrozen(result.memory.participants));
    assert.throws(() => {
      (result.memory as { importance: number }).importance = 0;
    }, TypeError);
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/MemorySystem.test.js
 */
