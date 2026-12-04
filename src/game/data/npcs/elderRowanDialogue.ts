import type { NpcDialogueData } from "../dialogueTypes";

/**
 * Authored dialogue for Elder Rowan: what he knows, the topics he can talk
 * about, and story-specific greetings. Plain data; no quests yet.
 *
 * Story flags it reads (supplied by the caller): "well-repaired".
 */
export const elderRowanDialogue: NpcDialogueData = {
  npcId: "elder-rowan",

  // Fact ids shared with the quest "the-forgotten-record". Rowan knows the
  // record exists and roughly where it was kept, but has never read it, so he
  // does not know its contents until the quest tells him (grantKnowledge).
  knowledge: [
    {
      id: "forgotten-record:exists",
      description: "A record of the village's founding was lost long ago.",
    },
    {
      id: "forgotten-record:last-seen",
      description:
        "The record was last kept somewhere around the old village house.",
    },
    {
      id: "village-founding",
      description:
        "Rowan helped found the village and remembers its early days.",
    },
    {
      id: "well-history",
      description:
        "The old well was dug by the founders and has been repaired before.",
    },
    {
      id: "wife-loss",
      description: "Rowan lost his wife several years ago and lives alone.",
    },
  ],

  topics: [
    {
      id: "village-history",
      label: "Ask about the village's history",
      requiresKnowledge: ["village-founding"],
      priority: 10,
      lines: [
        {
          id: "intro",
          text: "I was there when the first houses went up. We had little more than a few tools and a great deal of stubbornness.",
        },
        {
          id: "trusted",
          text: "Since you ask so sincerely: the founders argued bitterly over where to put the square. I settled it, and I've never told many that.",
          conditions: [{ type: "relationship", stat: "trust", min: 60 }],
        },
      ],
      responses: [
        {
          id: "about-well",
          text: "What about the old well?",
          next: "old-well",
        },
        { id: "thanks", text: "Thank you for telling me.", next: null },
      ],
    },
    {
      id: "old-well",
      label: "Ask about the old well",
      requiresKnowledge: ["well-history"],
      priority: 5,
      memory: {
        category: "player",
        participant: "speaker",
        textIncludes: "well",
      },
      lines: [
        {
          id: "history",
          text: "The founders dug that well by hand. It has served us for longer than I care to count.",
        },
        {
          id: "repaired",
          text: "And it runs sweet again now that it's mended.",
          conditions: [{ type: "flag", key: "well-repaired" }],
        },
        {
          id: "remembered-help",
          text: "I haven't forgotten your part in it. {memory}",
          conditions: [
            {
              type: "memory",
              category: "player",
              participant: "speaker",
              textIncludes: "well",
            },
          ],
        },
      ],
    },
    {
      id: "lost-wife",
      label: "Ask about his family",
      requiresKnowledge: ["wife-loss"],
      priority: 1,
      // Personal: only for people he knows and trusts.
      conditions: [
        { type: "relationship", stat: "familiarity", min: 35 },
        { type: "relationship", stat: "trust", min: 65 },
      ],
      lines: [
        {
          id: "story",
          text: "My wife passed some years ago. The house is quiet now. Talking with the villagers helps more than they know.",
        },
      ],
      effects: [
        {
          type: "remember",
          description: "Told the player about losing my wife.",
          category: "player",
          importance: 70,
          participants: ["player"],
        },
      ],
      responses: [
        { id: "sorry", text: "I'm sorry for your loss.", next: null },
      ],
    },
    {
      id: "forgotten-record",
      label: "Ask about the lost founding record",
      requiresKnowledge: ["forgotten-record:exists"],
      priority: 8,
      lines: [
        {
          id: "intro",
          text: "There was a record of the village's founding, once. It went missing many years ago, and I have never stopped wondering where.",
        },
        {
          id: "trusted",
          text: "I'd only trust someone I know well with this: it was last kept somewhere around my old house. Would you look for it?",
          conditions: [
            { type: "knows", factId: "forgotten-record:last-seen" },
            { type: "relationship", stat: "trust", min: 55 },
            { type: "relationship", stat: "familiarity", min: 20 },
          ],
        },
      ],
      responses: [{ id: "later", text: "I'll think about it.", next: null }],
    },
    {
      id: "record-contents",
      label: "Talk about what the record said",
      requiresKnowledge: ["forgotten-record:contents"],
      priority: 8,
      lines: [
        {
          id: "story",
          text: "So the founders chose the square together, and on my wife's word. I never knew. Thank you for showing me.",
        },
      ],
    },
  ],

  greetingOverrides: [
    {
      id: "well-mended",
      priority: 10,
      conditions: [
        { type: "flag", key: "well-repaired" },
        { type: "relationship", stat: "familiarity", min: 10 },
        { type: "not", condition: { type: "activity", is: ["sleep"] } },
      ],
      lines: [
        {
          id: "thanks",
          text: "{speaker}! The well is mended, and the whole village is talking about it.",
        },
      ],
    },
  ],
};
