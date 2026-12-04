/**
 * Tests for InteractionSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DialogueSystem } from "./DialogueSystem";
import { InteractionSystem } from "./InteractionSystem";
import type { InteractionSources } from "./InteractionSystem";
import { MemorySystem } from "./MemorySystem";
import { NeedsSystem } from "./NeedsSystem";
import { QuestSystem } from "./QuestSystem";
import { PLAYER_ID, RelationshipSystem } from "./RelationshipSystem";
import {
  DEFAULT_NPC_INTERACTION_RANGE,
  DEFAULT_OBJECT_INTERACTION_RANGE,
} from "../data/interactionData";
import type {
  InteractableObject,
  InteractionInput,
  NearbyNpc,
} from "../data/interactionTypes";
import { elderRowan } from "../data/npcs/elderRowan";
import { elderRowanDialogue } from "../data/npcs/elderRowanDialogue";
import { theForgottenRecord } from "../data/quests/theForgottenRecord";
import type { NpcActivity, NpcData, NpcNeeds } from "../data/npcTypes";

const ROWAN = elderRowan.profile.id;
const RECORD = theForgottenRecord.id;
const HEALTHY: NpcNeeds = { hunger: 80, energy: 80, social: 80, fun: 80 };

function makeNpc(
  id: string,
  name = id,
  needs: Partial<NpcNeeds> = {},
): NpcData {
  return {
    profile: { ...elderRowan.profile, id, name },
    state: {
      ...elderRowan.state,
      npcId: id,
      needs: { ...HEALTHY, ...needs },
      relationships: [],
    },
  };
}

interface World {
  interaction: InteractionSystem;
  dialogue: DialogueSystem;
  relationships: RelationshipSystem;
  memory: MemorySystem;
  needs: NeedsSystem;
  quests: QuestSystem;
  /** How many times DialogueSystem was asked to speak. */
  dialogueCalls: { count: number };
}

function setup(npcs: NpcData[] = [elderRowan]): World {
  const relationships = new RelationshipSystem();
  const memory = new MemorySystem();
  const needs = new NeedsSystem();
  const dialogue = new DialogueSystem({ relationships, memory, needs });
  const quests = new QuestSystem({ relationships, memory }, [
    theForgottenRecord,
  ]);

  for (const npc of npcs) {
    relationships.registerNpc(npc);
    memory.registerNpc(npc);
    needs.registerNpc(npc, 0);
    dialogue.registerNpc(
      npc,
      npc.profile.id === ROWAN ? elderRowanDialogue : undefined,
    );
  }

  // Counts every request that reaches DialogueSystem.
  const dialogueCalls = { count: 0 };
  const counted: InteractionSources["dialogue"] = {
    hasNpc: (id) => dialogue.hasNpc(id),
    startConversation: (...args) => (
      dialogueCalls.count++,
      dialogue.startConversation(...args)
    ),
    getTopic: (...args) => (dialogueCalls.count++, dialogue.getTopic(...args)),
    selectResponse: (...args) => (
      dialogueCalls.count++,
      dialogue.selectResponse(...args)
    ),
  };

  const interaction = new InteractionSystem({
    dialogue: counted,
    relationships,
    memory,
    needs,
    quests,
  });
  return {
    interaction,
    dialogue,
    relationships,
    memory,
    needs,
    quests,
    dialogueCalls,
  };
}

/** Player at (100, 100). */
function input(
  npcs: NearbyNpc[],
  overrides: Partial<InteractionInput> = {},
): InteractionInput {
  return { nowGameHours: 100, player: { x: 100, y: 100 }, npcs, ...overrides };
}

function npcAt(
  npcId: string,
  x: number,
  y: number,
  activity: NpcActivity = "work",
  placeId: string | null = "village-square",
): NearbyNpc {
  return { npcId, location: { x, y, placeId }, activity };
}

function ids(targets: { id: string }[]): string[] {
  return targets.map((t) => t.id);
}

const WELL: InteractableObject = {
  id: "village-well",
  label: "Old Well",
  position: { x: 100, y: 130 },
  action: { id: "draw-water", data: { amount: 1 } },
};

// ---------------------------------------------------------------------------

