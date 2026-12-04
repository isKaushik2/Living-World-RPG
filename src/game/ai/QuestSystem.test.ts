/**
 * Tests for QuestSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DialogueSystem } from "./DialogueSystem";
import { MemorySystem } from "./MemorySystem";
import { NeedsSystem } from "./NeedsSystem";
import { QuestSystem } from "./QuestSystem";
import { PLAYER_ID, RelationshipSystem } from "./RelationshipSystem";
import { elderRowan } from "../data/npcs/elderRowan";
import { elderRowanDialogue } from "../data/npcs/elderRowanDialogue";
import {
  FORGOTTEN_RECORD_FACTS,
  FORGOTTEN_RECORD_QUEST_ID,
  theForgottenRecord,
} from "../data/quests/theForgottenRecord";
import type { NpcData } from "../data/npcTypes";
import type {
  QuestContext,
  QuestDefinition,
  QuestEffect,
  QuestUpdate,
} from "../data/questTypes";

const ROWAN = elderRowan.profile.id;
const RECORD = FORGOTTEN_RECORD_QUEST_ID;

function at(nowGameHours: number): QuestContext {
  return { nowGameHours };
}

function makeNpc(id: string): NpcData {
  return {
    profile: { ...elderRowan.profile, id },
    state: { ...elderRowan.state, npcId: id, relationships: [] },
  };
}

interface World {
  quests: QuestSystem;
  relationships: RelationshipSystem;
  memory: MemorySystem;
}

function setup(definitions: QuestDefinition[] = [theForgottenRecord]): World {
  const relationships = new RelationshipSystem();
  const memory = new MemorySystem();
  for (const npc of [elderRowan, makeNpc("mira")]) {
    relationships.registerNpc(npc);
    memory.registerNpc(npc);
  }
  const quests = new QuestSystem({ relationships, memory }, definitions);
  quests.refresh(at(0)); // quests with no prerequisites unlock right away
  return { quests, relationships, memory };
}

/** Raises Rowan's trust and familiarity enough to unlock the quest. */
function earnTrust(
  world: World,
  trustLevel: "enough" | "high" = "enough",
): void {
  for (let i = 0; i < 8; i += 1) {
    world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
  }
  world.relationships.applyAction(
    ROWAN,
    PLAYER_ID,
    "help",
    trustLevel === "high" ? 6 : 2,
  );
}

/** Unlocks and starts The Forgotten Record, then asks Rowan and finds the record. */
function reachDecision(world: World, now = 10): void {
  world.quests.refresh(at(now));
  world.quests.startQuest(RECORD, at(now));
  world.quests.progressObjective(RECORD, "ask-rowan", at(now));
  world.quests.progressObjective(RECORD, "find-record", at(now), 3);
}

function types(update: QuestUpdate): string[] {
  return update.events.map((event) => event.type);
}

function effectTypes(update: QuestUpdate): string[] {
  return update.effects.map((effect) => effect.type);
}

/** A tiny quest for generic tests. */
function mini(
  id: string,
  overrides: Partial<QuestDefinition> = {},
): QuestDefinition {
  return {
    id,
    title: id,
    description: id,
    objectives: [{ id: "step", description: "Do the step." }],
    outcomes: [{ id: "done", description: "Done.", result: "completed" }],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------

describe("QuestSystem lifecycle", () => {
  it("starts locked and unlocks when Rowan trusts the player", () => {
    const world = setup();
    assert.equal(world.quests.getQuest(RECORD).state, "locked");

    const early = world.quests.refresh(at(1));
    assert.deepEqual(early.events, []);
    assert.equal(world.quests.getQuest(RECORD).state, "locked");

    earnTrust(world);
    const update = world.quests.refresh(at(2));

    assert.deepEqual(update.events, [
      { type: "questUnlocked", questId: RECORD, gameTime: 2 },
    ]);
    assert.equal(world.quests.getQuest(RECORD).state, "available");
  });

  it("runs the whole lifecycle: unlock, start, progress, complete", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));

    const started = world.quests.startQuest(RECORD, at(5));
    assert.deepEqual(types(started), ["questStarted"]);
    assert.equal(world.quests.getQuest(RECORD).state, "active");
    assert.equal(world.quests.getQuest(RECORD).startedAtGameHours, 5);

    world.quests.progressObjective(RECORD, "ask-rowan", at(6));
    world.quests.progressObjective(RECORD, "find-record", at(7), 3);
    // Sharing or keeping the record already needs nothing more.
    assert.equal(world.quests.getQuest(RECORD).readyToComplete, true);

    world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(8));
    world.quests.progressObjective(RECORD, "return-record", at(9));
    assert.equal(world.quests.getQuest(RECORD).readyToComplete, true);

    const done = world.quests.completeQuest(RECORD, at(10));
    const snapshot = world.quests.getQuest(RECORD);

    assert.ok(types(done).includes("questCompleted"));
    assert.equal(snapshot.state, "completed");
    assert.equal(snapshot.outcomeId, "restored");
    assert.equal(snapshot.endedAtGameHours, 10);
    assert.equal(snapshot.readyToComplete, false);
  });

  it("can fail an active quest, with a fitting failed outcome", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));
    world.quests.startQuest(RECORD, at(2));

    const update = world.quests.failQuest(RECORD, at(3));

    assert.equal(world.quests.getQuest(RECORD).state, "failed");
    assert.equal(world.quests.getQuest(RECORD).outcomeId, "abandoned");
    assert.deepEqual(types(update), ["flagSet", "questFailed"]);
    assert.deepEqual(world.quests.getStoryFlags(), {
      "record-abandoned": true,
    });
  });

  it("fails by itself when failConditions pass, choosing the matching outcome", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));
    world.quests.startQuest(RECORD, at(2));
    assert.deepEqual(world.quests.refresh(at(3)).events, []);

    // Rowan loses faith in the player.
    world.relationships.applyAction(ROWAN, PLAYER_ID, "betrayal", 2);
    const update = world.quests.refresh(at(4));

    assert.equal(world.quests.getQuest(RECORD).state, "failed");
    assert.equal(world.quests.getQuest(RECORD).outcomeId, "lost-faith");
    assert.ok(types(update).includes("questFailed"));
    assert.equal(world.quests.getStoryFlags()["rowan-withdrew-request"], true);
  });

  it("lists quests by state and in registration order", () => {
    const world = setup([mini("b"), mini("a")]);

    assert.deepEqual(
      world.quests.getAllQuests().map((q) => q.id),
      ["b", "a"],
    );
    assert.deepEqual(
      world.quests.getQuestsByState("available").map((q) => q.id),
      ["b", "a"],
    );
    assert.deepEqual(world.quests.getQuestsByState("active"), []);
  });
});

