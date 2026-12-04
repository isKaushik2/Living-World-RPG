/**
 * Tests for DialogueSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DialogueSystem,
  deriveDialogueStyle,
  getAttitudeBand,
  getFamiliarityBand,
} from "./DialogueSystem";
import { MemorySystem } from "./MemorySystem";
import { NeedsSystem } from "./NeedsSystem";
import { PLAYER_ID, RelationshipSystem } from "./RelationshipSystem";
import type {
  DialogueContext,
  DialogueResult,
  NpcDialogueData,
} from "../data/dialogueTypes";
import { elderRowan } from "../data/npcs/elderRowan";
import { elderRowanDialogue } from "../data/npcs/elderRowanDialogue";
import type { NpcData, NpcNeeds, PersonalityTraits } from "../data/npcTypes";

const ROWAN = elderRowan.profile.id;
const HEALTHY: NpcNeeds = { hunger: 80, energy: 80, social: 80, fun: 80 };

const WARM: PersonalityTraits = {
  openness: 50,
  conscientiousness: 50,
  extraversion: 50,
  agreeableness: 90,
  neuroticism: 20,
};
const BLUNT: PersonalityTraits = { ...WARM, agreeableness: 15 };

function makeNpc(
  id: string,
  options: {
    name?: string;
    traits?: Partial<PersonalityTraits>;
    needs?: Partial<NpcNeeds>;
  } = {},
): NpcData {
  return {
    profile: {
      ...elderRowan.profile,
      id,
      name: options.name ?? id,
      personality: {
        ...elderRowan.profile.personality,
        traits: { ...WARM, ...options.traits },
      },
    },
    state: {
      ...elderRowan.state,
      npcId: id,
      needs: { ...HEALTHY, ...options.needs },
      relationships: [],
    },
  };
}

interface World {
  dialogue: DialogueSystem;
  relationships: RelationshipSystem;
  memory: MemorySystem;
  needs: NeedsSystem;
}

function setup(
  npcs: NpcData[],
  authored: Record<string, NpcDialogueData> = {},
): World {
  const relationships = new RelationshipSystem();
  const memory = new MemorySystem();
  const needs = new NeedsSystem();
  const dialogue = new DialogueSystem({ relationships, memory, needs });
  for (const npc of npcs) {
    relationships.registerNpc(npc);
    memory.registerNpc(npc);
    needs.registerNpc(npc, 0);
    dialogue.registerNpc(npc, authored[npc.profile.id]);
  }
  return { dialogue, relationships, memory, needs };
}

function ctx(overrides: Partial<DialogueContext> = {}): DialogueContext {
  return {
    nowGameHours: 100,
    activity: "work",
    placeId: "village-square",
    ...overrides,
  };
}

function text(result: DialogueResult): string {
  return result.lines.map((line) => line.text).join(" ");
}

function lineIds(result: DialogueResult): string[] {
  return result.lines.map((line) => line.id);
}

function befriend(world: World, npcId: string, times: number): void {
  for (let i = 0; i < times; i += 1) {
    world.relationships.applyAction(npcId, PLAYER_ID, "conversation");
  }
}

/** A tiny authored NPC used by many tests. */
function authored(
  npcId: string,
  extra: Partial<NpcDialogueData> = {},
): NpcDialogueData {
  return {
    npcId,
    knowledge: [{ id: "secret-cave", description: "Knows where the cave is." }],
    topics: [
      {
        id: "cave",
        label: "Ask about the cave",
        requiresKnowledge: ["secret-cave"],
        lines: [{ id: "a", text: "The cave lies past the pond." }],
      },
    ],
    ...extra,
  };
}

// ---------------------------------------------------------------------------

