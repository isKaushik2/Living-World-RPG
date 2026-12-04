/**
 * Types for the QuestSystem. TYPES ONLY: no logic.
 *
 *   AUTHORED data - quest definitions (objectives, prerequisites, decisions,
 *                   outcomes, knowledge). Plain data, safe for JSON. Lives in
 *                   data/quests/, completely apart from NPC profiles.
 *   RESULT data   - what QuestSystem returns: snapshots, events and effects.
 *                   Plain and frozen. Nothing in them is live game state.
 *
 * Quests reuse existing vocabulary: relationship stats and actions, memory
 * categories, and the dialogue system's story-flag values and fact ids.
 */

import type { DialogueFlagValue } from "./dialogueTypes";
import type { MemoryCategory } from "./memoryLimits";
import type { RelationshipAction, RelationshipStat } from "./relationshipRates";
import type { GameHour, NpcId } from "./npcTypes";

export type QuestId = string;
export type ObjectiveId = string;

/**
 * Where a quest stands.
 *   locked    - prerequisites not met yet (the starting state of every quest)
 *   available - can be started
 *   active    - started, not finished
 *   completed / failed - finished. Final: a finished quest never changes again.
 */
export type QuestState =
  | "locked"
  | "available"
  | "active"
  | "completed"
  | "failed";

// ---------------------------------------------------------------------------
// Conditions (authored)
// ---------------------------------------------------------------------------

/**
 * A pure test on the world, used for prerequisites, failure triggers,
 * objectives, decision choices and outcomes. `questId` left out means
 * "this quest". Use `custom` (registered with QuestSystem.registerCondition)
 * for rules the data cannot express.
 */
export type QuestCondition =
  /** How `npcId` sees the player. `min`/`max` are inclusive. */
  | {
      type: "relationship";
      npcId: NpcId;
      stat: RelationshipStat;
      min?: number;
      max?: number;
    }
  /** A story flag has this value (default: `true`). */
  | { type: "flag"; key: string; equals?: DialogueFlagValue }
  /** A quest is in one of these states. */
  | { type: "quest"; questId: QuestId; is: readonly QuestState[] }
  /** An objective is complete (or, with `complete: false`, not yet). */
  | {
      type: "objective";
      questId?: QuestId;
      objectiveId: ObjectiveId;
      complete?: boolean;
    }
  /** The player made this choice on a decision. */
  | {
      type: "decision";
      questId?: QuestId;
      decisionId: string;
      choiceId: string;
    }
  /** `npcId` has at least `count` (default 1) memories matching ALL given fields. */
  | {
      type: "memory";
      npcId: NpcId;
      category?: MemoryCategory;
      participant?: string;
      minImportance?: number;
      textIncludes?: string;
      count?: number;
    }
  /** `npcId` knows this quest fact. */
  | { type: "knows"; npcId: NpcId; factId: string }
  | { type: "not"; condition: QuestCondition }
  | { type: "all"; conditions: readonly QuestCondition[] }
  | { type: "any"; conditions: readonly QuestCondition[] }
  | {
      type: "custom";
      id: string;
      params?: Readonly<Record<string, DialogueFlagValue>>;
    };

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/**
 * Something that happens because of a quest step.
 *
 * `setFlag` and `revealFact` change the QuestSystem's OWN state, so it
 * applies them itself (and reports them as events; a revealed fact also
 * yields a `grantKnowledge` effect so DialogueSystem can follow). Every
 * other kind is only DESCRIBED in the update's `effects`: the caller applies
 * it to the right system, or ignores it.
 */
export type QuestEffect =
  /** Apply with RelationshipSystem.applyAction(npcId, targetId ?? "player", action, intensity). */
  | {
      type: "relationshipAction";
      npcId: NpcId;
      targetId?: string;
      action: RelationshipAction;
      intensity?: number;
    }
  /** Apply with MemorySystem.remember(npcId, ...). `gameTime` is filled in by QuestSystem. */
  | {
      type: "remember";
      npcId: NpcId;
      description: string;
      category: MemoryCategory;
      importance?: number;
      participants?: readonly string[];
      gameTime?: GameHour;
    }
  /** Apply with DialogueSystem.grantKnowledge(npcId, factId). */
  | { type: "grantKnowledge"; npcId: NpcId; factId: string }
  /** A reward for the player: an item, currency, reputation... The game decides what it means. */
  | { type: "reward"; rewardType: string; id: string; amount?: number }
  /** Anything else a future system wants to read. */
  | {
      type: "custom";
      id: string;
      data?: Readonly<Record<string, DialogueFlagValue>>;
    }
  /** Internal: set a story flag. */
  | { type: "setFlag"; key: string; value: DialogueFlagValue }
  /** Internal: this NPC now knows this quest fact. */
  | { type: "revealFact"; npcId: NpcId; factId: string };

// ---------------------------------------------------------------------------
// Authored quest definition
// ---------------------------------------------------------------------------