describe("QuestSystem prerequisites", () => {
  it("needs both trust and familiarity", () => {
    const world = setup();

    // Trust only.
    world.relationships.applyAction(ROWAN, PLAYER_ID, "help", 2);
    world.quests.refresh(at(1));
    assert.equal(world.quests.getQuest(RECORD).state, "locked");

    // Add familiarity.
    for (let i = 0; i < 8; i += 1) {
      world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
    }
    world.quests.refresh(at(2));
    assert.equal(world.quests.getQuest(RECORD).state, "available");
  });

  it("requires the giver to know about the record", () => {
    const world = setup([
      mini("needs-knowledge", {
        prerequisites: [{ type: "knows", npcId: "mira", factId: "secret" }],
        knowledge: [
          { id: "secret", description: "A secret.", knownBy: [ROWAN] },
        ],
      }),
    ]);

    world.quests.refresh(at(1));
    assert.equal(world.quests.getQuest("needs-knowledge").state, "locked");
  });

  it("unlocks quests that depend on another quest, in the same call", () => {
    const world = setup([
      mini("first"),
      mini("second", {
        prerequisites: [{ type: "quest", questId: "first", is: ["completed"] }],
      }),
      mini("third", {
        prerequisites: [
          { type: "quest", questId: "second", is: ["completed"] },
        ],
      }),
    ]);
    world.quests.refresh(at(1));
    assert.deepEqual(
      world.quests.getQuestsByState("locked").map((q) => q.id),
      ["second", "third"],
    );

    world.quests.startQuest("first", at(2));
    world.quests.progressObjective("first", "step", at(3));
    const update = world.quests.completeQuest("first", at(4));

    assert.deepEqual(
      update.events
        .filter((e) => e.type === "questUnlocked")
        .map((e) => (e as { questId: string }).questId),
      ["second"],
    );
    assert.equal(world.quests.getQuest("second").state, "available");
    assert.equal(world.quests.getQuest("third").state, "locked");
  });

  it("stays unlocked even if the conditions stop being true", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));

    world.relationships.applyAction(ROWAN, PLAYER_ID, "betrayal", 2);
    world.quests.refresh(at(2));

    assert.equal(world.quests.getQuest(RECORD).state, "available");
  });

  it("supports flags set from outside, and treats a missing NPC as 'not met'", () => {
    const world = setup([
      mini("flagged", {
        prerequisites: [{ type: "flag", key: "bridge-built" }],
      }),
      mini("ghosted", {
        prerequisites: [
          { type: "relationship", npcId: "nobody", stat: "trust", min: 0 },
        ],
      }),
    ]);

    world.quests.refresh(at(1));
    assert.equal(world.quests.getQuest("flagged").state, "locked");
    assert.equal(world.quests.getQuest("ghosted").state, "locked");

    const update = world.quests.setStoryFlag("bridge-built", true, at(2));

    assert.deepEqual(types(update), ["flagSet", "questUnlocked"]);
    assert.equal(world.quests.getQuest("flagged").state, "available");
    assert.equal(world.quests.getQuest("ghosted").state, "locked");
  });
});

