/**
 * Types for the DialogueSystem. TYPES ONLY: no logic.
 *
 * Two groups:
 *
 *   AUTHORED data  - what a designer writes (topics, conditions, knowledge,
 *                    greeting overrides). Plain data, safe for JSON.
 *   RESULT data    - what DialogueSystem returns. Plain, frozen, and never
 *                    holds a reference to game state.
 *
 * Dialogue never changes the game. Anything it wants to happen (a better
 * relationship, a new memory, a story flag) comes back as a `DialogueEffect`
 * that the caller may apply, or ignore.
 */

import type { MemoryCategory, MemorySource } from "./memoryLimits";
import type { RelationshipAction, RelationshipStat } from "./relationshipRates";
import type {
  GameHour,
  NeedType,
  NpcActivity,
  NpcId,
  PlaceId,
} from "./npcTypes";
import type { PersonalityTraits } from "./npcTypes";

// ---------------------------------------------------------------------------
// Conditions (authored)
// ---------------------------------------------------------------------------

/** A value a story flag can hold. Flags are supplied by the caller. */
export type DialogueFlagValue = string | number | boolean;

/**
 * A test on the current situation. Used to show or hide topics, lines,
 * responses and greeting overrides. All are pure checks.
 *
 * Use `custom` to hook in a rule the data cannot express (for example a
 * future quest stage); register it with DialogueSystem.registerCondition().
 */
export type DialogueCondition =
  /** How the NPC sees the speaker. `min`/`max` are inclusive. */
  | {
      type: "relationship";
      stat: RelationshipStat;
      min?: number;
      max?: number;
    }
  /** The NPC's current activity is one of these. */
  | { type: "activity"; is: readonly NpcActivity[] }
  /** The NPC stands at one of these places. */
  | { type: "location"; placeIds: readonly (PlaceId | null)[] }
  /** A need value (0-100, 100 = satisfied) is within the range. */
  | { type: "need"; need: NeedType; min?: number; max?: number }
  /** Hour of the in-game day (0-24). `from` inclusive, `to` exclusive; may wrap midnight. */
  | { type: "time"; from: GameHour; to: GameHour }
  /** A personality trait (0-100) is within the range. */
  | {
      type: "trait";
      trait: keyof PersonalityTraits;
      min?: number;
      max?: number;
    }
  /** The NPC knows this fact (authored or granted knowledge). */
  | { type: "knows"; factId: string }
  /** The NPC has at least `count` (default 1) memories matching ALL given fields. */
  | {
      type: "memory";
      category?: MemoryCategory;
      source?: MemorySource;
      minImportance?: number;
      /** "speaker" means whoever is talking to the NPC now. */
      participant?: string | "speaker";
      /** Case-insensitive text the description must contain. */
      textIncludes?: string;
      count?: number;
    }
  /** A story flag has this value (default: `true`). */
  | { type: "flag"; key: string; equals?: DialogueFlagValue }
  /** The speaker is this id (e.g. only the player). */
  | { type: "speaker"; is: string }
  | { type: "not"; condition: DialogueCondition }
  | { type: "all"; conditions: readonly DialogueCondition[] }
  | { type: "any"; conditions: readonly DialogueCondition[] }
  /** Calls a rule registered with DialogueSystem.registerCondition(). */
  | {
      type: "custom";
      id: string;
      params?: Readonly<Record<string, DialogueFlagValue>>;
    };

// ---------------------------------------------------------------------------
// Effects (returned, never applied here)
// ---------------------------------------------------------------------------

/**
 * Something the caller MAY do because of what was said.
 * Dialogue only describes it.
 */
export type DialogueEffect =
  /** Apply to RelationshipSystem.applyAction(npcId, speakerId, action, intensity). */
  | {
      type: "relationshipAction";
      action: RelationshipAction;
      intensity?: number;
    }
  /** Add to MemorySystem.remember(npcId, ...). */
  | {
      type: "remember";
      description: string;
      category: MemoryCategory;
      importance?: number;
      participants?: readonly string[];
      /** Set by DialogueSystem to the time of the conversation. */
      gameTime?: GameHour;
    }
  /** Set a story flag. */
  | { type: "setFlag"; key: string; value: DialogueFlagValue }
  /** Teach the NPC a fact (see DialogueSystem.grantKnowledge). */
  | { type: "grantKnowledge"; factId: string }
  /** Anything else (a future quest system reads `id` and `data`). */
  | {
      type: "custom";
      id: string;
      data?: Readonly<Record<string, DialogueFlagValue>>;
    };

// ---------------------------------------------------------------------------
// Authored content
// ---------------------------------------------------------------------------

/**
 * One line of speech. May use placeholders:
 *   {name}     the NPC's name        {speaker}  who is talking to them
 *   {place}    where the NPC is      {activity} what the NPC is doing (a phrase)
 *   {memory}   the most relevant memory for the speaker (see `memory` on topics)
 */
export interface AuthoredLine {
  /** Unique within its topic / override. */
  id: string;
  text: string;
  /** If set, the line is only spoken when all of these pass. */
  conditions?: readonly DialogueCondition[];
}

/** A choice the speaker can pick after a line. */
export interface AuthoredResponse {
  /** Unique within its topic. */
  id: string;
  /** What the speaker says (shown as the option). */
  text: string;
  conditions?: readonly DialogueCondition[];
  /** Topic id to continue with. `null` (or missing) ends the conversation. */
  next?: string | null;
  effects?: readonly DialogueEffect[];
}

