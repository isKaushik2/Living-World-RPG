/**
 * Tuning data for the RelationshipSystem. DATA ONLY: numbers and types, no logic.
 *
 * Every relationship value runs from 0 to 100.
 */

export const MIN_RELATIONSHIP_VALUE = 0;
export const MAX_RELATIONSHIP_VALUE = 100;

/** The four values tracked independently for every relationship. */
export type RelationshipStat = "affinity" | "trust" | "respect" | "familiarity";

/** Every stat, in a fixed order. */
export const RELATIONSHIP_STATS: readonly RelationshipStat[] = Object.freeze([
  "affinity",
  "trust",
  "respect",
  "familiarity",
] as RelationshipStat[]);

/** A number for each stat. */
export type RelationshipValues = Record<RelationshipStat, number>;

/** A change to some of the stats (missing stats stay as they are). */
export type RelationshipEffects = Partial<RelationshipValues>;

/** Two people who have never met: neutral feelings, no familiarity. */
export const DEFAULT_RELATIONSHIP: Readonly<RelationshipValues> = Object.freeze(
  {
    affinity: 50,
    trust: 50,
    respect: 50,
    familiarity: 0,
  },
);

/** Things one person can do that change how another sees them. */
export type RelationshipAction =
  | "conversation"
  | "gift"
  | "help"
  | "brokenPromise"
  | "betrayal";

/**
 * How each action changes the observer's feelings, in points.
 * Positive = better, negative = worse. Results are clamped to 0-100.
 */
export const RELATIONSHIP_ACTION_EFFECTS: Readonly<
  Record<RelationshipAction, Readonly<RelationshipEffects>>
> = Object.freeze({
  conversation: Object.freeze({ affinity: 1, familiarity: 3 }),
  gift: Object.freeze({ affinity: 8, trust: 2, familiarity: 1 }),
  help: Object.freeze({ affinity: 4, trust: 6, respect: 4, familiarity: 2 }),
  brokenPromise: Object.freeze({ affinity: -5, trust: -12, respect: -4 }),
  betrayal: Object.freeze({ affinity: -25, trust: -35, respect: -15 }),
});
