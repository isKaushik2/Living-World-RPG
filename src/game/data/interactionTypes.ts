/**
 * Types for the InteractionSystem. TYPES ONLY: no logic.
 *
 *   AUTHORED / registered data - interactable objects and interaction
 *                                conditions. Plain data.
 *   INPUT                      - where things are right now (from the game scene).
 *   RESULT data                - plain, frozen answers. Nothing in them is live
 *                                game state.
 *
 * Nothing here knows about Phaser or any UI: positions are plain numbers.
 */

import type { DialogueFlagValue, DialogueResult } from "./dialogueTypes";
import type { MemoryCategory } from "./memoryLimits";
import type {
  NeedType,
  NpcActivity,
  NpcId,
  NpcLocation,
  PlaceId,
} from "./npcTypes";
import type { QuestId, QuestState } from "./questTypes";
import type { RelationshipStat } from "./relationshipRates";

/** Unique id of an interactable object, e.g. "village-well". Never equal to an NPC id. */
export type ObjectId = string;

export interface Point {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

/**
 * A pure test that decides whether a target can be interacted with right
 * now. NPC-only kinds (activity, location, need, relationship, memory) are
 * about the NPC being interacted with, and are never met by an object.
 */
export type InteractionCondition =
  /** The NPC's current activity is one of these. */
  | { type: "activity"; is: readonly NpcActivity[] }
  /** The NPC stands at one of these places. */
  | { type: "location"; placeIds: readonly (PlaceId | null)[] }
  /** One of the NPC's needs (0-100, 100 = satisfied) is within the range. */
  | { type: "need"; need: NeedType; min?: number; max?: number }
  /** How the NPC sees the player. `min`/`max` are inclusive. */
  | { type: "relationship"; stat: RelationshipStat; min?: number; max?: number }
  /** The NPC has at least `count` (default 1) memories matching ALL given fields. */
  | {
      type: "memory";
      category?: MemoryCategory;
      participant?: string;
      minImportance?: number;
      textIncludes?: string;
      count?: number;
    }
  /** A quest is in one of these states. */
  | { type: "quest"; questId: QuestId; is: readonly QuestState[] }
  /** A quest objective is complete (or, with `complete: false`, not yet). */
  | {
      type: "objective";
      questId: QuestId;
      objectiveId: string;
      complete?: boolean;
    }
  /** A story flag has this value (default: `true`). */
  | { type: "flag"; key: string; equals?: DialogueFlagValue }
  /** Hour of the in-game day (0-24). `from` inclusive, `to` exclusive; may wrap midnight. */
  | { type: "time"; from: number; to: number }
  | { type: "not"; condition: InteractionCondition }
  | { type: "all"; conditions: readonly InteractionCondition[] }
  | { type: "any"; conditions: readonly InteractionCondition[] }
  /** Calls a rule registered with InteractionSystem.registerCondition(). */
  | {
      type: "custom";
      id: string;
      params?: Readonly<Record<string, DialogueFlagValue>>;
    };

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export interface NpcInteractionOptions {
  /** Pixels. Default DEFAULT_NPC_INTERACTION_RANGE. */
  range?: number;
  /** All must pass, or the NPC cannot be talked to right now. */
  conditions?: readonly InteractionCondition[];
}

/** Something in the world the player can use that is not an NPC. */
export interface InteractableObject {
  id: ObjectId;
  /** Shown to the player, e.g. "Old Well". */
  label: string;
  position: Point;
  /** Pixels. Default DEFAULT_OBJECT_INTERACTION_RANGE. */
  range?: number;
  conditions?: readonly InteractionCondition[];
  /** What using it means. The game decides how to carry it out. */
  action: { id: string; data?: Readonly<Record<string, DialogueFlagValue>> };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** What the scene knows about one NPC right now (Villager position, activity). */
export interface NearbyNpc {
  npcId: NpcId;
  location: NpcLocation;
  activity: NpcActivity;
}

export interface InteractionInput {
  /** Total game hours (GameClock.getTotalGameHours()). */
  nowGameHours: number;
  /** Where the player stands. */
  player: Point;
  /** Display name of the player, used by dialogue. */
  playerName?: string;
  /** Every NPC that is in the world now. NPCs not listed cannot be interacted with. */
  npcs: readonly NearbyNpc[];
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type InteractionTargetKind = "npc" | "object";

/** Why a target cannot be used (or why a call did nothing). */
export type InteractionBlockReason =
  | "unknown-target"
  | "not-present"
  | "out-of-range"
  | "asleep"
  | "conditions"
  | "already-interacting"
  | "no-target"
  | "no-session";

/** A target in range of the player. */
export interface InteractionTarget {
  readonly kind: InteractionTargetKind;
  readonly id: string;
  /** NPC name or object label. */
  readonly label: string;
  /** Pixels from the player. Null when it was not measured (a cancelled conversation). */
  readonly distance: number | null;
  readonly range: number;
  readonly available: boolean;
  /** Null when available. */
  readonly reason: InteractionBlockReason | null;
}

/** The answer to "can I interact with this?". */
export interface InteractionAvailability {
  readonly available: boolean;
  /** Null when available. */
  readonly reason: InteractionBlockReason | null;
  /** Null when the target is unknown or not in the world. */
  readonly target: InteractionTarget | null;
}

export type InteractionStatus = "ok" | "unavailable" | "cancelled";

export interface InteractionResult {
  readonly status: InteractionStatus;
  readonly reason: InteractionBlockReason | "cancelled-by-player" | null;
  /** The target involved, if there was one. */
  readonly target: InteractionTarget | null;
  /** From DialogueSystem, for NPC interactions that got a reply. */
  readonly dialogue: DialogueResult | null;
  /** What to do, for object interactions. */
  readonly objectAction: {
    readonly id: string;
    readonly data?: Readonly<Record<string, DialogueFlagValue>>;
  } | null;
  /** True when a conversation is still open after this call. */
  readonly conversationOpen: boolean;
}

/** The conversation currently open, if any. */
export interface ActiveInteraction {
  readonly npcId: NpcId;
  readonly startedAtGameHours: number;
}
