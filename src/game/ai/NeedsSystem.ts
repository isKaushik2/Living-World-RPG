import type {
  NeedType,
  NpcActivity,
  NpcData,
  NpcId,
  NpcNeeds,
  PlaceId,
} from "../data/npcTypes";
import {
  ACTIVITY_NEED_RATES,
  DEFAULT_UPDATE_INTERVAL_GAME_HOURS,
  MAX_NEED_VALUE,
  MIN_NEED_VALUE,
  NEED_TYPES,
  URGENCY_ORDER,
  URGENCY_THRESHOLDS,
} from "../data/needRates";
import type { NeedUrgency } from "../data/needRates";

/**
 * Tracks the four needs (hunger, energy, social, fun) of any number of NPCs.
 *
 * It knows nothing about Phaser, sprites, movement, the clock class or an
 * LLM. Time arrives as a plain number: "total game hours since the start of
 * day 1" (GameClock.getTotalGameHours()). That number never goes back at
 * midnight, so elapsed time is simply `now - lastSettledAt`.
 *
 * How it works:
 *  - Each NPC has an activity. Each activity has a rate per game hour for
 *    every need (see data/needRates.ts).
 *  - Needs are "settled" with: need = clamp(need + rate * elapsedHours, 0, 100).
 *  - Settling happens at most once per update interval (default one game
 *    minute), and immediately whenever the activity changes. The time before
 *    the change is always settled with the OLD activity's rates.
 *  - A settle step uses one constant rate, so clamping once at the end gives
 *    exactly the same result as many small steps, even for a huge time jump.
 *
 * Ownership: the system keeps its OWN copy of every NPC's needs. The data
 * passed to registerNpc() (for example the shared `elderRowan` object) is
 * only read, never written. Everything the system returns is a copy.
 *
 * Example:
 *
 *   const needs = new NeedsSystem();
 *   needs.registerNpc(elderRowan, clock.getTotalGameHours());
 *   // every frame:
 *   needs.updateNpc("elder-rowan", clock.getTotalGameHours(), "work");
 *   needs.getNeeds("elder-rowan");      // { hunger: 64.2, ... } (a copy)
 *   needs.getAssessment("elder-rowan"); // urgency per need
 */

/** Settings for a NeedsSystem. */
export interface NeedsSystemOptions {
  /** How often needs are recalculated, in game hours. Must be > 0. */
  updateIntervalGameHours?: number;
}

/**
 * A read-only summary of one NPC's needs. A DecisionSystem can use it later.
 * It is a plain copy: changing it does not affect the system.
 */
export interface NeedsAssessment {
  /** Current values, 0-100. */
  readonly needs: Readonly<NpcNeeds>;
  /** The urgency band of each need. */
  readonly urgency: Readonly<Record<NeedType, NeedUrgency>>;
  /** The need with the lowest value (ties go to the first in NEED_TYPES). */
  readonly mostUrgentNeed: NeedType;
  /** The worst urgency band among all needs. */
  readonly overallUrgency: NeedUrgency;
}

/** What the system stores for one NPC. */
interface NpcNeedsRecord {
  needs: NpcNeeds;
  activity: NpcActivity;
  /** Game time (total game hours) up to which needs are already calculated. */
  lastSettledAt: number;
}

/** Tiny slack (about 4 milliseconds of game time) for floating-point noise. */
const TIME_EPSILON = 1e-9;

/** Converts a need value into its urgency band. */
export function getNeedUrgency(value: number): NeedUrgency {
  if (value <= URGENCY_THRESHOLDS.critical) return "critical";
  if (value <= URGENCY_THRESHOLDS.urgent) return "urgent";
  if (value <= URGENCY_THRESHOLDS.low) return "low";
  return "satisfied";
}

/** What the scene knows about a villager at this moment. */
export interface EffectiveActivityInput {
  /** What the villager is doing (its current activity). */
  actualActivity: NpcActivity;
  /** The place the schedule says it should be at, or null if nothing is scheduled. */
  scheduledPlaceId: PlaceId | null;
  /** The place it is standing at, or null while on the way. */
  currentPlaceId: PlaceId | null;
  /** True while a route is being walked. */
  isWalking: boolean;
}