describe("InteractionSystem range", () => {
  it("detects NPCs inside their range, including exactly at the edge", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    const edge = npcAt(ROWAN, 100 + DEFAULT_NPC_INTERACTION_RANGE, 100);
    const just = npcAt(ROWAN, 100 + DEFAULT_NPC_INTERACTION_RANGE + 0.01, 100);

    assert.deepEqual(ids(world.interaction.getNearbyTargets(input([edge]))), [
      ROWAN,
    ]);
    assert.deepEqual(world.interaction.getNearbyTargets(input([just])), []);
  });

  it("measures straight-line distance, not per-axis distance", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    // 35 on each axis is 49.5 away: outside 48 even though each axis is inside.
    assert.deepEqual(
      world.interaction.getNearbyTargets(input([npcAt(ROWAN, 135, 135)])),
      [],
    );
    // (30, 40) is exactly 50 away: outside. (30, 30) is about 42.4: inside.
    assert.deepEqual(
      world.interaction.getNearbyTargets(input([npcAt(ROWAN, 130, 140)])),
      [],
    );
    const [near] = world.interaction.getNearbyTargets(
      input([npcAt(ROWAN, 130, 130)]),
    );
    assert.ok(Math.abs(near.distance! - Math.hypot(30, 30)) < 1e-9);
    assert.equal(near.available, true);
  });

  it("supports a custom range per NPC and per object", () => {
    const world = setup([elderRowan, makeNpc("mira")]);
    world.interaction.registerNpc(elderRowan, { range: 100 });
    world.interaction.registerNpc(makeNpc("mira"));
    world.interaction.registerObject({ ...WELL, range: 5 });

    const targets = world.interaction.getNearbyTargets(
      input([npcAt(ROWAN, 190, 100), npcAt("mira", 190, 100)]),
    );

    assert.deepEqual(ids(targets), [ROWAN]);
    assert.equal(targets[0].range, 100);
  });

  it("uses the default ranges", () => {
    const world = setup();
    world.interaction.registerObject(WELL);

    const [well] = world.interaction.getNearbyTargets(input([]));

    assert.equal(well.range, DEFAULT_OBJECT_INTERACTION_RANGE);
    assert.equal(well.distance, 30);
  });

  it("ignores NPCs that are not registered or not in the world", () => {
    const world = setup([elderRowan, makeNpc("mira")]);
    world.interaction.registerNpc(elderRowan);

    // Mira is in the input but was never registered for interaction.
    assert.deepEqual(
      ids(
        world.interaction.getNearbyTargets(
          input([npcAt(ROWAN, 110, 100), npcAt("mira", 105, 100)]),
        ),
      ),
      [ROWAN],
    );
    // Rowan is registered but not in the world right now.
    assert.deepEqual(world.interaction.getNearbyTargets(input([])), []);
  });
});

