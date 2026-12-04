import type { NavigationSystem } from "./NavigationSystem";
import type { NeedsAssessment } from "./NeedsSystem";
import { GOAL_BONUS_MAX, MIN_COMMIT_GAME_HOURS } from "../data/decisionRates";
import { ACTIVITY_NEED_RATES, NEED_TYPES } from "../data/needRates";
import type {
  NeedType,
  NpcActivity,
  NpcData,
  NpcId,
  PlaceId,
  ScheduleEntry,
} from "../data/npcTypes";
import { VILLAGE_PLACES } from "../data/villagePlaces";
import type { WorldPlace } from "../data/villagePlaces";

/**
 * Decides what each NPC should be doing and where.
 *
 * It knows nothing about Phaser, sprites or movement. It never moves anyone:
 * the villager walks to the decided place using NavigationSystem, and this
 * system only asks NavigationSystem whether a place can be reached.
 *
 * Rules, in order:
 *  1. A critical need overrides the schedule, unless the scheduled activity
 *     already restores it. The lowest need wins. The NPC goes to the
 *     reachable place whose activity restores that need best (goals break
 *     near-ties, then staying where it is wins).
 *  2. An override lasts until the need is back in the "satisfied" band.
 *  3. Otherwise the NPC follows its schedule.
 *  4. With no schedule entry, it pursues its top goal, else keeps what it is doing.
 *
 * Stability: a decision is kept for MIN_COMMIT_GAME_HOURS (only a new
 * critical need may interrupt it) and while the NPC is walking.
 *
 * Like NeedsSystem, it keeps its own copy of each NPC's data and returns
 * frozen decisions; the NpcData passed in is only read.
 */

export type DecisionSource = "schedule" | "need" | "goal" | "hold";

export interface DecisionInput {
  /** Total game hours (GameClock.getTotalGameHours()). */
  nowGameHours: number;
  /** From ScheduleSystem, or null if nothing is scheduled. */
  scheduledEntry: ScheduleEntry | null;
  /** Villager.getPlaceId(): null while walking. */
  currentPlaceId: PlaceId | null;
  /** Villager.isWalking(). */
  isWalking: boolean;
  /** NeedsSystem.getAssessment(). */
  needs: NeedsAssessment;
}

export interface Decision {
  readonly npcId: NpcId;
  readonly activity: NpcActivity;
  readonly placeId: PlaceId;
  readonly source: DecisionSource;
  /** The need behind a "need" decision. */
  readonly need: NeedType | null;
  /** The goal behind a "goal" decision. */
  readonly goalId: string | null;
  readonly reason: string;
  /** When this activity and place were first chosen. */
  readonly decidedAtGameHours: number;
  /** True only on the call that switched to a different activity or place. */
  readonly changed: boolean;
}

type Choice = Pick<
  Decision,
  "activity" | "placeId" | "source" | "need" | "goalId" | "reason"
>;

interface PursuitGoal {
  id: string;
  priority: number;
  activity: NpcActivity;
  placeId: PlaceId;
}

interface NpcDecisionRecord {
  goals: PursuitGoal[];
  fallback: { activity: NpcActivity; placeId: PlaceId };
  current: Decision | null;
  overridingNeed: NeedType | null;
}

export class DecisionSystem {
  private readonly records = new Map<NpcId, NpcDecisionRecord>();

  constructor(
    private readonly navigation: Pick<NavigationSystem, "getRoute">,
    private readonly places: readonly WorldPlace[] = VILLAGE_PLACES,
  ) {}

  /**
   * Starts tracking an NPC. Goals are COPIED from `npc.state`.
   * @throws If the NPC is already registered or has no place to start from.
   */
  registerNpc(npc: NpcData): void {
    const npcId = npc.profile.id;

    if (this.records.has(npcId)) {
      throw new Error(`DecisionSystem: "${npcId}" is already registered.`);
    }

    const placeId =
      npc.state.currentLocation.placeId ?? npc.profile.homeLocation.placeId;
    if (placeId === null) {
      throw new Error(`DecisionSystem: "${npcId}" has no starting place.`);
    }

    const goals: PursuitGoal[] = [];
    for (const goal of npc.state.goals) {
      if (goal.status !== "active" || !goal.pursuit) continue;
      goals.push({
        id: goal.id,
        priority: goal.priority,
        activity: goal.pursuit.activity,
        placeId: goal.pursuit.placeId,
      });
    }
    goals.sort((a, b) => b.priority - a.priority);

    this.records.set(npcId, {
      goals,
      fallback: { activity: npc.state.currentActivity, placeId },
      current: null,
      overridingNeed: null,
    });
  }

  unregisterNpc(npcId: NpcId): boolean {
    return this.records.delete(npcId);
  }

  hasNpc(npcId: NpcId): boolean {
    return this.records.has(npcId);
  }

  /** The latest decision, or null before the first decide(). */
  getDecision(npcId: NpcId): Decision | null {
    return this.requireRecord(npcId).current;
  }