/**
 * Decides which activity's rates apply to an NPC right now ("strict" rule):
 *
 *   walking                          -> errand
 *   not at the scheduled place       -> errand
 *   otherwise                        -> the actual activity
 *
 * So an NPC does not get the benefits of sleeping or eating while still on
 * the road or stuck somewhere else. If nothing is scheduled there is no
 * place to compare with, so the actual activity is used.
 */
export function resolveEffectiveActivity(
  input: EffectiveActivityInput,
): NpcActivity {
  if (input.isWalking) return "errand";

  if (
    input.scheduledPlaceId !== null &&
    input.currentPlaceId !== input.scheduledPlaceId
  ) {
    return "errand";
  }

  return input.actualActivity;
}

export class NeedsSystem {
  private readonly updateIntervalGameHours: number;
  private readonly records = new Map<NpcId, NpcNeedsRecord>();

  constructor(options: NeedsSystemOptions = {}) {
    const interval =
      options.updateIntervalGameHours ?? DEFAULT_UPDATE_INTERVAL_GAME_HOURS;

    if (!Number.isFinite(interval) || interval <= 0) {
      throw new Error(
        "NeedsSystem: updateIntervalGameHours must be a number greater than 0.",
      );
    }

    this.updateIntervalGameHours = interval;
  }

  // -------------------------------------------------------------------------
  // Registering NPCs
  // -------------------------------------------------------------------------

  /**
   * Starts tracking an NPC. The starting needs are COPIED from `npc.state`
   * (values outside 0-100 are clamped), so later changes never touch `npc`.
   *
   * @param nowGameHours The current game time (total game hours).
   * @throws If the NPC is already registered, or a need is not a finite number.
   */
  registerNpc(npc: NpcData, nowGameHours: number): void {
    const npcId = npc.state.npcId;

    if (this.records.has(npcId)) {
      throw new Error(`NeedsSystem: "${npcId}" is already registered.`);
    }
    if (!Number.isFinite(nowGameHours)) {
      throw new Error("NeedsSystem: nowGameHours must be a finite number.");
    }

    const activity = npc.state.currentActivity;
    NeedsSystem.requireRates(activity);

    this.records.set(npcId, {
      needs: NeedsSystem.cloneStartingNeeds(npcId, npc.state.needs),
      activity,
      lastSettledAt: nowGameHours,
    });
  }

  /** Stops tracking an NPC. Returns true if it was registered. */
  unregisterNpc(npcId: NpcId): boolean {
    return this.records.delete(npcId);
  }

  hasNpc(npcId: NpcId): boolean {
    return this.records.has(npcId);
  }

  // -------------------------------------------------------------------------
  // Updating
  // -------------------------------------------------------------------------

  /**
   * Call every frame (it is cheap) with the NPC's EFFECTIVE activity.
   *
   *  - If the activity changed: the time since the last settle is first
   *    settled with the PREVIOUS activity, then the new one takes over.
   *  - Otherwise needs are settled only when at least one update interval
   *    has passed; calls in between do nothing.
   *  - A non-finite `nowGameHours` is ignored.
   *  - If time went backwards (for example a new clock after loading a
   *    game), nothing is applied; the NPC is simply re-anchored to `now`.
   *
   * @throws If the NPC is not registered or the activity is unknown.
   */
  updateNpc(npcId: NpcId, nowGameHours: number, activity: NpcActivity): void {
    const record = this.requireRecord(npcId);
    NeedsSystem.requireRates(activity);

    if (!Number.isFinite(nowGameHours)) return;

    if (nowGameHours < record.lastSettledAt) {
      record.lastSettledAt = nowGameHours;
      record.activity = activity;
      return;
    }

    if (activity !== record.activity) {
      this.settleRecord(record, nowGameHours); // with the OLD activity
      record.activity = activity;
      return;
    }

    if (
      nowGameHours - record.lastSettledAt + TIME_EPSILON >=
      this.updateIntervalGameHours
    ) {
      this.settleRecord(record, nowGameHours);
    }
  }