describe("QuestSystem objectives", () => {
  it("tracks multi-step progress and completes at the target", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));
    world.quests.startQuest(RECORD, at(2));
    world.quests.progressObjective(RECORD, "ask-rowan", at(3));

    const first = world.quests.progressObjective(RECORD, "find-record", at(4));
    assert.deepEqual(first.events, [
      {
        type: "objectiveProgressed",
        questId: RECORD,
        objectiveId: "find-record",
        progress: 1,
        target: 3,
        gameTime: 4,
      },
    ]);
    world.quests.progressObjective(RECORD, "find-record", at(5));
    const last = world.quests.progressObjective(RECORD, "find-record", at(6));

    assert.deepEqual(types(last), [
      "objectiveProgressed",
      "objectiveCompleted",
      "flagSet",
    ]);
    const find = world.quests
      .getQuest(RECORD)
      .objectives.find((o) => o.id === "find-record")!;
    assert.deepEqual(
      [find.progress, find.target, find.completed],
      [3, 3, true],
    );
    assert.equal(world.quests.getStoryFlags()["record-found"], true);
  });

  it("clamps progress to the target", () => {
    const world = setup([
      mini("q", { objectives: [{ id: "step", description: "x", target: 3 }] }),
    ]);
    world.quests.startQuest("q", at(1));

    const update = world.quests.progressObjective("q", "step", at(2), 50);

    assert.equal(world.quests.getQuest("q").objectives[0].progress, 3);
    assert.deepEqual(types(update), [
      "objectiveProgressed",
      "objectiveCompleted",
    ]);
  });

  it("enforces objective order with `requires`", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));
    world.quests.startQuest(RECORD, at(2));

    assert.throws(
      () => world.quests.progressObjective(RECORD, "find-record", at(3)),
      /needs "ask-rowan" first/,
    );
    assert.equal(world.quests.getQuest(RECORD).objectives[1].progress, 0);
  });

  it("enforces objective conditions", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);

    // "return-record" needs the decision to hand it to Rowan.
    assert.throws(
      () => world.quests.progressObjective(RECORD, "return-record", at(11)),
      /conditions for objective "return-record".*not met/,
    );
    world.quests.decide(RECORD, "record-choice", "keep-secret", at(11));
    assert.throws(
      () => world.quests.progressObjective(RECORD, "return-record", at(12)),
      /not met/,
    );
  });

  it("rejects progress on a finished objective, bad amounts and unknown objectives", () => {
    const world = setup([mini("q")]);
    world.quests.startQuest("q", at(1));

    assert.throws(
      () => world.quests.progressObjective("q", "nope", at(2)),
      /no objective "nope"/,
    );
    for (const bad of [0, -1, NaN, Infinity]) {
      assert.throws(
        () => world.quests.progressObjective("q", "step", at(2), bad),
        /positive finite/,
      );
    }
    world.quests.progressObjective("q", "step", at(2));
    assert.throws(
      () => world.quests.progressObjective("q", "step", at(3)),
      /already complete/,
    );
  });

  it("does not need optional objectives to complete", () => {
    const world = setup([
      mini("q", {
        objectives: [
          { id: "must", description: "m" },
          { id: "extra", description: "e", optional: true },
        ],
      }),
    ]);
    world.quests.startQuest("q", at(1));
    assert.equal(world.quests.getQuest("q").readyToComplete, false);

    world.quests.progressObjective("q", "must", at(2));

    assert.equal(world.quests.getQuest("q").readyToComplete, true);
    assert.equal(world.quests.completeQuest("q", at(3)).questId, "q");
  });
});