describe("DialogueSystem personality", () => {
  it("derives a speaking style from the personality scores", () => {
    assert.deepEqual(
      deriveDialogueStyle(elderRowan.profile.personality.traits),
      {
        warmth: "warm",
        verbosity: "balanced",
        mood: "calm",
      },
    );
    assert.deepEqual(
      deriveDialogueStyle({
        openness: 50,
        conscientiousness: 50,
        extraversion: 90,
        agreeableness: 20,
        neuroticism: 80,
      }),
      { warmth: "blunt", verbosity: "chatty", mood: "anxious" },
    );
  });

  it("greets the same stranger differently depending on agreeableness", () => {
    const world = setup([
      makeNpc("kind", { traits: WARM }),
      makeNpc("gruff", { traits: BLUNT }),
      makeNpc("middling", { traits: { agreeableness: 50 } }),
    ]);

    const greetings = ["kind", "gruff", "middling"].map((id) =>
      text(world.dialogue.startConversation(id, ctx())),
    );

    assert.equal(new Set(greetings).size, 3);
    assert.match(greetings[1], /state your business|don't know you/i);
  });

  it("lets talkative NPCs say more than reserved ones", () => {
    const world = setup([
      makeNpc("chatty", {
        traits: { extraversion: 90 },
        needs: { hunger: 20 },
      }),
      makeNpc("quiet", { traits: { extraversion: 10 }, needs: { hunger: 20 } }),
    ]);
    befriend(world, "chatty", 5);
    befriend(world, "quiet", 5);

    const chatty = world.dialogue.startConversation("chatty", ctx());
    const quiet = world.dialogue.startConversation("quiet", ctx());

    assert.ok(chatty.lines.length > quiet.lines.length);
    // Reserved NPCs only mention a need when it is critical.
    assert.ok(!lineIds(quiet).includes("greeting:need"));
    assert.ok(lineIds(chatty).includes("greeting:need"));
  });

  it("voices needs differently for anxious and calm NPCs", () => {
    const world = setup([
      makeNpc("calm", { traits: { neuroticism: 10 }, needs: { energy: 20 } }),
      makeNpc("nervy", { traits: { neuroticism: 90 }, needs: { energy: 20 } }),
    ]);

    const calm = world.dialogue.getTopic("calm", "how-are-you", ctx());
    const nervy = world.dialogue.getTopic("nervy", "how-are-you", ctx());

    assert.notEqual(text(calm), text(nervy));
    assert.match(text(calm), /tired/i);
    assert.match(text(nervy), /worn out/i);
  });
});

describe("DialogueSystem situation", () => {
  it("mentions the current activity and place", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 5);

    const result = world.dialogue.startConversation(
      "a",
      ctx({ activity: "eat", placeId: "village-square" }),
    );

    assert.match(text(result), /having a meal at the Village Square/);
    assert.equal(result.meta.activity, "eat");
    assert.equal(result.meta.placeId, "village-square");
  });

  it("handles an NPC that is between places", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 5);

    const result = world.dialogue.getTopic(
      "a",
      "what-doing",
      ctx({ activity: "wander", placeId: null }),
    );

    assert.match(text(result), /taking a stroll\./);
  });

  it("mentions a low need and ignores a healthy one", () => {
    const world = setup([
      makeNpc("hungry", { needs: { hunger: 15 } }),
      makeNpc("fine"),
    ]);

    assert.match(
      text(world.dialogue.startConversation("hungry", ctx())),
      /stomach/,
    );
    assert.doesNotMatch(
      text(world.dialogue.startConversation("fine", ctx())),
      /stomach|tired|company/,
    );
  });

  it("only mumbles when asleep and offers nothing else", () => {
    const world = setup([makeNpc("a")], { a: authored("a") });

    for (const result of [
      world.dialogue.startConversation("a", ctx({ activity: "sleep" })),
      world.dialogue.getTopic("a", "cave", ctx({ activity: "sleep" })),
      world.dialogue.selectResponse(
        "a",
        "cave",
        "x",
        ctx({ activity: "sleep" }),
      ),
    ]) {
      assert.equal(result.status, "declined");
      assert.equal(result.reason, "asleep");
      assert.deepEqual(result.topics, []);
      assert.deepEqual(result.responses, []);
      assert.equal(result.ended, true);
    }
    assert.deepEqual(
      world.dialogue.getAvailableTopics("a", ctx({ activity: "sleep" })),
      [],
    );
  });
});

describe("DialogueSystem relationships", () => {
  it("classifies familiarity and attitude bands", () => {
    assert.equal(getFamiliarityBand(0), "stranger");
    assert.equal(getFamiliarityBand(10), "acquaintance");
    assert.equal(getFamiliarityBand(35), "familiar");
    assert.equal(getFamiliarityBand(100), "close");
    assert.equal(getAttitudeBand({ affinity: 50, trust: 50 }), "neutral");
    assert.equal(getAttitudeBand({ affinity: 90, trust: 80 }), "fond");
    assert.equal(getAttitudeBand({ affinity: 38, trust: 40 }), "wary");
    assert.equal(getAttitudeBand({ affinity: 10, trust: 10 }), "cold");
  });

  it("changes the greeting as familiarity grows", () => {
    const bands: string[] = [];
    const greetings: string[] = [];
    for (const conversations of [0, 5, 13, 25]) {
      const world = setup([makeNpc("a")]);
      befriend(world, "a", conversations);
      const result = world.dialogue.startConversation("a", ctx());
      bands.push(result.meta.familiarity);
      greetings.push(result.lines[0].text);
    }

    assert.deepEqual(bands, ["stranger", "acquaintance", "familiar", "close"]);
    assert.equal(new Set(greetings).size, 4);
    assert.match(greetings[0], /haven't met|I'm a/i);
  });

  it("changes the greeting with the NPC's attitude, not just familiarity", () => {
    const fond = setup([makeNpc("a")]);
    const cold = setup([makeNpc("a")]);
    for (const w of [fond, cold]) befriend(w, "a", 13);
    fond.relationships.applyAction("a", PLAYER_ID, "gift", 3);
    cold.relationships.applyAction("a", PLAYER_ID, "betrayal", 2);

    const fondResult = fond.dialogue.startConversation("a", ctx());
    const coldResult = cold.dialogue.startConversation("a", ctx());

    assert.equal(fondResult.meta.familiarity, coldResult.meta.familiarity);
    assert.equal(fondResult.meta.attitude, "fond");
    assert.equal(coldResult.meta.attitude, "cold");
    assert.match(text(fondResult), /lifts my spirits/);
    assert.match(text(coldResult), /haven't forgotten what happened/);
    assert.notEqual(
      fond.dialogue.selectResponse("a", "x", "goodbye", ctx()).lines[0].text,
      cold.dialogue.selectResponse("a", "x", "goodbye", ctx()).lines[0].text,
    );
  });

  it("uses the speaker's name once known", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 13);

    const result = world.dialogue.startConversation(
      "a",
      ctx({ speakerName: "Ivy" }),
    );

    assert.match(result.lines[0].text, /Ivy/);
  });

  it("reads the relationship of the right speaker", () => {
    const world = setup([makeNpc("a"), makeNpc("b")]);
    world.relationships.applyAction("a", "b", "betrayal");

    const fromB = world.dialogue.startConversation(
      "a",
      ctx({ speakerId: "b" }),
    );
    const fromPlayer = world.dialogue.startConversation("a", ctx());

    assert.equal(fromB.speakerId, "b");
    assert.equal(fromB.meta.attitude, "cold");
    assert.equal(fromPlayer.meta.attitude, "neutral");
  });
});

