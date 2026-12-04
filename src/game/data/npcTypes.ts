/**
 * NPC data types for Living World RPG.
 *
 * The data is split in two on purpose:
 *
 *   NpcProfile  = STATIC identity. Who the NPC is. Written by the game
 *                 designer and (almost) never changes while playing.
 *   NpcState    = DYNAMIC runtime state. What is true about the NPC right
 *                 now. Changes constantly and is what a save game stores.
 *
 * The state points to its profile with `npcId`, like a database foreign key.
 *
 * Everything here is plain data (strings, numbers, booleans, arrays,
 * objects). There are no Phaser objects, classes, functions, Maps or Dates,
 * so every type can be saved with JSON.stringify() or stored in a database.
 * This file contains types only; it has no logic and imports nothing.
 */

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

/** Unique id of an NPC, e.g. "elder-rowan". Never reused or changed. */
export type NpcId = string;

/** Id of a named place in the world, e.g. "player-home" or "pond". */
export type PlaceId = string;

/** A number from 0 to 100. */
export type Percent = number;

/** A number from -100 (hostile) to +100 (devoted). 0 is neutral. */
export type Affinity = number;

/** An hour of the in-game day, from 0 to 24 (13.5 means 1:30 PM). */
export type GameHour = number;

/**
 * Where something is in the world.
 * `x` and `y` are world pixel coordinates (the world is 1600 x 1200).
 * `placeId` is the named place the NPC is at or belongs to, or null when
 * standing in the open (for example, mid-path).
 */
export interface NpcLocation {
  x: number;
  y: number;
  placeId: PlaceId | null;
}

// ---------------------------------------------------------------------------
// Personality
// ---------------------------------------------------------------------------

/**
 * Five numeric personality scores (the "Big Five" model from psychology).
 * 0 = very low, 50 = average, 100 = very high.
 * Numbers are easy for game code to compare and easy to describe to an LLM.
 */
export interface PersonalityTraits {
  /** Curious and open to new things (high) vs. traditional and cautious (low). */
  openness: Percent;
  /** Organised and reliable (high) vs. spontaneous and careless (low). */
  conscientiousness: Percent;
  /** Outgoing and talkative (high) vs. quiet and reserved (low). */
  extraversion: Percent;
  /** Kind and cooperative (high) vs. blunt and competitive (low). */
  agreeableness: Percent;
  /** Anxious and moody (high) vs. calm and steady (low). */
  neuroticism: Percent;
}

/**
 * The NPC's personality: numbers for game logic plus words that can later be
 * put straight into an LLM prompt.
 */
export interface NpcPersonality {
  traits: PersonalityTraits;
  /** Short descriptive words, e.g. ["wise", "patient", "stubborn"]. */
  descriptors: string[];
}

/**
 * Things the NPC enjoys and avoids. Free text (e.g. "fishing", "loud
 * noises") so new ones can be added without changing the code.
 */
export interface NpcPreferences {
  likes: string[];
  dislikes: string[];
}

// ---------------------------------------------------------------------------
// Daily schedule
// ---------------------------------------------------------------------------

/** What an NPC can be doing. Add new values here as the game grows. */
export type NpcActivity =
  | "sleep"
  | "eat"
  | "work"
  | "socialize"
  | "relax"
  | "wander"
  | "errand";

/**
 * One block of the NPC's day: "from 8:00 to 12:00, work at the farm".
 *
 * Hours are 0-24. `startHour` is inclusive and `endHour` is exclusive.
 * A block cannot cross midnight, so sleeping from 22:00 to 06:00 is stored
 * as two entries: 22-24 and 0-6.
 */
export interface ScheduleEntry {
  startHour: GameHour;
  endHour: GameHour;
  activity: NpcActivity;
  /** Where the NPC should be during this block. */
  placeId: PlaceId;
}

/** A full day, as a list of blocks. Normally the blocks cover hours 0-24. */
export type DailySchedule = ScheduleEntry[];

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

/** Where a goal stands. */
export type GoalStatus = "active" | "completed" | "abandoned";