describe("QuestSystem branching outcomes", () => {
  it("returns the item and understanding when the record goes back to Rowan", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(11));
    world.quests.progressObjective(RECORD, "return-record", at(12));

    const done = world.quests.completeQuest(RECORD, at(13));

    assert.equal(world.quests.getQuest(RECORD).outcomeId, "restored");
    assert.deepEqual(done.effects, [
      {
        type: "relationshipAction",
        npcId: ROWAN,
        action: "help",
        intensity: 2,
      },
      {
        type: "remember",
        npcId: ROWAN,
        description:
          "The player found the lost founding record and returned it to me.",
        category: "player",
        importance: 90,
        participants: ["player"],
        gameTime: 13,
      },
      {
        type: "grantKnowledge",
        npcId: ROWAN,
        factId: FORGOTTEN_RECORD_FACTS.contents,
      },
      { type: "reward", rewardType: "item", id: "founders-ledger", amount: 1 },
      { type: "reward", rewardType: "reputation", id: "village", amount: 5 },
    ]);
    assert.equal(world.quests.getStoryFlags()["record-restored"], true);
  });

  it("sharing publicly depends on how much Rowan trusts the player", () => {
    const trusted = setup();
    earnTrust(trusted, "high");
    reachDecision(trusted);
    trusted.quests.decide(
      RECORD,
      "record-choice",
      "share-with-village",
      at(11),
    );
    assert.deepEqual(trusted.quests.getAvailableOutcomes(RECORD, at(11)), [
      "shared-trusted",
      "shared-betrayed",
    ]);
    const good = trusted.quests.completeQuest(RECORD, at(12));

    const wary = setup();
    earnTrust(wary);
    reachDecision(wary);
    wary.quests.decide(RECORD, "record-choice", "share-with-village", at(11));
    assert.deepEqual(wary.quests.getAvailableOutcomes(RECORD, at(11)), [
      "shared-betrayed",
    ]);
    const bad = wary.quests.completeQuest(RECORD, at(12));

    assert.equal(trusted.quests.getQuest(RECORD).outcomeId, "shared-trusted");
    assert.equal(wary.quests.getQuest(RECORD).outcomeId, "shared-betrayed");
    assert.deepEqual(good.effects[0], {
      type: "relationshipAction",
      npcId: ROWAN,
      action: "help",
      intensity: 1,
    });
    assert.deepEqual(bad.effects[0], {
      type: "relationshipAction",
      npcId: ROWAN,
      action: "brokenPromise",
      intensity: 1,
    });
    assert.ok(good.effects.some((e) => e.type === "reward" && e.amount === 10));
    assert.ok(bad.effects.some((e) => e.type === "reward" && e.amount === 5));
  });

  it("keeping the record secret has no effect on Rowan and he learns nothing", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "keep-secret", at(11));

    const done = world.quests.completeQuest(RECORD, at(12));

    assert.equal(world.quests.getQuest(RECORD).outcomeId, "kept-secret");
    assert.deepEqual(effectTypes(done), ["custom"]);
    assert.equal(world.quests.getStoryFlags()["record-hidden"], true);
    assert.equal(
      world.quests.knows(ROWAN, FORGOTTEN_RECORD_FACTS.contents),
      false,
    );
  });

  it("different decisions on identical progress give different endings", () => {
    const endings = new Set<string>();
    for (const choice of [
      "return-to-rowan",
      "share-with-village",
      "keep-secret",
    ]) {
      const world = setup();
      earnTrust(world);
      reachDecision(world);
      world.quests.decide(RECORD, "record-choice", choice, at(11));
      if (choice === "return-to-rowan")
        world.quests.progressObjective(RECORD, "return-record", at(12));
      world.quests.completeQuest(RECORD, at(13));
      endings.add(world.quests.getQuest(RECORD).outcomeId!);
    }
    assert.deepEqual([...endings].sort(), [
      "kept-secret",
      "restored",
      "shared-betrayed",
    ]);
  });

  it("cannot complete before a decision fits, and a decision is made only once", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);

    assert.throws(
      () => world.quests.completeQuest(RECORD, at(11)),
      /no outcome .* can complete/,
    );

    world.quests.decide(RECORD, "record-choice", "keep-secret", at(11));
    assert.throws(
      () =>
        world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(12)),
      /already made/,
    );
    assert.deepEqual(world.quests.getQuest(RECORD).decisions, {
      "record-choice": "keep-secret",
    });
  });

  it("only offers a decision once its conditions pass", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));
    world.quests.startQuest(RECORD, at(2));

    assert.throws(
      () => world.quests.decide(RECORD, "record-choice", "keep-secret", at(3)),
      /not available/,
    );
    assert.throws(
      () => world.quests.decide(RECORD, "nope", "x", at(3)),
      /no decision/,
    );
    assert.throws(
      () => world.quests.decide(RECORD, "record-choice", "x", at(3)),
      /no choice/,
    );
  });

  it("lets the caller name an outcome, but only one that fits", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "share-with-village", at(11));

    assert.throws(
      () => world.quests.completeQuest(RECORD, at(12), "shared-trusted"),
      /does not fit/,
    );
    assert.throws(
      () => world.quests.completeQuest(RECORD, at(12), "restored"),
      /does not fit/,
    );
    assert.throws(
      () => world.quests.completeQuest(RECORD, at(12), "abandoned"),
      /not "completed"/,
    );
    assert.throws(
      () => world.quests.completeQuest(RECORD, at(12), "nope"),
      /no outcome "nope"/,
    );

    world.quests.completeQuest(RECORD, at(12), "shared-betrayed");
    assert.equal(world.quests.getQuest(RECORD).outcomeId, "shared-betrayed");
  });

  it("breaks priority ties by definition order", () => {
    const world = setup([
      mini("q", {
        outcomes: [
          { id: "first", description: "", result: "completed" },
          { id: "second", description: "", result: "completed" },
          { id: "winner", description: "", result: "completed", priority: 1 },
        ],
      }),
    ]);
    world.quests.startQuest("q", at(1));
    world.quests.progressObjective("q", "step", at(2));

    assert.deepEqual(world.quests.getAvailableOutcomes("q", at(2)), [
      "winner",
      "first",
      "second",
    ]);
  });
});