describe("DialogueSystem memory relevance", () => {
  it("mentions an important memory of the speaker in the greeting", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 5);
    const stored = world.memory.remember("a", {
      description: "The player helped repair the well.",
      gameTime: 90,
      category: "player",
      importance: 80,
      participants: [PLAYER_ID],
    });
    assert.equal(stored.status, "added");

    const result = world.dialogue.startConversation("a", ctx());

    assert.match(text(result), /The player helped repair the well\./);
    assert.deepEqual(result.meta.memoryIds, [
      stored.status === "added" ? stored.memory.id : "",
    ]);
  });

  it("ignores trivial memories, memories of other people and learned hearsay", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 5);
    world.memory.remember("a", {
      description: "The player nodded hello.",
      gameTime: 90,
      category: "player",
      importance: 10,
      participants: [PLAYER_ID],
    });
    world.memory.remember("a", {
      description: "Mira lost her hat.",
      gameTime: 91,
      category: "social",
      importance: 90,
      participants: ["mira"],
    });
    world.memory.remember("a", {
      description: "The player once stole bread.",
      gameTime: 92,
      category: "player",
      importance: 90,
      participants: [PLAYER_ID],
      source: "learned",
      learnedFrom: "mira",
    });

    const result = world.dialogue.startConversation("a", ctx());

    assert.deepEqual(result.meta.memoryIds, []);
    assert.doesNotMatch(text(result), /nodded|hat|bread/);
  });

  it("does not bring up memories with someone the NPC has only just met", () => {
    const world = setup([makeNpc("a")]);
    world.memory.remember("a", {
      description: "The player helped repair the well.",
      gameTime: 90,
      category: "player",
      importance: 80,
      participants: [PLAYER_ID],
    });

    const result = world.dialogue.startConversation("a", ctx());

    assert.equal(result.meta.familiarity, "stranger");
    assert.deepEqual(result.meta.memoryIds, []);
  });

  it("picks the most relevant memory: importance first, recency as a tiebreaker", () => {
    const world = setup([makeNpc("a")]);
    befriend(world, "a", 5);
    const add = (description: string, gameTime: number, importance: number) =>
      world.memory.remember("a", {
        description,
        gameTime,
        category: "player",
        importance,
        participants: [PLAYER_ID],
      });
    add("The player returned a lost lamb.", 10, 60);
    add("The player saved the harvest.", 20, 95);
    add("The player fixed the gate.", 99, 60);

    assert.match(
      text(world.dialogue.startConversation("a", ctx())),
      /saved the harvest/,
    );

    // Same importance: the more recent one wins.
    const world2 = setup([makeNpc("a")]);
    befriend(world2, "a", 5);
    for (const [d, t] of [
      ["Old favour.", 10],
      ["Recent favour.", 99],
    ] as const) {
      world2.memory.remember("a", {
        description: d,
        gameTime: t,
        category: "player",
        importance: 70,
        participants: [PLAYER_ID],
      });
    }
    assert.match(
      text(world2.dialogue.startConversation("a", ctx())),
      /Recent favour/,
    );
  });

  it("uses a topic's memory filter and skips memory lines when there is none", () => {
    const world = setup([elderRowan], { [ROWAN]: elderRowanDialogue });
    befriend(world, ROWAN, 5);

    const before = world.dialogue.getTopic(ROWAN, "old-well", ctx());
    assert.deepEqual(lineIds(before), ["old-well:history"]);
    assert.deepEqual(before.meta.memoryIds, []);

    world.memory.remember(ROWAN, {
      description: "The player helped repair the well.",
      gameTime: 90,
      category: "player",
      importance: 70,
      participants: [PLAYER_ID],
    });
    world.memory.remember(ROWAN, {
      description: "The player fed the chickens.",
      gameTime: 95,
      category: "player",
      importance: 90,
      participants: [PLAYER_ID],
    });

    const after = world.dialogue.getTopic(ROWAN, "old-well", ctx());
    assert.ok(lineIds(after).includes("old-well:remembered-help"));
    assert.match(text(after), /repair the well/);
    assert.doesNotMatch(text(after), /chickens/);
  });

  it("recounts shared memories only when there are some, crediting who told the NPC", () => {
    const world = setup([makeNpc("a"), makeNpc("mira", { name: "Mira" })]);
    assert.ok(
      !world.dialogue
        .getAvailableTopics("a", ctx())
        .some((t) => t.id === "shared-memories"),
    );
    assert.equal(
      world.dialogue.getTopic("a", "shared-memories", ctx()).reason,
      "unknown-topic",
    );

    world.memory.remember("a", {
      description: "The player carried water to the square.",
      gameTime: 90,
      category: "player",
      participants: [PLAYER_ID],
    });
    world.memory.remember("a", {
      description: "The player won the footrace.",
      gameTime: 91,
      category: "player",
      participants: [PLAYER_ID],
      source: "learned",
      learnedFrom: "mira",
    });

    const result = world.dialogue.getTopic("a", "shared-memories", ctx());

    assert.equal(result.status, "ok");
    assert.match(text(result), /I remember this\. The player carried water/);
    assert.match(
      text(result),
      /Mira told me this\. The player won the footrace/,
    );
  });
});