describe("InteractionSystem nearest-target selection", () => {
  function crowd(): World {
    const world = setup([
      elderRowan,
      makeNpc("mira", "Mira"),
      makeNpc("tam", "Tam"),
    ]);
    for (const npc of [
      elderRowan,
      makeNpc("mira", "Mira"),
      makeNpc("tam", "Tam"),
    ]) {
      world.interaction.registerNpc(npc);
    }
    return world;
  }

  it("picks the nearest NPC when several are in range", () => {
    const world = crowd();
    const state = input([
      npcAt(ROWAN, 140, 100),
      npcAt("mira", 120, 100),
      npcAt("tam", 100, 130),
    ]);

    assert.deepEqual(ids(world.interaction.getNearbyTargets(state)), [
      "mira",
      "tam",
      ROWAN,
    ]);
    assert.equal(world.interaction.getBestTarget(state)!.id, "mira");

    const result = world.interaction.interact(state);
    assert.equal(result.target!.id, "mira");
    assert.equal(result.dialogue!.npcId, "mira");
  });

  it("skips an unavailable NPC even if they are closest", () => {
    const world = crowd();
    const state = input([
      npcAt("mira", 110, 100, "sleep"),
      npcAt(ROWAN, 140, 100),
    ]);

    const targets = world.interaction.getNearbyTargets(state);
    assert.deepEqual(
      targets.map((t) => [t.id, t.available, t.reason]),
      [
        ["mira", false, "asleep"],
        [ROWAN, true, null],
      ],
    );
    assert.equal(world.interaction.getBestTarget(state)!.id, ROWAN);
    assert.equal(world.interaction.interact(state).dialogue!.npcId, ROWAN);
  });

  it("breaks ties by NPC before object, then by id", () => {
    const world = crowd();
    world.interaction.registerObject({ ...WELL, position: { x: 130, y: 100 } });
    const tie = input([npcAt("tam", 70, 100), npcAt("mira", 100, 70)]);

    assert.deepEqual(ids(world.interaction.getNearbyTargets(tie)), [
      "mira",
      "tam",
      "village-well",
    ]);
  });

  it("returns no best target when nobody valid is near", () => {
    const world = crowd();

    assert.equal(
      world.interaction.getBestTarget(input([npcAt(ROWAN, 500, 500)])),
      null,
    );
    assert.equal(
      world.interaction.getBestTarget(input([npcAt(ROWAN, 110, 100, "sleep")])),
      null,
    );

    const result = world.interaction.interact(input([npcAt(ROWAN, 500, 500)]));
    assert.deepEqual(
      [result.status, result.reason, result.target],
      ["unavailable", "no-target", null],
    );
    assert.equal(world.dialogueCalls.count, 0);
  });

  it("can pick an object when it is the nearest valid target", () => {
    const world = crowd();
    world.interaction.registerObject(WELL);

    const state = input([npcAt(ROWAN, 140, 100)]);

    assert.equal(world.interaction.getBestTarget(state)!.id, "village-well");
  });
});

describe("InteractionSystem unavailable targets", () => {
  it("refuses an out-of-range target without calling DialogueSystem", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    const result = world.interaction.interact(
      input([npcAt(ROWAN, 300, 100)]),
      ROWAN,
    );

    assert.equal(result.status, "unavailable");
    assert.equal(result.reason, "out-of-range");
    assert.equal(result.target!.id, ROWAN);
    assert.equal(result.dialogue, null);
    assert.equal(world.dialogueCalls.count, 0);
    assert.equal(world.interaction.getActive(), null);
  });

  it("refuses a sleeping NPC", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    const result = world.interaction.interact(
      input([npcAt(ROWAN, 110, 100, "sleep")]),
      ROWAN,
    );

    assert.deepEqual([result.status, result.reason], ["unavailable", "asleep"]);
    assert.equal(world.dialogueCalls.count, 0);
  });

  it("distinguishes unknown targets from targets that are not in the world", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    const missing = world.interaction.interact(input([]), ROWAN);
    const unknown = world.interaction.interact(input([]), "ghost");

    assert.equal(missing.reason, "not-present");
    assert.equal(unknown.reason, "unknown-target");
    assert.deepEqual(world.interaction.canInteract("ghost", input([])), {
      available: false,
      reason: "unknown-target",
      target: null,
    });
    assert.equal(missing.target, null);
  });

  it("reports availability with canInteract", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    const ok = world.interaction.canInteract(
      ROWAN,
      input([npcAt(ROWAN, 110, 100)]),
    );
    const far = world.interaction.canInteract(
      ROWAN,
      input([npcAt(ROWAN, 400, 100)]),
    );

    assert.deepEqual([ok.available, ok.reason], [true, null]);
    assert.deepEqual([far.available, far.reason], [false, "out-of-range"]);
    assert.equal(far.target!.distance, 300);
  });

  it("refuses everything while a conversation is open", () => {
    const world = setup([elderRowan, makeNpc("mira")]);
    world.interaction.registerNpc(elderRowan);
    world.interaction.registerNpc(makeNpc("mira"));
    const state = input([npcAt(ROWAN, 110, 100), npcAt("mira", 120, 100)]);

    world.interaction.interact(state, ROWAN);
    const again = world.interaction.interact(state, "mira");
    const none = world.interaction.interact(state);

    assert.deepEqual(
      [again.status, again.reason, again.conversationOpen],
      ["unavailable", "already-interacting", true],
    );
    assert.equal(none.reason, "already-interacting");
    assert.equal(world.interaction.getBestTarget(state), null);
    assert.equal(world.dialogueCalls.count, 1);
  });
});