describe("QuestSystem conditions", () => {
  it("evaluates not / any / all / flag values / objective / memory conditions", () => {
    const world = setup([
      mini("q", {
        prerequisites: [
          { type: "not", condition: { type: "flag", key: "storm" } },
          {
            type: "any",
            conditions: [
              { type: "flag", key: "mode", equals: "easy" },
              { type: "flag", key: "mode", equals: "hard" },
            ],
          },
          {
            type: "all",
            conditions: [
              {
                type: "memory",
                npcId: ROWAN,
                category: "player",
                participant: PLAYER_ID,
                textIncludes: "WELL",
                minImportance: 50,
                count: 2,
              },
            ],
          },
        ],
      }),
    ]);

    world.quests.setStoryFlag("mode", "normal", at(1));
    assert.equal(world.quests.getQuest("q").state, "locked");
    world.quests.setStoryFlag("mode", "easy", at(2));
    assert.equal(world.quests.getQuest("q").state, "locked"); // no memories yet

    for (const [d, t] of [
      ["The player dug the well.", 1],
      ["The player fixed the well.", 2],
    ] as const) {
      world.memory.remember(ROWAN, {
        description: d,
        gameTime: t,
        category: "player",
        importance: 60,
        participants: [PLAYER_ID],
      });
    }
    world.quests.setStoryFlag("storm", true, at(3));
    assert.equal(world.quests.getQuest("q").state, "locked"); // storm blocks it

    // `flag` means "equals true", so storm=false passes `not flag storm`.
    world.quests.setStoryFlag("storm", false, at(4));
    assert.equal(world.quests.getQuest("q").state, "available");
  });

  it("supports custom rules and fails closed when one is missing", () => {
    const world = setup([
      mini("q", {
        prerequisites: [
          { type: "custom", id: "after-hour", params: { hour: 50 } },
        ],
      }),
    ]);
    world.quests.refresh(at(100));
    assert.equal(world.quests.getQuest("q").state, "locked");

    world.quests.registerCondition(
      "after-hour",
      ({ context, params }) => context.nowGameHours >= Number(params.hour),
    );
    world.quests.refresh(at(10));
    assert.equal(world.quests.getQuest("q").state, "locked");
    world.quests.refresh(at(60));
    assert.equal(world.quests.getQuest("q").state, "available");

    assert.throws(
      () => world.quests.registerCondition("after-hour", () => true),
      /already registered/,
    );
  });

  it("checks objective conditions against another quest's progress", () => {
    const world = setup([
      mini("a"),
      mini("b", {
        prerequisites: [
          { type: "objective", questId: "a", objectiveId: "step" },
        ],
      }),
    ]);
    world.quests.startQuest("a", at(1));
    assert.equal(world.quests.getQuest("b").state, "locked");

    world.quests.progressObjective("a", "step", at(2));

    assert.equal(world.quests.getQuest("b").state, "available");
  });
});

describe("QuestSystem knowledge", () => {
  it("does not let NPCs know everything about a quest", () => {
    const world = setup();

    assert.deepEqual(world.quests.getKnownFacts(ROWAN), [
      FORGOTTEN_RECORD_FACTS.exists,
      FORGOTTEN_RECORD_FACTS.lastSeen,
    ]);
    assert.equal(
      world.quests.knows(ROWAN, FORGOTTEN_RECORD_FACTS.contents),
      false,
    );
    assert.deepEqual(world.quests.getKnownFacts("mira"), []);
    assert.equal(
      world.quests.knows("mira", FORGOTTEN_RECORD_FACTS.exists),
      false,
    );
    assert.equal(world.quests.knows(ROWAN, "made-up-fact"), false);
  });

  it("reveals a fact to one NPC only, reporting it once", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(11));
    world.quests.progressObjective(RECORD, "return-record", at(12));

    const done = world.quests.completeQuest(RECORD, at(13));

    assert.ok(
      done.events.some(
        (e) =>
          e.type === "knowledgeRevealed" &&
          e.npcId === ROWAN &&
          e.factId === FORGOTTEN_RECORD_FACTS.contents,
      ),
    );
    assert.equal(
      world.quests.knows(ROWAN, FORGOTTEN_RECORD_FACTS.contents),
      true,
    );
    assert.equal(
      world.quests.knows("mira", FORGOTTEN_RECORD_FACTS.contents),
      false,
    );
  });

  it("does not report a fact the NPC already knew", () => {
    const world = setup([
      mini("q", {
        knowledge: [{ id: "f", description: "f", knownBy: [ROWAN] }],
        startEffects: [{ type: "revealFact", npcId: ROWAN, factId: "f" }],
      }),
    ]);

    const update = world.quests.startQuest("q", at(1));

    assert.deepEqual(
      update.events.map((e) => e.type),
      ["questStarted"],
    );
    assert.deepEqual(update.effects, []);
  });

  it("opens Rowan's dialogue only after the quest tells him", () => {
    const world = setup();
    const needs = new NeedsSystem();
    needs.registerNpc(elderRowan, 0);
    const dialogue = new DialogueSystem({
      relationships: world.relationships,
      memory: world.memory,
      needs,
    });
    dialogue.registerNpc(elderRowan, elderRowanDialogue);
    earnTrust(world);
    const talk = () =>
      dialogue.getTopic(ROWAN, "record-contents", {
        nowGameHours: 20,
        activity: "work",
        placeId: "village-square",
        storyFlags: world.quests.getStoryFlags(),
      });

    // He knows the record exists, but not what it says.
    assert.equal(
      dialogue.getTopic(ROWAN, "forgotten-record", {
        nowGameHours: 1,
        activity: "work",
        placeId: null,
      }).status,
      "ok",
    );
    assert.equal(talk().reason, "no-knowledge");

    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(11));
    world.quests.progressObjective(RECORD, "return-record", at(12));
    const done = world.quests.completeQuest(RECORD, at(13));
    for (const effect of done.effects) {
      if (effect.type === "grantKnowledge")
        dialogue.grantKnowledge(effect.npcId, effect.factId);
    }

    assert.equal(talk().status, "ok");
    assert.match(talk().lines[0].text, /my wife's word/);
  });
});

