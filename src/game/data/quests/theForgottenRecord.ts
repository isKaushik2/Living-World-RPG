import type { QuestDefinition } from "../questTypes";

/**
 * Elder Rowan's first quest. Authored data only: it lives apart from
 * Rowan's NPC profile and runtime state.
 *
 * Story: Rowan remembers that a record of the village's founding was lost
 * long ago. If the player earns his trust he asks them to find it. What the
 * player does with it decides how Rowan (and the village) see them.
 *
 * Knowledge: Rowan knows the record exists and roughly where it was kept,
 * but he has NEVER read it, so he does not know its contents until the
 * player lets him. Nobody else knows anything about it.
 *
 * Story flags it sets: "record-restored", "record-shared-publicly",
 * "record-hidden", "record-abandoned", "rowan-withdrew-request".
 */

const ROWAN = "elder-rowan";
const QUEST = "the-forgotten-record";

export const FORGOTTEN_RECORD_QUEST_ID = QUEST;

/** Quest fact ids. They match the fact ids used by Rowan's dialogue. */
export const FORGOTTEN_RECORD_FACTS = {
  exists: "forgotten-record:exists",
  lastSeen: "forgotten-record:last-seen",
  contents: "forgotten-record:contents",
} as const;

export const theForgottenRecord: QuestDefinition = {
  id: QUEST,
  title: "The Forgotten Record",
  description:
    "Elder Rowan has long wondered what became of the record of the village's founding. " +
    "He will only trust someone he knows well with the search.",
  giverNpcId: ROWAN,

  // Rowan must know of the record AND trust the player enough to ask.
  prerequisites: [
    { type: "knows", npcId: ROWAN, factId: FORGOTTEN_RECORD_FACTS.exists },
    { type: "relationship", npcId: ROWAN, stat: "trust", min: 55 },
    { type: "relationship", npcId: ROWAN, stat: "familiarity", min: 20 },
  ],

  // If Rowan loses faith in the player while the search is on, he calls it off.
  failConditions: [
    { type: "relationship", npcId: ROWAN, stat: "trust", max: 20 },
  ],

  knowledge: [
    {
      id: FORGOTTEN_RECORD_FACTS.exists,
      description: "A record of the village's founding was lost long ago.",
      knownBy: [ROWAN],
    },
    {
      id: FORGOTTEN_RECORD_FACTS.lastSeen,
      description:
        "The record was last kept somewhere around the old village house.",
      knownBy: [ROWAN],
    },
    {
      id: FORGOTTEN_RECORD_FACTS.contents,
      description:
        "The record shows the founders chose the village square together, on the word of Rowan's late wife.",
      knownBy: [],
    },
  ],

  objectives: [
    {
      id: "ask-rowan",
      description: "Ask Elder Rowan about the lost record.",
    },
    {
      id: "find-record",
      description: "Search around the old village house for the record.",
      target: 3,
      requires: ["ask-rowan"],
      effects: [{ type: "setFlag", key: "record-found", value: true }],
    },
    {
      id: "read-record",
      description: "Read the record before deciding what to do with it.",
      optional: true,
      requires: ["find-record"],
      effects: [{ type: "setFlag", key: "player-read-record", value: true }],
    },
    {
      id: "return-record",
      description: "Return the record to Elder Rowan.",
      requires: ["find-record"],
      // Only possible once the player has chosen to give it to him.
      conditions: [
        {
          type: "decision",
          decisionId: "record-choice",
          choiceId: "return-to-rowan",
        },
      ],
    },
  ],

  decisions: [
    {
      id: "record-choice",
      description: "You hold the founding record. What will you do with it?",
      conditions: [{ type: "objective", objectiveId: "find-record" }],
      choices: [
        { id: "return-to-rowan", text: "Bring it to Rowan, as he asked." },
        { id: "share-with-village", text: "Show it to the whole village." },
        { id: "keep-secret", text: "Keep it to myself." },
      ],
    },
  ],

  outcomes: [
    {
      id: "restored",
      description: "Rowan has the record back, and learns what it says.",
      result: "completed",
      priority: 10,
      conditions: [
        {
          type: "decision",
          decisionId: "record-choice",
          choiceId: "return-to-rowan",
        },
      ],
      requiredObjectives: ["ask-rowan", "find-record", "return-record"],
      effects: [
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
        },
        {
          type: "revealFact",
          npcId: ROWAN,
          factId: FORGOTTEN_RECORD_FACTS.contents,
        },
        { type: "setFlag", key: "record-restored", value: true },
        {
          type: "reward",
          rewardType: "item",
          id: "founders-ledger",
          amount: 1,
        },
        { type: "reward", rewardType: "reputation", id: "village", amount: 5 },
      ],
    },
    {
      id: "shared-trusted",
      description:
        "The player showed the village the record. Rowan trusts them enough to understand.",
      result: "completed",
      priority: 20,
      conditions: [
        {
          type: "decision",
          decisionId: "record-choice",
          choiceId: "share-with-village",
        },
        { type: "relationship", npcId: ROWAN, stat: "trust", min: 70 },
      ],
      requiredObjectives: ["ask-rowan", "find-record"],
      effects: [
        {
          type: "relationshipAction",
          npcId: ROWAN,
          action: "help",
          intensity: 1,
        },
        {
          type: "remember",
          npcId: ROWAN,
          description:
            "The player shared the founding record with the village. I would have asked first, but I trust their heart.",
          category: "player",
          importance: 75,
          participants: ["player"],
        },
        {
          type: "revealFact",
          npcId: ROWAN,
          factId: FORGOTTEN_RECORD_FACTS.contents,
        },
        { type: "setFlag", key: "record-shared-publicly", value: true },
        { type: "reward", rewardType: "reputation", id: "village", amount: 10 },
      ],
    },
    {
      id: "shared-betrayed",
      description:
        "The player showed the village the record before Rowan, who does not trust them enough to forgive it.",
      result: "completed",
      priority: 10,
      conditions: [
        {
          type: "decision",
          decisionId: "record-choice",
          choiceId: "share-with-village",
        },
      ],
      requiredObjectives: ["ask-rowan", "find-record"],
      effects: [
        {
          type: "relationshipAction",
          npcId: ROWAN,
          action: "brokenPromise",
          intensity: 1,
        },
        {
          type: "remember",
          npcId: ROWAN,
          description:
            "The player made the founding record public before ever showing it to me.",
          category: "player",
          importance: 80,
          participants: ["player"],
        },
        {
          type: "revealFact",
          npcId: ROWAN,
          factId: FORGOTTEN_RECORD_FACTS.contents,
        },
        { type: "setFlag", key: "record-shared-publicly", value: true },
        { type: "reward", rewardType: "reputation", id: "village", amount: 5 },
      ],
    },
    {
      id: "kept-secret",
      description:
        "The player kept the record. Rowan never learns it was found.",
      result: "completed",
      priority: 10,
      conditions: [
        {
          type: "decision",
          decisionId: "record-choice",
          choiceId: "keep-secret",
        },
      ],
      requiredObjectives: ["ask-rowan", "find-record"],
      effects: [
        { type: "setFlag", key: "record-hidden", value: true },
        { type: "custom", id: "player-holds-record", data: { questId: QUEST } },
      ],
    },
    {
      id: "lost-faith",
      description:
        "Rowan no longer trusts the player and calls off the search.",
      result: "failed",
      priority: 10,
      conditions: [
        { type: "relationship", npcId: ROWAN, stat: "trust", max: 20 },
      ],
      effects: [
        {
          type: "remember",
          npcId: ROWAN,
          description: "I no longer trust the player to carry out my errand.",
          category: "player",
          importance: 70,
          participants: ["player"],
        },
        { type: "setFlag", key: "rowan-withdrew-request", value: true },
      ],
    },
    {
      id: "abandoned",
      description: "The player gave up on the search.",
      result: "failed",
      effects: [
        {
          type: "relationshipAction",
          npcId: ROWAN,
          action: "brokenPromise",
          intensity: 0.5,
        },
        {
          type: "remember",
          npcId: ROWAN,
          description: "The player gave up looking for the lost record.",
          category: "player",
          importance: 40,
          participants: ["player"],
        },
        { type: "setFlag", key: "record-abandoned", value: true },
      ],
    },
  ],
};