describe("InteractionSystem dialogue integration", () => {
  it("starts a conversation through DialogueSystem and keeps it open", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");

    const result = world.interaction.interact(
      input([npcAt(ROWAN, 120, 100, "work", "village-square")], {
        playerName: "Ivy",
      }),
    );

    assert.equal(result.status, "ok");
    assert.equal(result.dialogue!.npcId, ROWAN);
    assert.equal(result.dialogue!.npcName, "Elder Rowan");
    assert.equal(result.dialogue!.speakerId, PLAYER_ID);
    assert.equal(result.dialogue!.meta.placeId, "village-square");
    assert.ok(result.dialogue!.lines.length > 0);
    assert.ok(result.dialogue!.topics.length > 0);
    assert.equal(result.conversationOpen, true);
    assert.deepEqual(world.interaction.getActive(), {
      npcId: ROWAN,
      startedAtGameHours: 100,
    });
    assert.equal(world.dialogueCalls.count, 1);
  });

  it("gives DialogueSystem the NPC's current activity and the quest story flags", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    for (let i = 0; i < 5; i += 1)
      world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
    world.quests.setStoryFlag("well-repaired", true, { nowGameHours: 1 });

    const result = world.interaction.interact(
      input([npcAt(ROWAN, 120, 100, "eat")], { playerName: "Ivy" }),
    );

    // Rowan's authored story greeting needs the flag, and uses the player's name.
    assert.equal(result.dialogue!.meta.activity, "eat");
    assert.match(result.dialogue!.lines[0].text, /Ivy! The well is mended/);
  });

  it("continues the conversation with topics and responses, and closes it at the end", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    for (let i = 0; i < 5; i += 1)
      world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
    const state = input([npcAt(ROWAN, 120, 100)]);
    world.interaction.interact(state);

    const topic = world.interaction.chooseTopic("village-history", state);
    assert.equal(topic.status, "ok");
    assert.equal(topic.dialogue!.topicId, "village-history");
    assert.equal(topic.conversationOpen, true);

    const next = world.interaction.selectResponse(
      "village-history",
      "about-well",
      state,
    );
    assert.equal(next.dialogue!.topicId, "old-well");

    const bye = world.interaction.selectResponse("old-well", "goodbye", state);
    assert.equal(bye.dialogue!.ended, true);
    assert.equal(bye.conversationOpen, false);
    assert.equal(world.interaction.getActive(), null);
    assert.deepEqual(bye.dialogue!.effects.at(-1), {
      type: "relationshipAction",
      action: "conversation",
    });
  });

  it("needs an open conversation to continue one", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    const state = input([npcAt(ROWAN, 120, 100)]);

    const result = world.interaction.chooseTopic("village-history", state);

    assert.deepEqual(
      [result.status, result.reason],
      ["unavailable", "no-session"],
    );
    assert.equal(world.dialogueCalls.count, 0);
  });

  it("does not change relationships, memories or quests; effects are only returned", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    for (let i = 0; i < 12; i += 1)
      world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
    world.relationships.applyAction(ROWAN, PLAYER_ID, "help", 4);
    const snapshot = () =>
      JSON.stringify([
        world.relationships.getRelationshipsOf(ROWAN),
        world.memory.getMemories(ROWAN),
        world.quests.getAllQuests(),
        world.quests.getStoryFlags(),
        world.needs.getNeeds(ROWAN),
      ]);
    const before = snapshot();
    const state = input([npcAt(ROWAN, 120, 100)]);

    world.interaction.interact(state);
    world.interaction.chooseTopic("lost-wife", state);
    const bye = world.interaction.selectResponse("lost-wife", "goodbye", state);
    world.interaction.canInteract(ROWAN, state);

    assert.ok(bye.dialogue!.effects.length > 0);
    assert.equal(snapshot(), before);
  });
});