describe("QuestSystem effects and events", () => {
  it("only describes effects: no other system is changed", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "return-to-rowan", at(11));
    world.quests.progressObjective(RECORD, "return-record", at(12));
    const relationshipBefore = world.relationships.getRelationship(
      ROWAN,
      PLAYER_ID,
    );
    const memoriesBefore = world.memory.getMemories(ROWAN);

    const done = world.quests.completeQuest(RECORD, at(13));

    assert.ok(done.effects.length > 0);
    assert.deepEqual(
      world.relationships.getRelationship(ROWAN, PLAYER_ID),
      relationshipBefore,
    );
    assert.deepEqual(world.memory.getMemories(ROWAN), memoriesBefore);
  });

  it("keeps flags internal (events + getStoryFlags), not in the effects", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);

    assert.deepEqual(world.quests.getStoryFlags(), { "record-found": true });
    world.quests.decide(RECORD, "record-choice", "keep-secret", at(11));
    const done = world.quests.completeQuest(RECORD, at(12));

    assert.ok(
      done.events.some(
        (e) => e.type === "flagSet" && e.key === "record-hidden",
      ),
    );
    assert.ok(!effectTypes(done).includes("setFlag"));
    assert.deepEqual(world.quests.getStoryFlags(), {
      "record-found": true,
      "record-hidden": true,
    });
  });

  it("fills in game time on remember effects and runs start effects", () => {
    const world = setup([
      mini("q", {
        startEffects: [
          {
            type: "remember",
            npcId: ROWAN,
            description: "A job was given.",
            category: "player",
          },
          { type: "reward", rewardType: "gold", id: "coin", amount: 3 },
        ],
      }),
    ]);

    const update = world.quests.startQuest("q", at(42));

    assert.deepEqual(update.effects, [
      {
        type: "remember",
        npcId: ROWAN,
        description: "A job was given.",
        category: "player",
        gameTime: 42,
      },
      { type: "reward", rewardType: "gold", id: "coin", amount: 3 },
    ]);
  });

  it("returns frozen results and hands out copies of state", () => {
    const world = setup();
    earnTrust(world);
    reachDecision(world);
    world.quests.decide(RECORD, "record-choice", "keep-secret", at(11));
    const done = world.quests.completeQuest(RECORD, at(12));

    assert.ok(Object.isFrozen(done));
    assert.ok(Object.isFrozen(done.events));
    assert.ok(Object.isFrozen(done.effects[0]));
    assert.ok(Object.isFrozen(world.quests.getQuest(RECORD).objectives[0]));
    assert.ok(Object.isFrozen(world.quests.getStoryFlags()));
    assert.throws(() => {
      (world.quests.getQuest(RECORD) as { state: string }).state = "active";
    }, TypeError);
    assert.equal(world.quests.getQuest(RECORD).state, "completed");
    assert.deepEqual(JSON.parse(JSON.stringify(done)), done);
  });

  it("copies the definition so later edits to it change nothing", () => {
    const definition = mini("q");
    const world = setup([definition]);

    definition.objectives = [];
    definition.title = "changed";

    assert.equal(world.quests.getQuest("q").title, "q");
    assert.equal(world.quests.getQuest("q").objectives.length, 1);
  });
});