/** Something the NPC can talk about. */
export interface DialogueTopic {
  /** Unique for the NPC. */
  id: string;
  /** Shown in the topic list, e.g. "Ask about the village". */
  label: string;
  /** Hidden (and refused) unless all pass. */
  conditions?: readonly DialogueCondition[];
  /** Fact ids the NPC MUST know, else the topic is hidden and refused. */
  requiresKnowledge?: readonly string[];
  /** Higher first in the topic list. Default 0. */
  priority?: number;
  /** Spoken in order; lines whose conditions fail are skipped. */
  lines: readonly AuthoredLine[];
  responses?: readonly AuthoredResponse[];
  /** Effects the caller may apply when this topic is spoken. */
  effects?: readonly DialogueEffect[];
  /**
   * Picks the memory used for `{memory}` in the lines: the best match
   * among the NPC's OWN memories. Leave out to use none.
   */
  memory?: {
    category?: MemoryCategory;
    participant?: string | "speaker";
    textIncludes?: string;
  };
}

/** A fact an NPC can know. Free text so designers can add more any time. */
export interface KnowledgeFact {
  id: string;
  /** Plain-language statement. Not spoken by itself; useful for an LLM later. */
  description: string;
}

/**
 * Story-specific replacement for the generated greeting. When one passes,
 * its lines are spoken instead of the generated ones (highest priority wins).
 */
export interface GreetingOverride {
  id: string;
  conditions: readonly DialogueCondition[];
  priority?: number;
  lines: readonly AuthoredLine[];
}

/** Everything authored for one NPC. */
export interface NpcDialogueData {
  npcId: NpcId;
  knowledge?: readonly KnowledgeFact[];
  topics?: readonly DialogueTopic[];
  greetingOverrides?: readonly GreetingOverride[];
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * What the caller knows about the moment. The relationship, memories and
 * needs are NOT here: DialogueSystem reads those from its own sources, and
 * only for the NPC being talked to.
 */
export interface DialogueContext {
  /** Who is talking to the NPC. Default "player". */
  speakerId?: string;
  /** Display name of the speaker, if it has one. */
  speakerName?: string;
  /** Total game hours (GameClock.getTotalGameHours()). */
  nowGameHours: number;
  /** What the NPC is doing now (Villager / NeedsSystem.getCurrentActivity()). */
  activity: NpcActivity;
  /** Where the NPC is now (Villager.getPlaceId()). */
  placeId: PlaceId | null;
  /** Story state from the caller (e.g. a future QuestSystem). */
  storyFlags?: Readonly<Record<string, DialogueFlagValue>>;
  /** Changes which variant wins. Same seed + same state = same dialogue. */
  variationSeed?: number;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type FamiliarityBand =
  | "stranger"
  | "acquaintance"
  | "familiar"
  | "close";
export type AttitudeBand = "cold" | "wary" | "neutral" | "fond";
export type WarmthStyle = "warm" | "neutral" | "blunt";
export type VerbosityStyle = "chatty" | "balanced" | "reserved";
export type MoodStyle = "calm" | "anxious";

/** How the NPC talks, worked out from its personality. */
export interface DialogueStyle {
  readonly warmth: WarmthStyle;
  readonly verbosity: VerbosityStyle;
  readonly mood: MoodStyle;
}

export interface DialogueLine {
  /** Stable id, e.g. "greeting:opening" or "village-history:intro". */
  readonly id: string;
  readonly text: string;
}

/** A topic the speaker can ask about right now. */
export interface DialogueTopicOption {
  readonly id: string;
  readonly label: string;
}

/** A choice the speaker can pick right now. */
export interface DialogueResponseOption {
  readonly id: string;
  readonly text: string;
  /** Topic it leads to, or null when it ends the conversation. */
  readonly next: string | null;
}

export type DialogueStatus = "ok" | "declined";

/** Why the NPC did not say what was asked. */
export type DialogueDeclineReason =
  | "asleep"
  | "unknown-topic"
  | "no-knowledge"
  | "conditions";

/** What shaped the result. Handy for tests, debugging and a future LLM prompt. */
export interface DialogueMeta {
  readonly style: DialogueStyle;
  readonly familiarity: FamiliarityBand;
  readonly attitude: AttitudeBand;
  readonly activity: NpcActivity;
  readonly placeId: PlaceId | null;
  /** Ids of the NPC's own memories that were used. */
  readonly memoryIds: readonly string[];
  /** Ids of knowledge facts that were needed. */
  readonly factIds: readonly string[];
}

/** The structured answer. Plain data; nothing in it is live game state. */
export interface DialogueResult {
  readonly npcId: NpcId;
  readonly npcName: string;
  readonly speakerId: string;
  /** The topic spoken, or null for a greeting / farewell / refusal. */
  readonly topicId: string | null;
  readonly status: DialogueStatus;
  readonly reason: DialogueDeclineReason | null;
  readonly lines: readonly DialogueLine[];
  /** Topics the speaker can pick next. */
  readonly topics: readonly DialogueTopicOption[];
  /** Replies the speaker can pick now. Always ends with a way to leave unless the NPC is asleep. */
  readonly responses: readonly DialogueResponseOption[];
  /** Things the caller may do. Never applied by DialogueSystem. */
  readonly effects: readonly DialogueEffect[];
  /** True when the conversation is over. */
  readonly ended: boolean;
  readonly meta: DialogueMeta;
}