describe("DialogueSystem knowledge restrictions", () => {
  it("hides and refuses a topic the NPC does not know", () => {
    const world = setup([makeNpc("a"), makeNpc("b")], {
      a: authored("a"),
      b: { npcId: "b", topics: authored("b").topics },
    });

    // "a" knows the cave; "b" has the same topic but not the fact.
    assert.ok(
      world.dialogue
        .getAvailableTopics("a", ctx())
        .some((t) => t.id === "cave"),
    );
    assert.ok(
      !world.dialogue
        .getAvailableTopics("b", ctx())
        .some((t) => t.id === "cave"),
    );

    const known = world.dialogue.getTopic("a", "cave", ctx());
    assert.equal(known.status, "ok");
    assert.match(text(known), /past the pond/);
    assert.deepEqual(known.meta.factIds, ["secret-cave"]);

    const unknown = world.dialogue.getTopic("b", "cave", ctx());
    assert.equal(unknown.status, "declined");
    assert.equal(unknown.reason, "no-knowledge");
    assert.doesNotMatch(text(unknown), /pond/);
  });

  it("opens a topic after grantKnowledge, for that NPC only", () => {
    const world = setup([makeNpc("a"), makeNpc("b")], {
      a: { npcId: "a", topics: authored("a").topics },
      b: { npcId: "b", topics: authored("b").topics },
    });

    assert.equal(world.dialogue.knows("a", "secret-cave"), false);
    assert.equal(world.dialogue.grantKnowledge("a", "secret-cave"), true);
    assert.equal(world.dialogue.grantKnowledge("a", "secret-cave"), false);

    assert.equal(world.dialogue.getTopic("a", "cave", ctx()).status, "ok");
    assert.equal(
      world.dialogue.getTopic("b", "cave", ctx()).reason,
      "no-knowledge",
    );
  });

  it("treats a topic that does not exist like one the NPC does not know", () => {
    const world = setup([makeNpc("a")]);

    const result = world.dialogue.getTopic("a", "nope", ctx());

    assert.equal(result.status, "declined");
    assert.equal(result.reason, "unknown-topic");
    assert.equal(result.topicId, null);
  });

  it("only discusses people the NPC has a relationship or memory with", () => {
    const world = setup([
      makeNpc("a"),
      makeNpc("mira", { name: "Mira" }),
      makeNpc("stranger", { name: "Tam" }),
    ]);
    world.relationships.applyAction("a", "mira", "gift", 3);
    world.memory.remember("a", {
      description: "Mira shared her bread with me.",
      gameTime: 50,
      category: "social",
      participants: ["mira"],
    });

    const topics = world.dialogue
      .getAvailableTopics("a", ctx())
      .map((t) => t.id);
    assert.ok(topics.includes("about:mira"));
    assert.ok(!topics.includes("about:stranger"));

    const about = world.dialogue.getTopic("a", "about:mira", ctx());
    assert.equal(about.status, "ok");
    assert.match(text(about), /think very well of Mira/);
    assert.match(text(about), /Mira shared her bread/);

    const nobody = world.dialogue.getTopic("a", "about:stranger", ctx());
    assert.equal(nobody.status, "declined");
    assert.doesNotMatch(text(nobody), /Tam/);
  });

  it("flags secondhand information as hearsay", () => {
    const world = setup([makeNpc("a"), makeNpc("mira", { name: "Mira" })]);
    world.memory.remember("a", {
      description: "Mira lost her prize goat.",
      gameTime: 50,
      category: "social",
      participants: ["mira"],
      source: "learned",
      learnedFrom: PLAYER_ID,
    });

    const about = world.dialogue.getTopic(
      "a",
      "about:mira",
      ctx({ speakerName: "Ivy" }),
    );

    assert.match(text(about), /Ivy told me this\. Mira lost her prize goat\./);
    assert.match(text(about), /only what I've been told/);
  });

  it("never offers 'about' for the speaker or the NPC itself", () => {
    const world = setup([makeNpc("a"), makeNpc("b")]);
    world.relationships.applyAction("a", "b", "gift");
    world.relationships.applyAction("a", PLAYER_ID, "gift");

    const topics = world.dialogue
      .getAvailableTopics("a", ctx({ speakerId: "b" }))
      .map((t) => t.id);

    assert.ok(!topics.includes("about:b"));
    assert.ok(!topics.includes("about:a"));
    assert.ok(topics.includes(`about:${PLAYER_ID}`));
  });
});

describe("DialogueSystem conditions and topics", () => {
  function conditional(npcId: string): NpcDialogueData {
    return {
      npcId,
      topics: [
        {
          id: "trusted",
          label: "A private matter",
          conditions: [{ type: "relationship", stat: "trust", min: 60 }],
          lines: [{ id: "a", text: "Between us, then." }],
          responses: [
            { id: "ok", text: "Thank you.", next: null },
            {
              id: "ask-more",
              text: "Tell me more.",
              next: "deeper",
              conditions: [
                { type: "relationship", stat: "familiarity", min: 35 },
              ],
              effects: [{ type: "setFlag", key: "heard-more", value: true }],
            },
          ],
        },
        {
          id: "deeper",
          label: "Deeper matter",
          conditions: [{ type: "flag", key: "never" }],
          lines: [{ id: "a", text: "There is more." }],
          effects: [{ type: "grantKnowledge", factId: "deep" }],
        },
        {
          id: "weather",
          label: "Ask about the weather",
          conditions: [
            { type: "time", from: 6, to: 12 },
            {
              type: "any",
              conditions: [
                { type: "activity", is: ["work"] },
                { type: "location", placeIds: ["pond"] },
              ],
            },
          ],
          lines: [
            { id: "a", text: "A fine morning." },
            {
              id: "b",
              text: "Rain is coming.",
              conditions: [{ type: "flag", key: "sky", equals: "grey" }],
            },
            {
              id: "c",
              text: "Not sleeping well.",
              conditions: [{ type: "need", need: "energy", max: 30 }],
            },
            {
              id: "d",
              text: "I'm no dreamer.",
              conditions: [{ type: "trait", trait: "openness", max: 40 }],
            },
          ],
        },
      ],
    };
  }

  it("shows a relationship-gated topic only when the relationship allows it", () => {
    const world = setup([makeNpc("a")], { a: conditional("a") });
    const ids = () =>
      world.dialogue.getAvailableTopics("a", ctx()).map((t) => t.id);

    assert.ok(!ids().includes("trusted"));
    assert.equal(
      world.dialogue.getTopic("a", "trusted", ctx()).reason,
      "conditions",
    );

    world.relationships.applyAction("a", PLAYER_ID, "help", 2);

    assert.ok(ids().includes("trusted"));
    const result = world.dialogue.getTopic("a", "trusted", ctx());
    assert.equal(result.status, "ok");
    assert.match(text(result), /Between us/);
  });

  it("filters player response options by their own conditions", () => {
    const world = setup([makeNpc("a")], { a: conditional("a") });
    world.relationships.applyAction("a", PLAYER_ID, "help", 2);

    const early = world.dialogue.getTopic("a", "trusted", ctx());
    assert.deepEqual(
      early.responses.map((r) => r.id),
      ["ok", "goodbye"],
    );
    assert.equal(
      world.dialogue.selectResponse("a", "trusted", "ask-more", ctx()).reason,
      "conditions",
    );

    befriend(world, "a", 12);
    const later = world.dialogue.getTopic("a", "trusted", ctx());
    assert.deepEqual(
      later.responses.map((r) => r.id),
      ["ok", "ask-more", "goodbye"],
    );
    assert.equal(later.responses[1].next, "deeper");
  });

  it("returns a response's effects and the next topic without applying anything", () => {
    const world = setup([makeNpc("a")], { a: conditional("a") });
    world.relationships.applyAction("a", PLAYER_ID, "help", 2);
    befriend(world, "a", 12);
    const before = world.relationships.getRelationship("a", PLAYER_ID);

    // "deeper" needs a flag the caller has not set, so the NPC declines it,
    // but the chosen response's effects still come back.
    const declined = world.dialogue.selectResponse(
      "a",
      "trusted",
      "ask-more",
      ctx(),
    );
    assert.equal(declined.reason, "conditions");
    assert.deepEqual(declined.effects, [
      { type: "setFlag", key: "heard-more", value: true },
    ]);

    const flagged = world.dialogue.selectResponse(
      "a",
      "trusted",
      "ask-more",
      ctx({ storyFlags: { never: true } }),
    );
    assert.equal(flagged.status, "ok");
    assert.equal(flagged.topicId, "deeper");
    assert.deepEqual(flagged.effects, [
      { type: "setFlag", key: "heard-more", value: true },
      { type: "grantKnowledge", factId: "deep" },
    ]);

    assert.deepEqual(
      world.relationships.getRelationship("a", PLAYER_ID),
      before,
    );
    assert.equal(world.dialogue.knows("a", "deep"), false);
  });

  it("ends the conversation with a farewell and a suggested relationship effect", () => {
    const world = setup([makeNpc("a")], { a: conditional("a") });
    world.relationships.applyAction("a", PLAYER_ID, "help", 2);

    const viaGoodbye = world.dialogue.selectResponse(
      "a",
      "trusted",
      "goodbye",
      ctx(),
    );
    const viaAuthored = world.dialogue.selectResponse(
      "a",
      "trusted",
      "ok",
      ctx(),
    );

    for (const result of [viaGoodbye, viaAuthored]) {
      assert.equal(result.ended, true);
      assert.equal(result.lines[0].id, "farewell");
      assert.deepEqual(result.effects.at(-1), {
        type: "relationshipAction",
        action: "conversation",
      });
      assert.deepEqual(result.responses, []);
    }
  });

  it("supports time, activity, location, need, trait, flag, not, any and speaker conditions", () => {
    const world = setup(
      [makeNpc("a", { traits: { openness: 30 }, needs: { energy: 20 } })],
      {
        a: conditional("a"),
      },
    );

    const morning = ctx({ nowGameHours: 24 * 3 + 8 });
    const open = world.dialogue.getTopic("a", "weather", morning);
    assert.deepEqual(lineIds(open), ["weather:a", "weather:c", "weather:d"]);

    const grey = world.dialogue.getTopic(
      "a",
      "weather",
      ctx({ nowGameHours: 8, storyFlags: { sky: "grey" } }),
    );
    assert.deepEqual(lineIds(grey), [
      "weather:a",
      "weather:b",
      "weather:c",
      "weather:d",
    ]);

    // Wrong time of day.
    assert.equal(
      world.dialogue.getTopic("a", "weather", ctx({ nowGameHours: 15 })).reason,
      "conditions",
    );
    // Right time, but neither working nor at the pond.
    assert.equal(
      world.dialogue.getTopic(
        "a",
        "weather",
        ctx({ nowGameHours: 8, activity: "relax" }),
      ).reason,
      "conditions",
    );
    // At the pond instead (the `any` branch).
    assert.equal(
      world.dialogue.getTopic(
        "a",
        "weather",
        ctx({ nowGameHours: 8, activity: "relax", placeId: "pond" }),
      ).status,
      "ok",
    );
  });

  it("evaluates not/all/speaker/time-wrap/memory-count conditions", () => {
    const data: NpcDialogueData = {
      npcId: "a",
      topics: [
        {
          id: "night",
          label: "Night talk",
          conditions: [
            { type: "time", from: 22, to: 4 },
            { type: "not", condition: { type: "speaker", is: "b" } },
            {
              type: "all",
              conditions: [{ type: "memory", category: "player", count: 2 }],
            },
          ],
          lines: [{ id: "a", text: "Late, isn't it?" }],
        },
      ],
    };
    const world = setup([makeNpc("a"), makeNpc("b")], { a: data });
    const night = ctx({ nowGameHours: 24 * 5 + 23 });
    const early = ctx({ nowGameHours: 24 * 5 + 2 });

    assert.equal(
      world.dialogue.getTopic("a", "night", night).reason,
      "conditions",
    );

    for (const [d, t] of [
      ["One.", 1],
      ["Two.", 2],
    ] as const) {
      world.memory.remember("a", {
        description: d,
        gameTime: t,
        category: "player",
        participants: [PLAYER_ID],
      });
    }
    assert.equal(world.dialogue.getTopic("a", "night", night).status, "ok");
    assert.equal(world.dialogue.getTopic("a", "night", early).status, "ok");
    assert.equal(
      world.dialogue.getTopic("a", "night", ctx({ nowGameHours: 12 })).reason,
      "conditions",
    );
    assert.equal(
      world.dialogue.getTopic("a", "night", { ...night, speakerId: "b" })
        .reason,
      "conditions",
    );
  });

  it("supports custom conditions and fails closed when one is not registered", () => {
    const data: NpcDialogueData = {
      npcId: "a",
      topics: [
        {
          id: "quest-talk",
          label: "About the task",
          conditions: [
            { type: "custom", id: "stage-at-least", params: { stage: 2 } },
          ],
          lines: [{ id: "a", text: "Ready for the next step?" }],
        },
      ],
    };
    const world = setup([makeNpc("a")], { a: data });
    const stage = (n: number) => ctx({ storyFlags: { stage: n } });

    assert.equal(
      world.dialogue.getTopic("a", "quest-talk", stage(5)).reason,
      "conditions",
    );

    world.dialogue.registerCondition(
      "stage-at-least",
      ({ context, params }) =>
        Number(context.storyFlags?.stage ?? 0) >= Number(params.stage),
    );

    assert.equal(
      world.dialogue.getTopic("a", "quest-talk", stage(1)).reason,
      "conditions",
    );
    assert.equal(
      world.dialogue.getTopic("a", "quest-talk", stage(2)).status,
      "ok",
    );
    assert.throws(
      () => world.dialogue.registerCondition("stage-at-least", () => true),
      /already registered/,
    );
  });

  it("orders authored topics by priority, then id, before the built-in ones", () => {
    const data: NpcDialogueData = {
      npcId: "a",
      topics: [
        { id: "b-low", label: "B", lines: [{ id: "x", text: "." }] },
        { id: "a-low", label: "A", lines: [{ id: "x", text: "." }] },
        {
          id: "high",
          label: "H",
          priority: 5,
          lines: [{ id: "x", text: "." }],
        },
      ],
    };
    const world = setup([makeNpc("a")], { a: data });

    assert.deepEqual(
      world.dialogue.getAvailableTopics("a", ctx()).map((t) => t.id),
      ["high", "a-low", "b-low", "how-are-you", "what-doing"],
    );
  });

  it("leaves the current topic out of the next topic list", () => {
    const world = setup([makeNpc("a")], { a: authored("a") });

    const result = world.dialogue.getTopic("a", "cave", ctx());

    assert.ok(!result.topics.some((t) => t.id === "cave"));
    assert.ok(result.topics.some((t) => t.id === "how-are-you"));
  });
});

describe("DialogueSystem story-specific dialogue", () => {
  it("replaces the generated greeting with a matching authored override", () => {
    const world = setup([elderRowan], { [ROWAN]: elderRowanDialogue });
    befriend(world, ROWAN, 5);

    const normal = world.dialogue.startConversation(ROWAN, ctx());
    const story = world.dialogue.startConversation(
      ROWAN,
      ctx({ storyFlags: { "well-repaired": true }, speakerName: "Ivy" }),
    );

    assert.equal(normal.lines[0].id, "greeting:opening");
    assert.deepEqual(lineIds(story), ["greeting:well-mended:thanks"]);
    assert.match(text(story), /Ivy! The well is mended/);
    assert.ok(story.topics.length > 0);
  });

  it("falls back to the generated greeting when the override does not apply", () => {
    const world = setup([elderRowan], { [ROWAN]: elderRowanDialogue });

    // Flag set, but Rowan has not met the player yet (override needs familiarity).
    const result = world.dialogue.startConversation(
      ROWAN,
      ctx({ storyFlags: { "well-repaired": true } }),
    );

    assert.equal(result.lines[0].id, "greeting:opening");
  });

  it("layers authored lines by relationship and gates personal topics", () => {
    const world = setup([elderRowan], { [ROWAN]: elderRowanDialogue });
    befriend(world, ROWAN, 5);

    assert.deepEqual(
      lineIds(world.dialogue.getTopic(ROWAN, "village-history", ctx())),
      ["village-history:intro"],
    );
    assert.ok(
      !world.dialogue
        .getAvailableTopics(ROWAN, ctx())
        .some((t) => t.id === "lost-wife"),
    );

    world.relationships.applyAction(ROWAN, PLAYER_ID, "help", 3);
    befriend(world, ROWAN, 10);

    assert.deepEqual(
      lineIds(world.dialogue.getTopic(ROWAN, "village-history", ctx())),
      ["village-history:intro", "village-history:trusted"],
    );
    const wife = world.dialogue.getTopic(
      ROWAN,
      "lost-wife",
      ctx({ nowGameHours: 120 }),
    );
    assert.equal(wife.status, "ok");
    assert.deepEqual(wife.effects, [
      {
        type: "remember",
        description: "Told the player about losing my wife.",
        category: "player",
        importance: 70,
        participants: ["player"],
        gameTime: 120,
      },
    ]);
  });

  it("follows authored response links between topics", () => {
    const world = setup([elderRowan], { [ROWAN]: elderRowanDialogue });
    befriend(world, ROWAN, 5);

    const history = world.dialogue.getTopic(ROWAN, "village-history", ctx());
    assert.deepEqual(
      history.responses.map((r) => [r.id, r.next]),
      [
        ["about-well", "old-well"],
        ["thanks", null],
        ["goodbye", null],
      ],
    );

    const next = world.dialogue.selectResponse(
      ROWAN,
      "village-history",
      "about-well",
      ctx(),
    );
    assert.equal(next.topicId, "old-well");
    assert.match(text(next), /dug that well by hand/);
  });
});

describe("DialogueSystem determinism and purity", () => {
  function fullScenario(): World {
    const world = setup(
      [elderRowan, makeNpc("mira", { name: "Mira", needs: { hunger: 12 } })],
      { [ROWAN]: elderRowanDialogue },
    );
    befriend(world, ROWAN, 6);
    world.relationships.applyAction(ROWAN, "mira", "gift");
    world.memory.remember(ROWAN, {
      description: "The player helped repair the well.",
      gameTime: 90,
      category: "player",
      importance: 70,
      participants: [PLAYER_ID],
    });
    return world;
  }

  function transcript(world: World): unknown[] {
    const c = ctx({
      storyFlags: { "well-repaired": true },
      speakerName: "Ivy",
    });
    return [
      world.dialogue.startConversation(ROWAN, c),
      world.dialogue.getTopic(ROWAN, "old-well", c),
      world.dialogue.getTopic(ROWAN, "about:mira", c),
      world.dialogue.getTopic(ROWAN, "shared-memories", c),
      world.dialogue.getTopic("mira", "how-are-you", c),
      world.dialogue.selectResponse(ROWAN, "old-well", "goodbye", c),
    ];
  }

  it("gives identical output for identical state, in the same or a fresh system", () => {
    const world = fullScenario();

    const first = transcript(world);
    const second = transcript(world);
    const fresh = transcript(fullScenario());

    assert.deepEqual(second, first);
    assert.deepEqual(fresh, first);
    assert.equal(JSON.stringify(fresh), JSON.stringify(first));
  });

  it("varies wording only when the variation seed changes, and consistently per seed", () => {
    const world = setup([makeNpc("a")]);
    const openings = new Set<string>();

    for (let seed = 0; seed < 20; seed += 1) {
      const a = world.dialogue.startConversation(
        "a",
        ctx({ variationSeed: seed }),
      );
      const b = world.dialogue.startConversation(
        "a",
        ctx({ variationSeed: seed }),
      );
      assert.deepEqual(a, b);
      openings.add(a.lines[0].text);
    }

    assert.equal(openings.size, 2);
  });

  it("does not depend on the clock when nothing time-based applies", () => {
    const world = setup([makeNpc("a")]);

    const early = world.dialogue.startConversation(
      "a",
      ctx({ nowGameHours: 10 }),
    );
    const late = world.dialogue.startConversation(
      "a",
      ctx({ nowGameHours: 999 }),
    );

    assert.deepEqual(early, late);
  });

  it("never changes relationships, memories, needs or knowledge", () => {
    const world = fullScenario();
    const snapshot = () =>
      JSON.stringify([
        world.relationships.getRelationshipsOf(ROWAN),
        world.relationships.getRelationshipsOf("mira"),
        world.memory.getMemories(ROWAN),
        world.memory.getMemories("mira"),
        world.needs.getNeeds(ROWAN),
        world.needs.getNeeds("mira"),
        world.dialogue.knows(ROWAN, "village-founding"),
      ]);
    const before = snapshot();

    transcript(world);
    world.dialogue.getTopic(ROWAN, "lost-wife", ctx());
    world.dialogue.selectResponse(ROWAN, "village-history", "thanks", ctx());

    assert.equal(snapshot(), before);
  });

  it("returns deeply frozen plain data that is detached from authored data", () => {
    const data = authored("a", {
      topics: [
        {
          id: "cave",
          label: "Cave",
          requiresKnowledge: ["secret-cave"],
          lines: [{ id: "a", text: "Past the pond." }],
          effects: [{ type: "setFlag", key: "k", value: 1 }],
        },
      ],
    });
    const world = setup([makeNpc("a")], { a: data });

    const result = world.dialogue.getTopic("a", "cave", ctx());

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.lines));
    assert.ok(Object.isFrozen(result.lines[0]));
    assert.ok(Object.isFrozen(result.effects[0]));
    assert.ok(Object.isFrozen(result.meta.style));
    assert.throws(() => {
      (result.lines[0] as { text: string }).text = "changed";
    }, TypeError);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);

    // Editing the authored object afterwards changes nothing.
    data.topics![0].lines = [{ id: "a", text: "Changed." }];
    assert.match(
      text(world.dialogue.getTopic("a", "cave", ctx())),
      /Past the pond/,
    );
  });
});