describe("QuestSystem invalid transitions", () => {
  it("cannot start a locked quest, or start one twice", () => {
    const world = setup();

    assert.throws(
      () => world.quests.startQuest(RECORD, at(1)),
      /it is locked, not available/,
    );

    earnTrust(world);
    world.quests.refresh(at(2));
    world.quests.startQuest(RECORD, at(3));

    assert.throws(
      () => world.quests.startQuest(RECORD, at(4)),
      /it is active, not available/,
    );
    assert.equal(world.quests.getQuest(RECORD).startedAtGameHours, 3);
  });

  it("cannot act on quests that are not active", () => {
    const world = setup();
    earnTrust(world);
    world.quests.refresh(at(1));

    // Available but not started.
    assert.throws(
      () => world.quests.progressObjective(RECORD, "ask-rowan", at(2)),
      /not active|is available, not active/,
    );
    assert.throws(
      () => world.quests.completeQuest(RECORD, at(2)),
      /available, not active/,
    );
    assert.throws(
      () => world.quests.failQuest(RECORD, at(2)),
      /available, not active/,
    );
    assert.throws(
      () => world.quests.decide(RECORD, "record-choice", "keep-secret", at(2)),
      /available, not active/,
    );
  });

  it("cannot complete or fail a quest twice, or change a finished quest", () => {
    const world = setup([mini("done"), mini("gone")]);
    world.quests.startQuest("done", at(1));
    world.quests.progressObjective("done", "step", at(2));
    world.quests.completeQuest("done", at(3));
    world.quests.startQuest("gone", at(1));
    world.quests.failQuest("gone", at(2));

    const before = JSON.stringify(world.quests.getAllQuests());
    for (const call of [
      () => world.quests.completeQuest("done", at(4)),
      () => world.quests.failQuest("done", at(4)),
      () => world.quests.startQuest("done", at(4)),
      () => world.quests.progressObjective("done", "step", at(4)),
      () => world.quests.completeQuest("gone", at(4)),
      () => world.quests.failQuest("gone", at(4)),
      () => world.quests.startQuest("gone", at(4)),
    ]) {
      assert.throws(call, /cannot .* quest .*: it is (completed|failed), not/);
    }
    assert.equal(JSON.stringify(world.quests.getAllQuests()), before);
  });

  it("cannot complete without the required objectives", () => {
    const world = setup([mini("q")]);
    world.quests.startQuest("q", at(1));

    assert.throws(
      () => world.quests.completeQuest("q", at(2)),
      /no outcome .* can complete/,
    );
    assert.equal(world.quests.getQuest("q").state, "active");
  });

  it("failQuest rejects a completed-type or non-fitting named outcome, and fails with no outcome if none fits", () => {
    const world = setup([mini("q")]);
    world.quests.startQuest("q", at(1));

    assert.throws(
      () => world.quests.failQuest("q", at(2), "done"),
      /not "failed"/,
    );
    assert.equal(world.quests.getQuest("q").state, "active");

    const update = world.quests.failQuest("q", at(3));
    assert.deepEqual(update.events, [
      { type: "questFailed", questId: "q", outcomeId: null, gameTime: 3 },
    ]);
    assert.equal(world.quests.getQuest("q").outcomeId, null);
  });

  it("rejects unknown quests and bad time", () => {
    const world = setup([mini("q")]);

    assert.throws(() => world.quests.getQuest("nope"), /not registered/);
    assert.throws(
      () => world.quests.startQuest("nope", at(1)),
      /not registered/,
    );
    assert.throws(() => world.quests.startQuest("q", at(NaN)), /finite/);
    assert.throws(() => world.quests.refresh(at(Infinity)), /finite/);
    assert.equal(world.quests.hasQuest("q"), true);
    assert.equal(world.quests.hasQuest("nope"), false);
  });

  it("rejects invalid definitions without registering anything", () => {
    const world = setup([mini("ok")]);
    const bad = (definition: QuestDefinition, pattern: RegExp) =>
      assert.throws(() => world.quests.registerQuest(definition), pattern);

    bad(mini("ok"), /already registered/);
    bad(mini(" "), /must not be empty/);
    bad(
      mini("a", {
        objectives: [
          { id: "x", description: "" },
          { id: "x", description: "" },
        ],
      }),
      /duplicate objective/,
    );
    bad(
      mini("a", { objectives: [{ id: "x", description: "", target: 0 }] }),
      /whole number/,
    );
    bad(
      mini("a", { objectives: [{ id: "x", description: "", target: 1.5 }] }),
      /whole number/,
    );
    bad(
      mini("a", {
        objectives: [{ id: "x", description: "", requires: ["y"] }],
      }),
      /unknown objective "y"/,
    );
    bad(
      mini("a", { outcomes: [{ id: "f", description: "", result: "failed" }] }),
      /at least one "completed"/,
    );
    bad(
      mini("a", {
        outcomes: [
          {
            id: "o",
            description: "",
            result: "completed",
            requiredObjectives: ["zzz"],
          },
        ],
      }),
      /unknown objective "zzz"/,
    );
    bad(
      mini("a", {
        startEffects: [{ type: "revealFact", npcId: ROWAN, factId: "ghost" }],
      }),
      /unknown fact "ghost"/,
    );
    bad(
      mini("a", {
        prerequisites: [{ type: "decision", decisionId: "d", choiceId: "c" }],
      }),
      /unknown decision/,
    );
    assert.equal(world.quests.hasQuest("a"), false);
  });

  it("rejects a fact id that another quest already owns", () => {
    const world = setup();

    assert.throws(
      () =>
        world.quests.registerQuest(
          mini("copycat", {
            knowledge: [
              {
                id: FORGOTTEN_RECORD_FACTS.exists,
                description: "",
                knownBy: [],
              },
            ],
          }),
        ),
      /already belongs to quest "the-forgotten-record"/,
    );
  });
});

