/**
 * Tuning data for the DecisionSystem. DATA ONLY: numbers, no logic.
 */

/** A decision is kept at least this long (GAME hours) unless a need turns critical. */
export const MIN_COMMIT_GAME_HOURS = 0.5;

/**
 * Most a goal can add to a remedy's score. Kept below the gap between
 * different restore rates, so goals only break near-ties.
 */
export const GOAL_BONUS_MAX = 2;