describe("DialogueSystem NPC isolation", () => {
  it("keeps memories, topics and knowledge separate per NPC", () => {
    const world = setup(
      [makeNpc("a", { name: "Ada" }), makeNpc("b", { name: "Bo" })],
      {
        a: authored("a"),
      },
    );
    befriend(world, "a", 5);
    befriend(world, "b", 5);
    world.memory.remember("a", {
      description: "The player healed my dog.",
      gameTime: 90,
      category: "player",
      importance: 90,
      participants: [PLAYER_ID],
    });

    const a = world.dialogue.startConversation("a", ctx());
    const b = world.dialogue.startConversation("b", ctx());

    assert.match(text(a), /healed my dog/);
    assert.doesNotMatch(text(b), /healed my dog/);
    assert.deepEqual(b.meta.memoryIds, []);
    assert.ok(
      !world.dialogue
        .getAvailableTopics("b", ctx())
        .some((t) => t.id === "shared-memories"),
    );
    assert.ok(
      world.dialogue
        .getAvailableTopics("a", ctx())
        .some((t) => t.id === "cave"),
    );
    assert.equal(
      world.dialogue.getTopic("b", "cave", ctx()).reason,
      "unknown-topic",
    );
    assert.equal(a.npcName, "Ada");
    assert.equal(b.npcName, "Bo");
  });

  it("does not let one NPC's memory of a person leak into another's 'about' topic", () => {
    const world = setup([
      makeNpc("a"),
      makeNpc("b"),
      makeNpc("mira", { name: "Mira" }),
    ]);
    world.memory.remember("a", {
      description: "Mira sang at the fair.",
      gameTime: 5,
      category: "social",
      participants: ["mira"],
    });

    assert.equal(
      world.dialogue.getTopic("a", "about:mira", ctx()).status,
      "ok",
    );
    assert.equal(
      world.dialogue.getTopic("b", "about:mira", ctx()).status,
      "declined",
    );
  });

  it("changes in one NPC's relationship do not alter another's greeting", () => {
    const world = setup([makeNpc("a"), makeNpc("b")]);
    const before = world.dialogue.startConversation("b", ctx());

    world.relationships.applyAction("a", PLAYER_ID, "betrayal");
    befriend(world, "a", 20);

    assert.deepEqual(world.dialogue.startConversation("b", ctx()), before);
  });

  it("reads each NPC's own needs", () => {
    const world = setup([
      makeNpc("hungry", { needs: { hunger: 5 } }),
      makeNpc("full"),
    ]);

    assert.ok(
      lineIds(world.dialogue.startConversation("hungry", ctx())).includes(
        "greeting:need",
      ),
    );
    assert.ok(
      !lineIds(world.dialogue.startConversation("full", ctx())).includes(
        "greeting:need",
      ),
    );
  });

  it("forgets an NPC when unregistered", () => {
    const world = setup([makeNpc("a"), makeNpc("b")]);

    assert.equal(world.dialogue.unregisterNpc("a"), true);
    assert.equal(world.dialogue.unregisterNpc("a"), false);
    assert.equal(world.dialogue.hasNpc("a"), false);
    assert.equal(world.dialogue.hasNpc("b"), true);
    assert.throws(
      () => world.dialogue.startConversation("a", ctx()),
      /not registered/,
    );
  });
});