  /**
   * Call every frame (it is cheap). Returns what the NPC should do now.
   * @throws If the NPC is not registered.
   */
  decide(npcId: NpcId, input: DecisionInput): Decision {
    const record = this.requireRecord(npcId);
    const { current } = record;

    if (current && input.isWalking) return this.keep(record, current);

    const choice = this.choose(record, input);

    if (!current) {
      return this.store(record, {
        ...choice,
        npcId,
        decidedAtGameHours: input.nowGameHours,
        changed: true,
      });
    }

    if (
      choice.activity === current.activity &&
      choice.placeId === current.placeId
    ) {
      if (
        !current.changed &&
        choice.source === current.source &&
        choice.need === current.need &&
        choice.goalId === current.goalId &&
        choice.reason === current.reason
      ) {
        return current;
      }
      return this.store(record, { ...current, ...choice, changed: false });
    }

    const committedLongEnough =
      input.nowGameHours - current.decidedAtGameHours >= MIN_COMMIT_GAME_HOURS;
    const newCriticalNeed =
      choice.source === "need" && current.source !== "need";

    if (!committedLongEnough && !newCriticalNeed)
      return this.keep(record, current);

    return this.store(record, {
      ...choice,
      npcId,
      decidedAtGameHours: input.nowGameHours,
      changed: true,
    });
  }

  // -------------------------------------------------------------------------
  // Choosing
  // -------------------------------------------------------------------------

  private choose(record: NpcDecisionRecord, input: DecisionInput): Choice {
    const entry = input.scheduledEntry;
    const need = this.pickNeed(record, input.needs, entry);

    if (need) {
      const remedy = this.pickRemedy(record, need, input.currentPlaceId);
      if (remedy) {
        return {
          activity: remedy.activity,
          placeId: remedy.place.id,
          source: "need",
          need,
          goalId: null,
          reason: `${capitalize(need)} is critical: ${remedy.activity} at ${remedy.place.name} restores it.`,
        };
      }
    }

    if (entry) {
      return {
        activity: entry.activity,
        placeId: entry.placeId,
        source: "schedule",
        need: null,
        goalId: null,
        reason: need
          ? `${capitalize(need)} is critical but nothing reachable restores it: following the schedule.`
          : "Following the schedule.",
      };
    }

    const goal = record.goals.find((g) =>
      this.canReach(input.currentPlaceId, g.placeId),
    );
    if (goal) {
      return {
        activity: goal.activity,
        placeId: goal.placeId,
        source: "goal",
        need: null,
        goalId: goal.id,
        reason: `Nothing scheduled: pursuing goal "${goal.id}".`,
      };
    }

    const base = record.current ?? record.fallback;
    return {
      activity: base.activity,
      placeId: base.placeId,
      source: "hold",
      need: null,
      goalId: null,
      reason: "Nothing scheduled: keeping the current activity.",
    };
  }

  /** The need that should override the schedule, if any. */
  private pickNeed(
    record: NpcDecisionRecord,
    assessment: NeedsAssessment,
    entry: ScheduleEntry | null,
  ): NeedType | null {
    const { needs, urgency } = assessment;

    // An override lasts until the need is satisfied again.
    const active = record.overridingNeed;
    if (active && urgency[active] !== "satisfied") return active;

    let best: NeedType | null = null;
    for (const need of NEED_TYPES) {
      if (urgency[need] !== "critical") continue;
      if (entry && ACTIVITY_NEED_RATES[entry.activity][need] > 0) continue;
      if (best === null || needs[need] < needs[best]) best = need;
    }
    return best;
  }

  /** The reachable place and activity that restores `need` best. */
  private pickRemedy(
    record: NpcDecisionRecord,
    need: NeedType,
    currentPlaceId: PlaceId | null,
  ): { activity: NpcActivity; place: WorldPlace } | null {
    let best: { activity: NpcActivity; place: WorldPlace } | null = null;
    let bestScore = 0;
    let bestIsHere = false;

    for (const place of this.places) {
      if (!this.canReach(currentPlaceId, place.id)) continue;
      const isHere = place.id === currentPlaceId;

      for (const activity of place.activities) {
        const rate = ACTIVITY_NEED_RATES[activity][need];
        if (!(rate > 0)) continue;

        const score = rate + this.goalBonus(record, activity, place.id);
        const better =
          best === null ||
          score > bestScore ||
          (score === bestScore && isHere && !bestIsHere);

        if (better) {
          best = { activity, place };
          bestScore = score;
          bestIsHere = isHere;
        }
      }
    }

    return best;
  }

  private goalBonus(
    record: NpcDecisionRecord,
    activity: NpcActivity,
    placeId: PlaceId,
  ): number {
    let bonus = 0;
    for (const goal of record.goals) {
      if (goal.activity === activity && goal.placeId === placeId) {
        bonus = Math.max(bonus, (goal.priority / 100) * GOAL_BONUS_MAX);
      }
    }
    return bonus;
  }

  private canReach(from: PlaceId | null, to: PlaceId): boolean {
    if (from === to) return true;
    return from !== null && this.navigation.getRoute(from, to) !== null;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private keep(record: NpcDecisionRecord, current: Decision): Decision {
    return current.changed
      ? this.store(record, { ...current, changed: false })
      : current;
  }

  private store(record: NpcDecisionRecord, decision: Decision): Decision {
    const frozen = Object.freeze(decision);
    record.current = frozen;
    record.overridingNeed = frozen.source === "need" ? frozen.need : null;
    return frozen;
  }

  private requireRecord(npcId: NpcId): NpcDecisionRecord {
    const record = this.records.get(npcId);
    if (!record) {
      throw new Error(`DecisionSystem: "${npcId}" is not registered.`);
    }
    return record;
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
