import type { NeedsAssessment } from "../ai/NeedsSystem";
import type { NeedUrgency } from "../data/needRates";
import type {
  NeedType,
  NpcActivity,
  NpcId,
  NpcNeeds,
  PlaceId,
} from "../data/npcTypes";
import { VILLAGE_PLACES } from "../data/villagePlaces";

/**
 * Read-only NPC debug snapshots, published by the Phaser scene for the React
 * debug panel.
 *
 * This file imports neither Phaser nor React, so both sides (and the Node
 * test runner) can load it. It only defines the message that travels between
 * them and the small helpers that build and throttle it.
 *
 * Flow (one way only, Phaser -> React):
 *
 *   MainScene  --game.events.emit(NPC_DEBUG_EVENT, snapshot)-->  PhaserGame.tsx
 *                                                                    |
 *                                                    onNpcDebugSnapshot(snapshot)
 *                                                                    v
 *                                                       page.tsx -> NpcDebugPanel
 *
 * A snapshot is a plain, frozen copy. React never receives a reference to
 * the NeedsSystem, a Villager or the shared NpcData, so the UI cannot change
 * NPC state.
 */

/** Name of the event on `game.events` that carries a NpcDebugSnapshot. */
export const NPC_DEBUG_EVENT = "npc-debug:snapshot";

/** Real time (ms) between snapshots. Needs only change about once a second. */
export const NPC_DEBUG_PUBLISH_INTERVAL_MS = 250;

/** Shown as the location while the NPC is walking between places. */
export const IN_TRANSIT_LABEL = "On the way";

export interface NpcDebugSnapshot {
  readonly npcId: NpcId;
  readonly name: string;
  /** The activity whose rates the NeedsSystem is applying right now. */
  readonly activity: NpcActivity;
  /** Display name of the place the NPC stands at, or IN_TRANSIT_LABEL. */
  readonly location: string;
  /** Each need, 0-100 (100 = fully satisfied). */
  readonly needs: Readonly<NpcNeeds>;
  /** Urgency band of each need, as decided by the NeedsSystem. */
  readonly needUrgency: Readonly<Record<NeedType, NeedUrgency>>;
  /** The worst urgency band among all needs. */
  readonly overallUrgency: NeedUrgency;
}

export interface NpcDebugSnapshotInput {
  npcId: NpcId;
  name: string;
  /** From NeedsSystem.getCurrentActivity(). */
  activity: NpcActivity;
  /** From Villager.getPlaceId(): null while walking. */
  placeId: PlaceId | null;
  /** From NeedsSystem.getAssessment(). */
  assessment: NeedsAssessment;
}

/** Turns a place id into its display name (falls back to the id itself). */
export function getPlaceLabel(placeId: PlaceId | null): string {
  if (placeId === null) return IN_TRANSIT_LABEL;
  return VILLAGE_PLACES.find((place) => place.id === placeId)?.name ?? placeId;
}

/** Builds a frozen snapshot from values read out of the existing systems. */
export function buildNpcDebugSnapshot(
  input: NpcDebugSnapshotInput,
): NpcDebugSnapshot {
  const { assessment } = input;

  return Object.freeze({
    npcId: input.npcId,
    name: input.name,
    activity: input.activity,
    location: getPlaceLabel(input.placeId),
    needs: Object.freeze({ ...assessment.needs }),
    needUrgency: Object.freeze({ ...assessment.urgency }),
    overallUrgency: assessment.overallUrgency,
  });
}

/** True when two snapshots show exactly the same thing. */
export function snapshotsEqual(
  a: NpcDebugSnapshot | null,
  b: NpcDebugSnapshot | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;

  return (
    a.npcId === b.npcId &&
    a.name === b.name &&
    a.activity === b.activity &&
    a.location === b.location &&
    a.overallUrgency === b.overallUrgency &&
    a.needs.hunger === b.needs.hunger &&
    a.needs.energy === b.needs.energy &&
    a.needs.social === b.needs.social &&
    a.needs.fun === b.needs.fun &&
    a.needUrgency.hunger === b.needUrgency.hunger &&
    a.needUrgency.energy === b.needUrgency.energy &&
    a.needUrgency.social === b.needUrgency.social &&
    a.needUrgency.fun === b.needUrgency.fun
  );
}

/**
 * Calls `emit` with a fresh snapshot at most once per `intervalMs`. Safe to
 * call every frame: calls in between cost one number comparison.
 *
 * It deliberately re-sends an unchanged snapshot instead of skipping it, so a
 * listener that attached late still receives the current state within one
 * interval. The receiving side drops duplicates with snapshotsEqual().
 */
export class NpcDebugPublisher {
  private lastPublishedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly read: () => NpcDebugSnapshot | null,
    private readonly emit: (snapshot: NpcDebugSnapshot) => void,
    private readonly intervalMs: number = NPC_DEBUG_PUBLISH_INTERVAL_MS,
  ) {}

  /** Publishes now, ignoring the interval. */
  publishNow(nowMs: number): void {
    this.lastPublishedAt = nowMs;

    const snapshot = this.read();
    if (snapshot !== null) this.emit(snapshot);
  }

  /** Call every frame with the scene time in ms. */
  publishIfDue(nowMs: number): void {
    if (nowMs - this.lastPublishedAt < this.intervalMs) return;
    this.publishNow(nowMs);
  }
}