describe("DialogueSystem input checks", () => {
  it("rejects invalid registration", () => {
    const world = setup([makeNpc("a")]);
    const other = makeNpc("c");
    const bad = (data: NpcDialogueData, pattern: RegExp) =>
      assert.throws(() => world.dialogue.registerNpc(other, data), pattern);

    assert.throws(
      () => world.dialogue.registerNpc(makeNpc("a")),
      /already registered/,
    );
    bad({ npcId: "someone-else" }, /cannot be registered/);
    bad(
      {
        npcId: "c",
        topics: [
          { id: "t", label: "T", lines: [] },
          { id: "t", label: "T", lines: [] },
        ],
      },
      /duplicate or reserved topic/,
    );
    bad(
      { npcId: "c", topics: [{ id: "how-are-you", label: "T", lines: [] }] },
      /reserved topic/,
    );
    bad(
      { npcId: "c", topics: [{ id: "about:x", label: "T", lines: [] }] },
      /reserved topic/,
    );
    bad(
      {
        npcId: "c",
        topics: [
          { id: "t", label: "T", lines: [{ id: "l", text: "Hi {nobody}" }] },
        ],
      },
      /unknown placeholder/,
    );
    bad(
      {
        npcId: "c",
        topics: [
          {
            id: "t",
            label: "T",
            lines: [],
            responses: [{ id: "r", text: "R", next: "missing" }],
          },
        ],
      },
      /unknown topic/,
    );
    bad(
      {
        npcId: "c",
        topics: [
          {
            id: "t",
            label: "T",
            lines: [],
            responses: [{ id: "goodbye", text: "R" }],
          },
        ],
      },
      /reserved response/,
    );
    bad(
      {
        npcId: "c",
        knowledge: [
          { id: "f", description: "" },
          { id: "f", description: "" },
        ],
      },
      /duplicate fact/,
    );
    assert.equal(world.dialogue.hasNpc("c"), false);
  });

  it("rejects an invalid context, unknown speakers and self-talk", () => {
    const world = setup([makeNpc("a")]);

    assert.throws(
      () => world.dialogue.startConversation("ghost", ctx()),
      /not registered/,
    );
    assert.throws(
      () => world.dialogue.startConversation("a", ctx({ nowGameHours: NaN })),
      /finite/,
    );
    assert.throws(
      () =>
        world.dialogue.startConversation(
          "a",
          ctx({ activity: "dance" as never }),
        ),
      /unknown activity/,
    );
    assert.throws(
      () => world.dialogue.startConversation("a", ctx({ speakerId: "nobody" })),
      /not registered/,
    );
    assert.throws(
      () => world.dialogue.startConversation("a", ctx({ speakerId: "a" })),
      /itself/,
    );
  });
});

/*
 * HOW TO RUN: compile with tsc and run the compiled file with node --test,
 * exactly like the other tests, e.g.
 *   node --test .test-build/game/ai/DialogueSystem.test.js
 */
