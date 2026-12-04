/**
 * Tuning data and generic wording for the DialogueSystem. DATA ONLY: numbers
 * and text, no logic.
 *
 * Placeholders in text: {name} {speaker} {place} {atPlace} {activity} {memory} {target}.
 * Each list holds variants; the system picks one deterministically.
 */

import type {
  AttitudeBand,
  FamiliarityBand,
  MoodStyle,
  VerbosityStyle,
  WarmthStyle,
} from "./dialogueTypes";
import type { NeedType, NpcActivity } from "./npcTypes";

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

/** Personality score (0-100) at which a style applies. */
export const STYLE_THRESHOLDS = Object.freeze({
  warmAgreeableness: 65,
  bluntAgreeableness: 35,
  chattyExtraversion: 60,
  reservedExtraversion: 40,
  anxiousNeuroticism: 65,
});

/** A relationship familiarity at or above the value is in that band. */
export const FAMILIARITY_THRESHOLDS = Object.freeze({
  acquaintance: 10,
  familiar: 35,
  close: 65,
});

/**
 * Attitude score = affinity * AFFINITY_WEIGHT + trust * (1 - AFFINITY_WEIGHT).
 * Below `cold` is cold, below `wary` is wary, above `fond` is fond.
 */
export const ATTITUDE_AFFINITY_WEIGHT = 0.7;
export const ATTITUDE_THRESHOLDS = Object.freeze({
  cold: 30,
  wary: 45,
  fond: 62,
});

/** A need at or below this value is worth mentioning (critical-only for reserved NPCs). */
export const NEED_MENTION_MAX = 30;
export const NEED_MENTION_MAX_RESERVED = 10;

/** Only memories at least this important are mentioned unprompted in a greeting. */
export const GREETING_MEMORY_MIN_IMPORTANCE = 50;

/** Memory relevance: how much each factor adds. Recency fades over RECENCY_WINDOW hours. */
export const MEMORY_RELEVANCE = Object.freeze({
  speakerParticipant: 40,
  textMatch: 30,
  categoryMatch: 15,
  recencyMax: 20,
  recencyWindowGameHours: 72,
});

/** Most memories one built-in topic recounts. */
export const MAX_MEMORIES_PER_TOPIC = 2;

// ---------------------------------------------------------------------------
// Wording (generic; story-specific lines are authored per NPC)
// ---------------------------------------------------------------------------

type Variants = readonly string[];

export const OPENINGS: Readonly<
  Record<WarmthStyle, Readonly<Record<FamiliarityBand, Variants>>>
> = {
  warm: {
    stranger: [
      "Hello there! I don't believe we've met. I'm {name}.",
      "Welcome, friend. I'm {name}. What brings you to me?",
    ],
    acquaintance: [
      "Good to see you again.",
      "Hello again. How are you getting on?",
    ],
    familiar: [
      "{speaker}! Good to see you.",
      "Ah, {speaker}. Come, sit a while.",
    ],
    close: [
      "{speaker}, my dear friend! Always a joy.",
      "There you are, {speaker}! I was hoping you'd stop by.",
    ],
  },
  neutral: {
    stranger: [
      "Hello. I don't think we've met. I'm {name}.",
      "Good day. I'm {name}.",
    ],
    acquaintance: ["Hello again.", "Good day to you."],
    familiar: ["Hello, {speaker}.", "Ah, {speaker}. Good to see you."],
    close: [
      "{speaker}. Good to see you, as always.",
      "Welcome back, {speaker}.",
    ],
  },
  blunt: {
    stranger: [
      "Who are you? I'm {name}. State your business.",
      "Yes? I don't know you.",
    ],
    acquaintance: ["You again. What is it?", "Yes? Make it quick."],
    familiar: [
      "{speaker}. What do you want?",
      "Oh, it's you, {speaker}. Go on.",
    ],
    close: [
      "{speaker}. Fine, sit. What's on your mind?",
      "Took you long enough, {speaker}.",
    ],
  },
};

/** Said after the opening when the NPC feels strongly. "neutral" says nothing extra. */
export const ATTITUDE_REMARKS: Readonly<
  Record<
    Exclude<AttitudeBand, "neutral">,
    Readonly<Record<WarmthStyle, string>>
  >
> = {
  fond: {
    warm: "It always lifts my spirits to see you.",
    neutral: "I'm glad you came.",
    blunt: "Don't tell anyone, but I'm glad you're here.",
  },
  wary: {
    warm: "I hope we can clear the air between us.",
    neutral: "I'll hear you out.",
    blunt: "Don't push your luck.",
  },
  cold: {
    warm: "I... haven't forgotten what happened between us.",
    neutral: "I haven't much to say to you.",
    blunt: "I've nothing good to say to you.",
  },
};

/** A remembered moment with the speaker, mentioned in a greeting. */
export const GREETING_MEMORY_REMARKS: Readonly<Record<AttitudeBand, string>> = {
  fond: "I still think about it. {memory}",
  neutral: "I recall this: {memory}",
  wary: "I haven't forgotten. {memory}",
  cold: "I haven't forgotten. {memory}",
};

/** Recounting a memory in a topic. `{teller}` is who told the NPC (learned memories only). */
export const RECOUNT_EXPERIENCED = "I remember this. {memory}";
export const RECOUNT_LEARNED = "{teller} told me this. {memory}";