describe("InteractionSystem conditions", () => {
  function gated(
    conditions: Parameters<InteractionSystem["registerNpc"]>[1],
  ): World {
    const world = setup();
    world.interaction.registerNpc(elderRowan, conditions);
    return world;
  }
  const near = () => input([npcAt(ROWAN, 120, 100)]);
  const status = (world: World, state = near()) =>
    world.interaction.canInteract(ROWAN, state).reason;

  it("gates on relationship values", () => {
    const world = gated({
      conditions: [{ type: "relationship", stat: "trust", min: 60 }],
    });

    assert.equal(status(world), "conditions");
    assert.equal(world.interaction.interact(near()).reason, "no-target");
    assert.equal(
      world.interaction.interact(near(), ROWAN).reason,
      "conditions",
    );
    assert.equal(world.dialogueCalls.count, 0);

    world.relationships.applyAction(ROWAN, PLAYER_ID, "help", 3);

    assert.equal(status(world), null);
    assert.equal(world.interaction.interact(near(), ROWAN).status, "ok");
  });

  it("gates on the NPC's memories", () => {
    const world = gated({
      conditions: [
        {
          type: "memory",
          category: "player",
          participant: PLAYER_ID,
          textIncludes: "WELL",
          minImportance: 50,
          count: 2,
        },
      ],
    });
    assert.equal(status(world), "conditions");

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

    assert.equal(status(world), null);
  });

  it("gates on quest state and objectives", () => {
    const world = gated({
      conditions: [
        { type: "quest", questId: RECORD, is: ["active"] },
        { type: "objective", questId: RECORD, objectiveId: "ask-rowan" },
      ],
    });
    for (let i = 0; i < 8; i += 1)
      world.relationships.applyAction(ROWAN, PLAYER_ID, "conversation");
    world.relationships.applyAction(ROWAN, PLAYER_ID, "help", 2);
    const at = { nowGameHours: 5 };
    assert.equal(status(world), "conditions");

    world.quests.refresh(at);
    world.quests.startQuest(RECORD, at);
    assert.equal(status(world), "conditions"); // active, but nobody asked Rowan yet

    world.quests.progressObjective(RECORD, "ask-rowan", at);
    assert.equal(status(world), null);
  });

  it("gates on NPC state: activity, location, needs and time", () => {
    const world = setup([elderRowan]);
    world.needs.updateNpc(ROWAN, 0, "work"); // keeps the registered needs
    world.interaction.registerNpc(elderRowan, {
      conditions: [
        { type: "activity", is: ["work", "socialize"] },
        { type: "location", placeIds: ["village-square"] },
        { type: "need", need: "energy", min: 50 },
        { type: "time", from: 8, to: 17 },
      ],
    });

    const ok = (
      overrides: Partial<InteractionInput>,
      npc = npcAt(ROWAN, 120, 100),
    ) =>
      world.interaction.canInteract(
        ROWAN,
        input([npc], { nowGameHours: 24 * 3 + 10, ...overrides }),
      ).reason;

    assert.equal(ok({}), null);
    assert.equal(ok({}, npcAt(ROWAN, 120, 100, "relax")), "conditions");
    assert.equal(
      ok({}, npcAt(ROWAN, 120, 100, "work", "old-village-house")),
      "conditions",
    );
    assert.equal(ok({}, npcAt(ROWAN, 120, 100, "work", null)), "conditions");
    assert.equal(ok({ nowGameHours: 24 * 3 + 20 }), "conditions");
  });

  it("gates on low needs", () => {
    const hungry = setup([makeNpc("a", "A", { hunger: 10 })]);
    hungry.interaction.registerNpc(makeNpc("a", "A"), {
      conditions: [{ type: "need", need: "hunger", max: 20 }],
    });
    const full = setup([makeNpc("a", "A")]);
    full.interaction.registerNpc(makeNpc("a", "A"), {
      conditions: [{ type: "need", need: "hunger", max: 20 }],
    });
    const state = input([npcAt("a", 120, 100)]);

    assert.equal(hungry.interaction.canInteract("a", state).reason, null);
    assert.equal(full.interaction.canInteract("a", state).reason, "conditions");
  });

  it("supports flags, not / any / all and custom rules (failing closed until registered)", () => {
    const world = gated({
      conditions: [
        { type: "not", condition: { type: "flag", key: "festival" } },
        {
          type: "any",
          conditions: [
            { type: "flag", key: "mode", equals: "a" },
            { type: "flag", key: "mode", equals: "b" },
          ],
        },
        {
          type: "all",
          conditions: [
            { type: "custom", id: "nearby-hour", params: { max: 200 } },
          ],
        },
      ],
    });
    const at = { nowGameHours: 1 };
    assert.equal(status(world), "conditions");

    world.quests.setStoryFlag("mode", "b", at);
    assert.equal(status(world), "conditions"); // custom rule not registered: fails closed

    world.interaction.registerCondition(
      "nearby-hour",
      ({ input: i, params, targetId }) =>
        targetId === ROWAN && i.nowGameHours <= Number(params.max),
    );
    assert.equal(status(world), null);
    assert.equal(
      status(world, input([npcAt(ROWAN, 120, 100)], { nowGameHours: 500 })),
      "conditions",
    );

    world.quests.setStoryFlag("festival", true, at);
    assert.equal(status(world), "conditions");
    assert.throws(
      () => world.interaction.registerCondition("nearby-hour", () => true),
      /already registered/,
    );
  });

  it("never meets NPC-only conditions on an object, but quest and flag conditions work", () => {
    const world = setup();
    world.interaction.registerObject({
      ...WELL,
      id: "npc-only",
      conditions: [{ type: "relationship", stat: "trust", min: 0 }],
    });
    world.interaction.registerObject({
      ...WELL,
      id: "flagged",
      conditions: [{ type: "flag", key: "bucket-found" }],
    });

    const reasons = () =>
      Object.fromEntries(
        world.interaction
          .getNearbyTargets(input([]))
          .map((t) => [t.id, t.reason]),
      );
    assert.deepEqual(reasons(), {
      flagged: "conditions",
      "npc-only": "conditions",
    });

    world.quests.setStoryFlag("bucket-found", true, { nowGameHours: 1 });
    assert.deepEqual(reasons(), { flagged: null, "npc-only": "conditions" });
  });
});