describe("QuestSystem multiple quests", () => {
  it("keeps progress, decisions and state separate even with the same ids", () => {
    const shared = (id: string): QuestDefinition =>
      mini(id, {
        objectives: [{ id: "step", description: "s", target: 2 }],
        decisions: [
          {
            id: "d",
            description: "",
            choices: [
              { id: "yes", text: "" },
              { id: "no", text: "" },
            ],
          },
        ],
        outcomes: [
          {
            id: "done",
            description: "",
            result: "completed",
            conditions: [
              { type: "decision", decisionId: "d", choiceId: "yes" },
            ],
          },
          {
            id: "other",
            description: "",
            result: "completed",
            conditions: [{ type: "decision", decisionId: "d", choiceId: "no" }],
          },
        ],
      });
    const world = setup([shared("a"), shared("b")]);
    world.quests.startQuest("a", at(1));
    world.quests.startQuest("b", at(1));

    world.quests.progressObjective("a", "step", at(2), 2);
    world.quests.decide("a", "d", "yes", at(3));
    world.quests.decide("b", "d", "no", at(3));
    world.quests.progressObjective("b", "step", at(4), 2);
    world.quests.completeQuest("a", at(5));

    assert.equal(world.quests.getQuest("a").outcomeId, "done");
    assert.equal(world.quests.getQuest("b").state, "active");
    assert.equal(world.quests.getQuest("b").objectives[0].progress, 2);
    assert.deepEqual(world.quests.getQuest("b").decisions, { d: "no" });

    world.quests.completeQuest("b", at(6));
    assert.equal(world.quests.getQuest("b").outcomeId, "other");
  });

  it("failing one quest leaves the others alone", () => {
    const world = setup([mini("a"), mini("b")]);
    world.quests.startQuest("a", at(1));
    world.quests.startQuest("b", at(1));
    world.quests.progressObjective("b", "step", at(2));

    world.quests.failQuest("a", at(3));

    assert.equal(world.quests.getQuest("a").state, "failed");
    assert.equal(world.quests.getQuest("b").state, "active");
    assert.equal(world.quests.getQuest("b").readyToComplete, true);
    world.quests.completeQuest("b", at(4));
    assert.equal(world.quests.getQuest("b").state, "completed");
  });

  it("does not touch a different NPC's relationship or the other quest's knowledge", () => {
    const world = setup([
      theForgottenRecord,
      mini("other", {
        knowledge: [{ id: "other-fact", description: "", knownBy: ["mira"] }],
      }),
    ]);

    assert.deepEqual(world.quests.getKnownFacts("mira"), ["other-fact"]);
    assert.ok(!world.quests.getKnownFacts(ROWAN).includes("other-fact"));
    assert.equal(world.quests.getQuest("other").state, "available");
    assert.equal(world.quests.getQuest(RECORD).state, "locked");
  });
});

describe("QuestSystem determinism", () => {
  function play(): { log: unknown[]; quests: unknown; flags: unknown } {
    const world = setup([theForgottenRecord, mini("side")]);
    earnTrust(world, "high");
    const log: unknown[] = [];
    log.push(world.quests.refresh(at(1)));
    log.push(world.quests.startQuest(RECORD, at(2)));
    log.push(world.quests.progressObjective(RECORD, "ask-rowan", at(3)));
    log.push(world.quests.progressObjective(RECORD, "find-record", at(4), 3));
    log.push(world.quests.progressObjective(RECORD, "read-record", at(5)));
    log.push(
      world.quests.decide(RECORD, "record-choice", "share-with-village", at(6)),
    );
    log.push(world.quests.completeQuest(RECORD, at(7)));
    return {
      log,
      quests: world.quests.getAllQuests(),
      flags: world.quests.getStoryFlags(),
    };
  }

  it("gives identical updates and state for identical calls", () => {
    const first = play();
    const second = play();

    assert.deepEqual(second, first);
    assert.equal(JSON.stringify(second), JSON.stringify(first));
    assert.equal(
      (first.quests as { id: string; outcomeId: string | null }[])[0].outcomeId,
      "shared-trusted",
    );
  });

  it("is unaffected by how often the state is read", () => {
    const world = setup();
    const a = JSON.stringify(world.quests.getAllQuests());
    world.quests.getQuest(RECORD);
    world.quests.getStoryFlags();
    world.quests.getKnownFacts(ROWAN);
    world.quests.getAvailableOutcomes(RECORD, at(1));

    assert.equal(JSON.stringify(world.quests.getAllQuests()), a);
  });
});

describe("The Forgotten Record data", () => {
  it("is plain data, separate from Rowan's profile", () => {
    assert.deepEqual(
      JSON.parse(JSON.stringify(theForgottenRecord)),
      theForgottenRecord,
    );
    assert.equal(theForgottenRecord.giverNpcId, ROWAN);
    assert.ok(!("quests" in elderRowan.profile));
    assert.ok(!("quests" in elderRowan.state));
  });

  it("has a meaningful outcome for each way it can end", () => {
    const ids = theForgottenRecord.outcomes.map((o) => o.id).sort();
    assert.deepEqual(ids, [
      "abandoned",
      "kept-secret",
      "lost-faith",
      "restored",
      "shared-betrayed",
      "shared-trusted",
    ]);
    for (const outcome of theForgottenRecord.outcomes) {
      assert.ok(
        (outcome.effects ?? []).length > 0,
        `${outcome.id} has consequences`,
      );
    }
  });

  it("only uses effect kinds the system understands", () => {
    const known = new Set([
      "relationshipAction",
      "remember",
      "grantKnowledge",
      "reward",
      "custom",
      "setFlag",
      "revealFact",
    ]);
    const all: QuestEffect[] = theForgottenRecord.outcomes.flatMap((o) => [
      ...(o.effects ?? []),
    ]);
    for (const effect of all) assert.ok(known.has(effect.type));
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/QuestSystem.test.js
 */