/** What a sleeping NPC offers instead of a conversation. */
export const ASLEEP_LINES: Readonly<Record<WarmthStyle, Variants>> = {
  warm: [
    "Mmm... is someone there? Forgive me, I'm fast asleep. Come back in the morning?",
  ],
  neutral: ["Zzz... hm? Not now. Come back later."],
  blunt: ["Go away. I'm sleeping."],
};

/** "I was just {activity}". */
export const ACTIVITY_PHRASES: Readonly<Record<NpcActivity, string>> = {
  sleep: "resting",
  eat: "having a meal",
  work: "getting some work done",
  socialize: "chatting with folk",
  relax: "taking a moment to rest",
  wander: "taking a stroll",
  errand: "running an errand",
};

export const ACTIVITY_ASIDES: Variants = [
  "I was just {activity}{atPlace}.",
  "You caught me {activity}{atPlace}.",
];

/** Said when a need is low. */
export const NEED_ASIDES: Readonly<
  Record<NeedType, Readonly<Record<MoodStyle, string>>>
> = {
  hunger: {
    calm: "My stomach is rumbling, I admit.",
    anxious: "I'm so hungry I can hardly think straight.",
  },
  energy: {
    calm: "I'm a little tired, truth be told.",
    anxious: "I'm worn out... I don't know how much longer I can keep going.",
  },
  social: {
    calm: "I could use some company.",
    anxious: "It's been so quiet. I was starting to worry no one would come.",
  },
  fun: {
    calm: "I could do with some distraction.",
    anxious: "I'm restless. I need something to take my mind off things.",
  },
};

export const FAREWELLS: Readonly<
  Record<WarmthStyle, Readonly<Record<AttitudeBand, Variants>>>
> = {
  warm: {
    fond: ["Take care, and come back soon.", "Go well, my friend."],
    neutral: ["Take care.", "Goodbye for now."],
    wary: ["Goodbye. Think about what I said."],
    cold: ["Goodbye."],
  },
  neutral: {
    fond: ["Until next time.", "Safe travels."],
    neutral: ["Goodbye.", "Farewell."],
    wary: ["Farewell."],
    cold: ["Goodbye."],
  },
  blunt: {
    fond: ["Off you go, then. Come back.", "Fine. See you around."],
    neutral: ["Right. Goodbye.", "Done? Good."],
    wary: ["Go on, then."],
    cold: ["Leave."],
  },
};

/** The NPC does not know the subject asked about. */
export const NO_KNOWLEDGE_LINES: Readonly<Record<WarmthStyle, Variants>> = {
  warm: ["I'm sorry, I couldn't tell you anything about that."],
  neutral: ["I don't know anything about that."],
  blunt: ["How should I know? That's not something I know about."],
};

/** The NPC knows it but will not discuss it now (conditions not met). */
export const DECLINE_LINES: Readonly<Record<WarmthStyle, Variants>> = {
  warm: ["I'd rather not speak of that just now, if you don't mind."],
  neutral: ["Not now."],
  blunt: ["That's none of your business."],
};

/** The reply the system adds to every result so the speaker can always leave. */
export const GOODBYE_RESPONSE_ID = "goodbye";
export const GOODBYE_RESPONSE_TEXT = "Goodbye.";

// ---------------------------------------------------------------------------
// Built-in topics (available for every NPC, built only from what it knows)
// ---------------------------------------------------------------------------

export const TOPIC_HOW_ARE_YOU = "how-are-you";
export const TOPIC_WHAT_DOING = "what-doing";
export const TOPIC_SHARED_MEMORIES = "shared-memories";
/** "about:<npcId>" topics are generated for people the NPC knows. */
export const ABOUT_TOPIC_PREFIX = "about:";

export const BUILTIN_LABELS = Object.freeze({
  howAreYou: "Ask how they are",
  whatDoing: "Ask what they are doing",
  sharedMemories: "Talk about what you have been through together",
  about: "Ask about {target}",
});

export const HOW_ARE_YOU_LINES: Readonly<
  Record<WarmthStyle, Readonly<Record<MoodStyle, Variants>>>
> = {
  warm: {
    calm: ["I'm well, thank you for asking."],
    anxious: ["I'm managing, though I do worry about so many things."],
  },
  neutral: {
    calm: ["Well enough."],
    anxious: ["Not too bad. A bit on edge, perhaps."],
  },
  blunt: {
    calm: ["Fine. Why?"],
    anxious: ["Fine. Don't ask again; it just makes me nervous."],
  },
};

/** For "about:<id>": remembered things and the NPC's feeling about the person. */
export const ABOUT_ATTITUDE_LINES: Readonly<Record<AttitudeBand, string>> = {
  fond: "I think very well of {target}.",
  neutral: "I have no strong feelings about {target}.",
  wary: "I'm a little wary of {target}.",
  cold: "I don't care for {target} at all.",
};

export const ABOUT_ONLY_HEARD_NOTE = "That's only what I've been told, mind.";

/** Verbosity limits: how many optional asides a greeting may carry. */
export const MAX_GREETING_ASIDES: Readonly<Record<VerbosityStyle, number>> = {
  chatty: 3,
  balanced: 2,
  reserved: 1,
};