describe("InteractionSystem objects", () => {
  it("returns an object's action and keeps no conversation open", () => {
    const world = setup();
    world.interaction.registerObject(WELL);

    const result = world.interaction.interact(input([]));

    assert.equal(result.status, "ok");
    assert.deepEqual(result.objectAction, {
      id: "draw-water",
      data: { amount: 1 },
    });
    assert.equal(result.dialogue, null);
    assert.equal(result.conversationOpen, false);
    assert.equal(world.interaction.getActive(), null);
    assert.equal(world.dialogueCalls.count, 0);
    assert.ok(Object.isFrozen(result.objectAction));
  });

  it("refuses an object that is out of range", () => {
    const world = setup();
    world.interaction.registerObject(WELL);

    const far = world.interaction.interact(
      { ...input([]), player: { x: 500, y: 500 } },
      "village-well",
    );

    assert.deepEqual([far.status, far.reason], ["unavailable", "out-of-range"]);
    assert.equal(far.objectAction, null);
  });

  it("copies the object so later edits change nothing", () => {
    const world = setup();
    const well = structuredClone(WELL);
    world.interaction.registerObject(well);
    well.action.id = "changed";
    well.position.x = 9999;

    assert.equal(
      world.interaction.interact(input([])).objectAction!.id,
      "draw-water",
    );
  });
});

