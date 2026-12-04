import {
  DEFAULT_RELATIONSHIP,
  MAX_RELATIONSHIP_VALUE,
  MIN_RELATIONSHIP_VALUE,
  RELATIONSHIP_ACTION_EFFECTS,
  RELATIONSHIP_STATS,
} from "../data/relationshipRates";
import type {
  RelationshipAction,
  RelationshipEffects,
  RelationshipValues,
} from "../data/relationshipRates";
import type { NpcData, NpcId } from "../data/npcTypes";

/**
 * Id used for the player in relationships.
 * The player has no NpcData, so it needs no registration.
 */
export const PLAYER_ID = "player";

/**
 * Tracks how people feel about each other: affinity, trust, respect and
 * familiarity, each 0-100 and each changing independently.
 *
 * A relationship is one-directional. `getRelationship("elder-rowan", PLAYER_ID)`
 * is how Rowan sees the player; the other way round is a separate record.
 * The same works for NPC to NPC. Pairs that have never been touched read as
 * DEFAULT_RELATIONSHIP.
 *
 * It knows nothing about Phaser, dialogue, memory or an LLM. Like NeedsSystem,
 * it keeps its OWN copy of every relationship: the NpcData passed to
 * registerNpc() (for example the shared `elderRowan` object) is only read,
 * and everything returned is a copy.
 *
 * Example:
 *
 *   const relationships = new RelationshipSystem();
 *   relationships.registerNpc(elderRowan);
 *   relationships.applyAction("elder-rowan", PLAYER_ID, "gift");
 *   relationships.getRelationship("elder-rowan", PLAYER_ID); // { affinity: 58, ... }
 */

export type RelationshipEffectsTable = Readonly<
  Record<RelationshipAction, Readonly<RelationshipEffects>>
>;

/** One relationship as seen by `observerId` (what getRelationshipsOf returns). */
export interface RelationshipEntry extends RelationshipValues {
  readonly targetId: string;
}

export class RelationshipSystem {
  private readonly registered = new Set<NpcId>();
  /** observer id -> subject id -> values. */
  private readonly records = new Map<string, Map<string, RelationshipValues>>();

  /** @param effects What each action does. Defaults to RELATIONSHIP_ACTION_EFFECTS. */
  constructor(
    private readonly effects: RelationshipEffectsTable = RELATIONSHIP_ACTION_EFFECTS,
  ) {}

  // -------------------------------------------------------------------------
  // Registering NPCs
  // -------------------------------------------------------------------------

  /**
   * Starts tracking an NPC and COPIES its starting relationships from
   * `npc.state.relationships`. Those use affinity -100..100, which is mapped
   * to 0..100; respect and familiarity start at the defaults.
   *
   * @throws If the NPC is already registered or a starting value is not a finite number.
   */
  registerNpc(npc: NpcData): void {
    const npcId = npc.profile.id;

    if (this.registered.has(npcId)) {
      throw new Error(`RelationshipSystem: "${npcId}" is already registered.`);
    }

    const starting = new Map<string, RelationshipValues>();
    for (const relationship of npc.state.relationships) {
      const { targetId, affinity, trust } = relationship;
      if (targetId === npcId || starting.has(targetId)) continue;

      for (const value of [affinity, trust]) {
        if (!Number.isFinite(value)) {
          throw new Error(
            `RelationshipSystem: "${npcId}" has an invalid value for "${targetId}".`,
          );
        }
      }

      starting.set(targetId, {
        ...DEFAULT_RELATIONSHIP,
        affinity: RelationshipSystem.clamp((affinity + 100) / 2),
        trust: RelationshipSystem.clamp(trust),
      });
    }

    this.registered.add(npcId);
    this.records.set(npcId, starting);
  }

  /** Stops tracking an NPC and removes every relationship it is part of. */
  unregisterNpc(npcId: NpcId): boolean {
    if (!this.registered.delete(npcId)) return false;

    this.records.delete(npcId);
    for (const subjects of this.records.values()) subjects.delete(npcId);
    return true;
  }