export interface QuestObjective {
  /** Unique within the quest. */
  id: ObjectiveId;
  description: string;
  /** How many steps to finish it. Whole number >= 1. Default 1. */
  target?: number;
  /** Optional objectives are not needed to complete the quest (unless an outcome asks). */
  optional?: boolean;
  /** Objectives that must be complete before this one can progress. */
  requires?: readonly ObjectiveId[];
  /** Must pass for this objective to progress. */
  conditions?: readonly QuestCondition[];
  /** Happens when the objective completes. */
  effects?: readonly QuestEffect[];
}

export interface QuestDecisionChoice {
  /** Unique within the decision. */
  id: string;
  text: string;
  conditions?: readonly QuestCondition[];
  effects?: readonly QuestEffect[];
}

/** A choice the player makes during the quest. It can be made once. */
export interface QuestDecision {
  /** Unique within the quest. */
  id: string;
  description: string;
  /** Must pass before the player can decide. */
  conditions?: readonly QuestCondition[];
  choices: readonly QuestDecisionChoice[];
}

/** One way the quest can end. */
export interface QuestOutcome {
  /** Unique within the quest. */
  id: string;
  description: string;
  /** Whether this ending completes or fails the quest. */
  result: "completed" | "failed";
  /** Must pass for the outcome to be chosen. */
  conditions?: readonly QuestCondition[];
  /**
   * Objectives that must be complete. Default: every non-optional objective
   * for "completed" outcomes, none for "failed" ones.
   */
  requiredObjectives?: readonly ObjectiveId[];
  /** Higher wins when several outcomes fit. Default 0, then definition order. */
  priority?: number;
  /** Consequences and rewards. */
  effects?: readonly QuestEffect[];
}

/** A fact that belongs to the quest and who knows it at the start. */
export interface QuestFact {
  /** Unique across ALL quests. Use the same id as a dialogue fact. */
  id: string;
  description: string;
  /** NPCs who know it from the beginning. Everyone else does not. */
  knownBy: readonly NpcId[];
}

export interface QuestDefinition {
  id: QuestId;
  title: string;
  description: string;
  /** The NPC who offers it (informational; not stored in any NPC profile). */
  giverNpcId?: NpcId;
  /** All must pass for the quest to unlock. Once unlocked, it stays unlocked. */
  prerequisites?: readonly QuestCondition[];
  /** While active, if all pass the quest fails by itself (see QuestSystem.refresh). */
  failConditions?: readonly QuestCondition[];
  objectives: readonly QuestObjective[];
  decisions?: readonly QuestDecision[];
  /** At least one "completed" outcome is required. */
  outcomes: readonly QuestOutcome[];
  knowledge?: readonly QuestFact[];
  /** Happens when the quest starts. */
  startEffects?: readonly QuestEffect[];
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface QuestContext {
  /** Total game hours (GameClock.getTotalGameHours()). */
  nowGameHours: GameHour;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export interface QuestObjectiveSnapshot {
  readonly id: ObjectiveId;
  readonly description: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
  readonly optional: boolean;
}

export interface QuestSnapshot {
  readonly id: QuestId;
  readonly title: string;
  readonly state: QuestState;
  readonly startedAtGameHours: GameHour | null;
  readonly endedAtGameHours: GameHour | null;
  /** The outcome that ended the quest, once finished. */
  readonly outcomeId: string | null;
  readonly objectives: readonly QuestObjectiveSnapshot[];
  /** decision id -> choice id */
  readonly decisions: Readonly<Record<string, string>>;
  /** Active, and the objectives of at least one "completed" outcome are done (its conditions are not checked). */
  readonly readyToComplete: boolean;
}

/** Something that happened. For logs, UI and other systems to react to. */
export type QuestEvent =
  | { type: "questUnlocked"; questId: QuestId; gameTime: GameHour }
  | { type: "questStarted"; questId: QuestId; gameTime: GameHour }
  | {
      type: "objectiveProgressed";
      questId: QuestId;
      objectiveId: ObjectiveId;
      progress: number;
      target: number;
      gameTime: GameHour;
    }
  | {
      type: "objectiveCompleted";
      questId: QuestId;
      objectiveId: ObjectiveId;
      gameTime: GameHour;
    }
  | {
      type: "decisionMade";
      questId: QuestId;
      decisionId: string;
      choiceId: string;
      gameTime: GameHour;
    }
  | {
      type: "flagSet";
      questId: QuestId | null;
      key: string;
      value: DialogueFlagValue;
      gameTime: GameHour;
    }
  | {
      type: "knowledgeRevealed";
      questId: QuestId;
      npcId: NpcId;
      factId: string;
      gameTime: GameHour;
    }
  | {
      type: "questCompleted";
      questId: QuestId;
      outcomeId: string;
      gameTime: GameHour;
    }
  | {
      type: "questFailed";
      questId: QuestId;
      outcomeId: string | null;
      gameTime: GameHour;
    };

/**
 * What one call did. `events` lists everything that happened (including
 * quests it unlocked as a side effect); `effects` lists what other systems
 * may apply. Neither has been applied to any other system.
 */
export interface QuestUpdate {
  /** The quest the call was about (null for refresh()). */
  readonly questId: QuestId | null;
  readonly events: readonly QuestEvent[];
  readonly effects: readonly QuestEffect[];
}