/**
 * Something the NPC wants to achieve, such as "Keep the village peaceful".
 * Used both for starting goals (in the profile) and for goals at runtime.
 */
export interface NpcGoal {
  /** Unique within the NPC, e.g. "repair-roof". */
  id: string;
  /** Plain-language description of the goal. */
  description: string;
  /** How much the NPC cares, 0-100. Higher wins when goals compete. */
  priority: Percent;
  status: GoalStatus;
  /** How close it is to done, 0-100. */
  progress: Percent;
  /** What the NPC does to work toward this goal, if anything. */
  pursuit?: { activity: NpcActivity; placeId: PlaceId };
}

// ---------------------------------------------------------------------------
// Needs
// ---------------------------------------------------------------------------

/** The needs an NPC has. Add a new one here and TypeScript will flag every
 *  place that must handle it. */
export type NeedType = "hunger" | "energy" | "social" | "fun";

/**
 * The current level of each need, 0-100.
 * Convention: 100 = fully satisfied, 0 = desperate.
 * So hunger 100 means "completely full", and hunger 10 means "starving".
 */
export type NpcNeeds = Record<NeedType, Percent>;

// ---------------------------------------------------------------------------
// Relationships
// ---------------------------------------------------------------------------

/** The kind of bond between two NPCs. */
export type RelationshipKind =
  | "family"
  | "friend"
  | "colleague"
  | "acquaintance"
  | "rival"
  | "stranger";

/**
 * How one NPC feels about another. It is one-directional: Rowan's feelings
 * about Mira are separate from Mira's feelings about Rowan.
 * Keep at most one entry per `targetId` in an NPC's list.
 */
export interface NpcRelationship {
  /** The NPC this relationship is about. */
  targetId: NpcId;
  kind: RelationshipKind;
  /** How much the NPC likes the target, -100 to +100. */
  affinity: Affinity;
  /** How much the NPC trusts the target, 0 to 100. */
  trust: Percent;
  /** A short note, e.g. "Taught her to read". Handy for LLM prompts later. */
  notes: string;
}

// ---------------------------------------------------------------------------
// STATIC identity
// ---------------------------------------------------------------------------

/**
 * Who the NPC is. Written once by the designer.
 * One profile = one row in a future `npc_profiles` table.
 *
 * `startingGoals` and `startingRelationships` are only the beginning of the
 * game. As the game runs, the live versions are kept in NpcState and change
 * there. The profile is not modified.
 */
export interface NpcProfile {
  /** Unique id. */
  readonly id: NpcId;
  name: string;
  age: number;
  /** Free text, e.g. "Village Elder". */
  occupation: string;
  /** Short life story: where they come from and what shaped them. */
  backstory: string;
  personality: NpcPersonality;
  preferences: NpcPreferences;
  /** Where the NPC lives. They sleep here and return here. */
  homeLocation: NpcLocation;
  schedule: DailySchedule;
  startingGoals: NpcGoal[];
  startingRelationships: NpcRelationship[];
}

// ---------------------------------------------------------------------------
// DYNAMIC runtime state
// ---------------------------------------------------------------------------

/**
 * What is true about the NPC right now. Changes while the game runs.
 * One state = one row in a future `npc_states` table (or one save-file entry).
 */
export interface NpcState {
  /** Which profile this state belongs to. */
  readonly npcId: NpcId;
  /** Where the NPC is right now. Starts at the profile's homeLocation. */
  currentLocation: NpcLocation;
  /** What the NPC is doing right now. */
  currentActivity: NpcActivity;
  needs: NpcNeeds;
  /** Live goals. Starts as a copy of the profile's startingGoals. */
  goals: NpcGoal[];
  /** Live relationships. Starts as a copy of startingRelationships. */
  relationships: NpcRelationship[];
}

// ---------------------------------------------------------------------------
// Both together
// ---------------------------------------------------------------------------

/**
 * Convenience bundle for code that needs both halves, such as a villager
 * at runtime. Store them separately; combine them in memory.
 */
export interface NpcData {
  profile: NpcProfile;
  state: NpcState;
}
