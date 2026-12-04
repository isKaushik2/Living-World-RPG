/**
 * Tuning data for the MemorySystem. DATA ONLY: numbers and types, no logic.
 */

/**
 * What a memory is about:
 *  player   - something to do with the player
 *  personal - the NPC's own life
 *  social   - other villagers
 *  story    - village history and larger events
 */
export type MemoryCategory = "player" | "personal" | "social" | "story";

/** Every category, in a fixed order. */
export const MEMORY_CATEGORIES: readonly MemoryCategory[] = Object.freeze([
  "player",
  "personal",
  "social",
  "story",
] as MemoryCategory[]);

/** How the NPC came to know it: it was there, or someone told it. */
export type MemorySource = "experienced" | "learned";

/** Importance runs from 0 (trivial) to 100 (unforgettable). */
export const MIN_MEMORY_IMPORTANCE = 0;
export const MAX_MEMORY_IMPORTANCE = 100;
export const DEFAULT_MEMORY_IMPORTANCE = 50;

/**
 * Most memories one NPC keeps. When over the limit, the least important
 * (then the oldest) memory is forgotten.
 */
export const DEFAULT_MAX_MEMORIES_PER_NPC = 200;