  hasNpc(npcId: NpcId): boolean {
    return this.registered.has(npcId);
  }

  // -------------------------------------------------------------------------
  // Changing
  // -------------------------------------------------------------------------

  /**
   * `subjectId` did something, and `observerId` now sees them differently.
   * The change comes from the effects table; `intensity` scales it (2 = twice
   * as strong). The result is clamped to 0-100.
   *
   * @returns The new values (a copy).
   * @throws If an id is unknown, both ids are the same, the action is unknown,
   *         or the intensity is not a finite number >= 0.
   */
  applyAction(
    observerId: string,
    subjectId: string,
    action: RelationshipAction,
    intensity = 1,
  ): RelationshipValues {
    if (!Object.prototype.hasOwnProperty.call(this.effects, action)) {
      throw new Error(
        `RelationshipSystem: unknown action "${String(action)}".`,
      );
    }
    if (!Number.isFinite(intensity) || intensity < 0) {
      throw new Error("RelationshipSystem: intensity must be a number >= 0.");
    }

    const effect = this.effects[action];
    const scaled: RelationshipEffects = {};
    for (const stat of RELATIONSHIP_STATS) {
      const delta = effect[stat];
      if (delta !== undefined) scaled[stat] = delta * intensity;
    }

    return this.adjust(observerId, subjectId, scaled);
  }

  /**
   * Adds the given points (positive or negative) to some stats of one
   * relationship, then clamps each to 0-100. Nothing changes if it throws.
   *
   * @returns The new values (a copy).
   * @throws If an id is unknown, both ids are the same, or a change is not a finite number.
   */
  adjust(
    observerId: string,
    subjectId: string,
    change: RelationshipEffects,
  ): RelationshipValues {
    this.requirePair(observerId, subjectId);

    const next = { ...this.read(observerId, subjectId) };
    for (const stat of RELATIONSHIP_STATS) {
      const delta = change[stat];
      if (delta === undefined) continue;
      if (!Number.isFinite(delta)) {
        throw new Error(
          `RelationshipSystem: ${stat} change must be a finite number.`,
        );
      }
      next[stat] = RelationshipSystem.clamp(next[stat] + delta);
    }

    let subjects = this.records.get(observerId);
    if (!subjects) {
      subjects = new Map();
      this.records.set(observerId, subjects);
    }
    subjects.set(subjectId, next);

    return { ...next };
  }

  // -------------------------------------------------------------------------
  // Reading (always copies)
  // -------------------------------------------------------------------------

  /** How `observerId` sees `subjectId`. Never-touched pairs return the defaults. */
  getRelationship(observerId: string, subjectId: string): RelationshipValues {
    this.requirePair(observerId, subjectId);
    return { ...this.read(observerId, subjectId) };
  }

  /** Every relationship `observerId` has that was set or changed, in the order created. */
  getRelationshipsOf(observerId: string): RelationshipEntry[] {
    this.requireKnown(observerId);

    const entries: RelationshipEntry[] = [];
    for (const [targetId, values] of this.records.get(observerId) ?? []) {
      entries.push({ targetId, ...values });
    }
    return entries;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private read(observerId: string, subjectId: string): RelationshipValues {
    return this.records.get(observerId)?.get(subjectId) ?? DEFAULT_RELATIONSHIP;
  }

  private requirePair(observerId: string, subjectId: string): void {
    this.requireKnown(observerId);
    this.requireKnown(subjectId);

    if (observerId === subjectId) {
      throw new Error(
        `RelationshipSystem: "${observerId}" cannot have a relationship with itself.`,
      );
    }
  }

  private requireKnown(id: string): void {
    if (id !== PLAYER_ID && !this.registered.has(id)) {
      throw new Error(`RelationshipSystem: "${id}" is not registered.`);
    }
  }

  private static clamp(value: number): number {
    return Math.min(
      MAX_RELATIONSHIP_VALUE,
      Math.max(MIN_RELATIONSHIP_VALUE, value),
    );
  }
}