  /**
   * Brings one NPC fully up to date now, ignoring the update interval.
   * Call it before reading needs that must be exact (a decision, a save).
   */
  settle(npcId: NpcId, nowGameHours: number): void {
    const record = this.requireRecord(npcId);
    if (!Number.isFinite(nowGameHours)) return;
    this.settleRecord(record, nowGameHours);
  }

  /** settle() for every registered NPC. */
  settleAll(nowGameHours: number): void {
    if (!Number.isFinite(nowGameHours)) return;
    for (const record of this.records.values()) {
      this.settleRecord(record, nowGameHours);
    }
  }

  // -------------------------------------------------------------------------
  // Reading (always copies)
  // -------------------------------------------------------------------------

  /**
   * A copy of the NPC's needs as of the last settle. This can be up to one
   * update interval old; call settle() first if you need it exact.
   */
  getNeeds(npcId: NpcId): NpcNeeds {
    return { ...this.requireRecord(npcId).needs };
  }

  /** The activity whose rates are currently being applied to the NPC. */
  getCurrentActivity(npcId: NpcId): NpcActivity {
    return this.requireRecord(npcId).activity;
  }

  /** Read-only summary of the NPC's needs with urgency bands. */
  getAssessment(npcId: NpcId): NeedsAssessment {
    const needs = this.getNeeds(npcId);

    const urgency = {} as Record<NeedType, NeedUrgency>;
    let mostUrgentNeed = NEED_TYPES[0];
    let overallRank = 0;

    for (const need of NEED_TYPES) {
      urgency[need] = getNeedUrgency(needs[need]);

      // Strictly lower wins, so a tie keeps the earlier need in NEED_TYPES.
      if (needs[need] < needs[mostUrgentNeed]) mostUrgentNeed = need;

      overallRank = Math.max(overallRank, URGENCY_ORDER.indexOf(urgency[need]));
    }

    return {
      needs,
      urgency,
      mostUrgentNeed,
      overallUrgency: URGENCY_ORDER[overallRank],
    };
  }

  /**
   * A copy of every NPC's needs, by NPC id, for saving. It is plain data
   * that survives JSON.stringify. Call settleAll() first for exact values.
   * To load a game, pass the saved needs back in through registerNpc()
   * (inside an NpcData whose state.needs holds them).
   */
  exportAllNeeds(): Record<NpcId, NpcNeeds> {
    const result: Record<NpcId, NpcNeeds> = {};
    for (const [npcId, record] of this.records) {
      result[npcId] = { ...record.needs };
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Applies the current activity's rates for the time since the last settle. */
  private settleRecord(record: NpcNeedsRecord, nowGameHours: number): void {
    const elapsedHours = nowGameHours - record.lastSettledAt;
    if (!(elapsedHours > 0)) return;

    const rates = ACTIVITY_NEED_RATES[record.activity];

    for (const need of NEED_TYPES) {
      record.needs[need] = NeedsSystem.clamp(
        record.needs[need] + rates[need] * elapsedHours,
      );
    }

    record.lastSettledAt = nowGameHours;
  }

  private requireRecord(npcId: NpcId): NpcNeedsRecord {
    const record = this.records.get(npcId);
    if (!record) {
      throw new Error(`NeedsSystem: "${npcId}" is not registered.`);
    }
    return record;
  }

  private static requireRates(activity: NpcActivity): void {
    if (!Object.prototype.hasOwnProperty.call(ACTIVITY_NEED_RATES, activity)) {
      throw new Error(`NeedsSystem: unknown activity "${String(activity)}".`);
    }
  }

  /** Copies the starting needs, clamping each to 0-100. */
  private static cloneStartingNeeds(npcId: NpcId, source: NpcNeeds): NpcNeeds {
    const copy = {} as NpcNeeds;

    for (const need of NEED_TYPES) {
      const value = source[need];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(
          `NeedsSystem: "${npcId}" has an invalid ${need} value (${String(value)}).`,
        );
      }
      copy[need] = NeedsSystem.clamp(value);
    }

    return copy;
  }

  private static clamp(value: number): number {
    return Math.min(MAX_NEED_VALUE, Math.max(MIN_NEED_VALUE, value));
  }
}
