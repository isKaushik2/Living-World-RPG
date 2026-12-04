import type { NeedType, NpcActivity } from "./npcTypes";

/**
 * Tuning data for the NeedsSystem. This file is DATA ONLY: numbers and
 * types, no logic. Change a number here and the whole game follows.
 *
 * Convention (same as npcTypes.ts): 100 = fully satisfied, 0 = desperate.
 */

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

/** The lowest and highest value a need can have. */
export const MIN_NEED_VALUE = 0;
export const MAX_NEED_VALUE = 100;

/** Every need, in a fixed order. Used for looping and for breaking ties. */
export const NEED_TYPES: readonly NeedType[] = Object.freeze([
  "hunger",
  "energy",
  "social",
  "fun",
] as NeedType[]);

/**
 * How often needs are recalculated, in GAME hours.
 * 1 / 60 = one game minute (about one real second at the default clock
 * speed of 60 real seconds per game hour).
 */
export const DEFAULT_UPDATE_INTERVAL_GAME_HOURS = 1 / 60;

// ---------------------------------------------------------------------------
// Rates
// ---------------------------------------------------------------------------

/** A number for each need. Here: points gained (+) or lost (-) per GAME hour. */
export type NeedRates = Record<NeedType, number>;

function freezeRates(rates: NeedRates): Readonly<NeedRates> {
  return Object.freeze(rates);
}

/**
 * How each activity changes each need, in points per GAME hour.
 * Positive = the need is being restored, negative = it is draining.
 *
 * Each row is the COMPLETE net rate while doing that activity (there is no
 * separate "base drain" added on top), so one row tells the whole story.
 * `errand` is also used while an NPC is walking or is away from the place
 * it should be at.
 *
 * The record is typed over NpcActivity, so adding a new activity to
 * npcTypes.ts makes TypeScript demand a row for it here.
 */
export const ACTIVITY_NEED_RATES: Readonly<
  Record<NpcActivity, Readonly<NeedRates>>
> = Object.freeze({
  sleep: freezeRates({ hunger: -2, energy: 8, social: -1, fun: -0.5 }),
  eat: freezeRates({ hunger: 25, energy: -2, social: -1, fun: 1 }),
  work: freezeRates({ hunger: -5, energy: -7, social: -2, fun: -4 }),
  socialize: freezeRates({ hunger: -4, energy: -4, social: 12, fun: 3 }),
  relax: freezeRates({ hunger: -4, energy: -1, social: -2, fun: 8 }),
  wander: freezeRates({ hunger: -5, energy: -4, social: -2, fun: 4 }),
  errand: freezeRates({ hunger: -5, energy: -5, social: -2, fun: -2 }),
});

// ---------------------------------------------------------------------------
// Urgency bands
// ---------------------------------------------------------------------------

/** How badly an NPC needs something, from fine to desperate. */
export type NeedUrgency = "satisfied" | "low" | "urgent" | "critical";

/** All bands, from least to most urgent. */
export const URGENCY_ORDER: readonly NeedUrgency[] = Object.freeze([
  "satisfied",
  "low",
  "urgent",
  "critical",
] as NeedUrgency[]);

/**
 * A need at or below a threshold is in that band (the lowest matching band
 * wins). Above `low` the need is "satisfied".
 *
 *   critical  value <= 10
 *   urgent    value <= 30
 *   low       value <= 50
 *   satisfied value  > 50
 */
export const URGENCY_THRESHOLDS = Object.freeze({
  critical: 10,
  urgent: 30,
  low: 50,
});