describe("InteractionSystem cancellation", () => {
  it("closes the open conversation without a farewell or any effects", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    const state = input([npcAt(ROWAN, 120, 100)]);
    world.interaction.interact(state);

    const result = world.interaction.cancel();

    assert.deepEqual(
      [result.status, result.reason],
      ["cancelled", "cancelled-by-player"],
    );
    assert.equal(result.target!.id, ROWAN);
    assert.equal(result.dialogue, null);
    assert.equal(result.conversationOpen, false);
    assert.equal(world.interaction.getActive(), null);
    assert.equal(world.dialogueCalls.count, 1);
  });

  it("allows a new interaction after cancelling", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    const state = input([npcAt(ROWAN, 120, 100)]);
    world.interaction.interact(state);
    world.interaction.cancel();

    const again = world.interaction.interact(state);

    assert.equal(again.status, "ok");
    assert.equal(world.dialogueCalls.count, 2);
  });

  it("says so when there is nothing to cancel", () => {
    const world = setup();

    const result = world.interaction.cancel();

    assert.deepEqual(
      [result.status, result.reason, result.target],
      ["unavailable", "no-session", null],
    );
  });

  it("closes the conversation when the player walks away", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    world.interaction.interact(input([npcAt(ROWAN, 120, 100)]));
    const calls = world.dialogueCalls.count;

    const far = world.interaction.chooseTopic("village-history", {
      ...input([npcAt(ROWAN, 120, 100)]),
      player: { x: 600, y: 600 },
    });

    assert.deepEqual(
      [far.status, far.reason, far.conversationOpen],
      ["cancelled", "out-of-range", false],
    );
    assert.equal(world.interaction.getActive(), null);
    assert.equal(world.dialogueCalls.count, calls);
  });

  it("closes the conversation when the NPC falls asleep or leaves", () => {
    const asleep = setup();
    asleep.interaction.registerNpc(elderRowan);
    asleep.interaction.interact(input([npcAt(ROWAN, 120, 100)]));
    const sleepy = asleep.interaction.chooseTopic(
      "village-history",
      input([npcAt(ROWAN, 120, 100, "sleep")]),
    );
    assert.deepEqual([sleepy.status, sleepy.reason], ["cancelled", "asleep"]);
    assert.equal(asleep.interaction.getActive(), null);

    const gone = setup();
    gone.interaction.registerNpc(elderRowan);
    gone.interaction.interact(input([npcAt(ROWAN, 120, 100)]));
    const left = gone.interaction.selectResponse(
      "village-history",
      "thanks",
      input([]),
    );
    assert.deepEqual([left.status, left.reason], ["cancelled", "not-present"]);
    assert.equal(gone.interaction.getActive(), null);
  });

  it("closes the conversation when its NPC is unregistered", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    world.interaction.interact(input([npcAt(ROWAN, 120, 100)]));

    assert.equal(world.interaction.unregister(ROWAN), true);
    assert.equal(world.interaction.unregister(ROWAN), false);
    assert.equal(world.interaction.getActive(), null);
  });
});

describe("InteractionSystem multiple nearby NPCs", () => {
  it("lists all of them with their own availability, nearest first", () => {
    const names = ["a", "b", "c", "d"];
    const world = setup([
      elderRowan,
      ...names.map((n) => makeNpc(n, n.toUpperCase())),
    ]);
    for (const npc of [
      elderRowan,
      ...names.map((n) => makeNpc(n, n.toUpperCase())),
    ]) {
      world.interaction.registerNpc(
        npc,
        npc.profile.id === "c"
          ? {
              conditions: [{ type: "relationship", stat: "trust", min: 90 }],
            }
          : {},
      );
    }
    const state = input([
      npcAt("d", 100, 100 + 47),
      npcAt("c", 105, 100),
      npcAt("b", 100, 100 - 20, "sleep"),
      npcAt("a", 130, 100),
      npcAt(ROWAN, 100, 400),
    ]);

    const targets = world.interaction.getNearbyTargets(state);

    assert.deepEqual(
      targets.map((t) => [t.id, t.label, t.available, t.reason]),
      [
        ["c", "C", false, "conditions"],
        ["b", "B", false, "asleep"],
        ["a", "A", true, null],
        ["d", "D", true, null],
      ],
    );
    assert.equal(world.interaction.getBestTarget(state)!.id, "a");
  });

  it("talks to the chosen NPC only, and other NPCs' dialogue stays independent", () => {
    const world = setup([elderRowan, makeNpc("mira", "Mira")]);
    world.interaction.registerNpc(elderRowan);
    world.interaction.registerNpc(makeNpc("mira", "Mira"));
    world.relationships.applyAction("mira", PLAYER_ID, "betrayal", 2);
    const state = input([npcAt(ROWAN, 130, 100), npcAt("mira", 110, 100)]);

    const withMira = world.interaction.interact(state, "mira");
    assert.equal(withMira.dialogue!.npcName, "Mira");
    assert.equal(withMira.dialogue!.meta.attitude, "cold");
    world.interaction.cancel();

    const withRowan = world.interaction.interact(state, ROWAN);
    assert.equal(withRowan.dialogue!.npcName, "Elder Rowan");
    assert.equal(withRowan.dialogue!.meta.attitude, "neutral");
    assert.equal(world.dialogueCalls.count, 2);
  });

  it("moves the best target as the player walks", () => {
    const world = setup([elderRowan, makeNpc("mira")]);
    world.interaction.registerNpc(elderRowan);
    world.interaction.registerNpc(makeNpc("mira"));
    const npcs = [npcAt(ROWAN, 60, 100), npcAt("mira", 140, 100)];

    const left = world.interaction.getBestTarget({
      ...input(npcs),
      player: { x: 70, y: 100 },
    });
    const right = world.interaction.getBestTarget({
      ...input(npcs),
      player: { x: 130, y: 100 },
    });

    assert.equal(left!.id, ROWAN);
    assert.equal(right!.id, "mira");
  });
});

describe("InteractionSystem determinism and checks", () => {
  it("gives identical results for identical input, and does not depend on input order", () => {
    const make = () => {
      const world = setup([elderRowan, makeNpc("mira"), makeNpc("tam")]);
      for (const npc of [elderRowan, makeNpc("mira"), makeNpc("tam")])
        world.interaction.registerNpc(npc);
      world.interaction.registerObject(WELL);
      return world;
    };
    const npcs = [
      npcAt("tam", 90, 100),
      npcAt("mira", 110, 100),
      npcAt(ROWAN, 100, 140),
    ];

    const a = make();
    const b = make();

    assert.deepEqual(
      a.interaction.getNearbyTargets(input(npcs)),
      b.interaction.getNearbyTargets(input([...npcs].reverse())),
    );
    assert.deepEqual(
      a.interaction.interact(input(npcs)),
      b.interaction.interact(input([...npcs].reverse())),
    );
  });

  it("returns frozen plain data", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);
    const result = world.interaction.interact(input([npcAt(ROWAN, 120, 100)]));
    const [target] = world.interaction.getNearbyTargets(
      input([npcAt(ROWAN, 120, 100)]),
    );

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.target));
    assert.ok(Object.isFrozen(target));
    assert.ok(Object.isFrozen(world.interaction.canInteract(ROWAN, input([]))));
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  });

  it("rejects invalid registration", () => {
    const world = setup([elderRowan, makeNpc("mira")]);
    world.interaction.registerNpc(elderRowan);
    world.interaction.registerObject(WELL);

    assert.throws(
      () => world.interaction.registerNpc(elderRowan),
      /already registered/,
    );
    assert.throws(
      () => world.interaction.registerObject({ ...WELL, id: ROWAN }),
      /already registered/,
    );
    assert.throws(
      () => world.interaction.registerObject(WELL),
      /already registered/,
    );
    assert.throws(
      () => world.interaction.registerNpc(makeNpc("stranger")),
      /not registered with DialogueSystem/,
    );
    assert.throws(
      () => world.interaction.registerNpc(makeNpc("mira"), { range: 0 }),
      /positive finite/,
    );
    assert.throws(
      () => world.interaction.registerObject({ ...WELL, id: "x", range: NaN }),
      /positive finite/,
    );
    assert.throws(
      () =>
        world.interaction.registerObject({
          ...WELL,
          id: "y",
          position: { x: NaN, y: 0 },
        }),
      /finite/,
    );
    assert.throws(
      () =>
        world.interaction.registerObject({
          ...WELL,
          id: "z",
          action: { id: " " },
        }),
      /action id/,
    );
    assert.throws(
      () => world.interaction.registerObject({ ...WELL, id: " " }),
      /must not be empty/,
    );
  });

  it("rejects invalid input", () => {
    const world = setup();
    world.interaction.registerNpc(elderRowan);

    assert.throws(
      () =>
        world.interaction.getNearbyTargets(input([], { nowGameHours: NaN })),
      /finite/,
    );
    assert.throws(
      () =>
        world.interaction.getNearbyTargets({
          ...input([]),
          player: { x: NaN, y: 0 },
        }),
      /player position/,
    );
    assert.throws(
      () =>
        world.interaction.getNearbyTargets(input([npcAt(ROWAN, Infinity, 0)])),
      /position/,
    );
    assert.throws(
      () =>
        world.interaction.getNearbyTargets(
          input([npcAt(ROWAN, 1, 1), npcAt(ROWAN, 2, 2)]),
        ),
      /listed twice/,
    );
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/InteractionSystem.test.js
 */
