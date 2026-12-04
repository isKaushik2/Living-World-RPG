import {
  DEFAULT_NPC_INTERACTION_RANGE,
  DEFAULT_OBJECT_INTERACTION_RANGE,
} from "../data/interactionData";
import type {
  ActiveInteraction,
  InteractableObject,
  InteractionAvailability,
  InteractionBlockReason,
  InteractionCondition,
  InteractionInput,
  InteractionResult,
  InteractionTarget,
  NearbyNpc,
  NpcInteractionOptions,
  ObjectId,
  Point,
} from "../data/interactionTypes";
import type { DialogueContext, DialogueFlagValue } from "../data/dialogueTypes";
import type { NpcData, NpcId } from "../data/npcTypes";
import type { DialogueSystem } from "./DialogueSystem";
import type { MemorySystem } from "./MemorySystem";
import type { NeedsSystem } from "./NeedsSystem";
import type { QuestSystem } from "./QuestSystem";
import { PLAYER_ID } from "./RelationshipSystem";
import type { RelationshipSystem } from "./RelationshipSystem";

/**
 * Decides what the player can interact with, and starts the interaction.
 *
 * What it is:
 *  - Independent of Phaser and any UI. Positions are plain numbers that the
 *    scene passes in on every call (`InteractionInput`); nothing here moves,
 *    draws or listens for keys.
 *  - A reader. It reads RelationshipSystem, MemorySystem, NeedsSystem and
 *    QuestSystem only to check conditions, and it asks DialogueSystem to
 *    start (and continue) conversations. It never changes any of them: what
 *    a conversation would cause comes back inside `result.dialogue.effects`
 *    for the caller to apply.
 *  - Deterministic. Distances decide everything; ties go to NPCs, then the id.
 *  - The only thing it remembers is which conversation is open (one at a
 *    time, because there is one player).
 *
 * A target can be used only when it is in range, present in the world, not
 * asleep (NPCs), its interaction conditions pass, and no other conversation
 * is open. Otherwise the result says why (`reason`); nothing throws for
 * gameplay reasons. It throws for programmer errors: bad registration or
 * non-finite numbers.
 *
 * Example:
 *
 *   const interaction = new InteractionSystem({ dialogue, relationships, memory, needs, quests });
 *   interaction.registerNpc(elderRowan);
 *   const input = { nowGameHours, player: { x: 940, y: 640 }, npcs: [{ npcId: "elder-rowan", location, activity }] };
 *   interaction.getBestTarget(input);        // who the "interact" prompt would be for
 *   const result = interaction.interact(input);
 *   result.dialogue?.lines;                  // what to show
 *   interaction.cancel();                    // walked away / pressed Escape
 */

/** The systems InteractionSystem uses (the methods it needs, nothing more). */
export interface InteractionSources {
  dialogue: Pick<
    DialogueSystem,
    "hasNpc" | "startConversation" | "getTopic" | "selectResponse"
  >;
  relationships: Pick<RelationshipSystem, "hasNpc" | "getRelationship">;
  memory: Pick<MemorySystem, "hasNpc" | "getMemories">;
  needs: Pick<NeedsSystem, "hasNpc" | "getNeeds">;
  quests: Pick<QuestSystem, "hasQuest" | "getQuest" | "getStoryFlags">;
}

/** What a `custom` condition rule receives. Must be pure. */
export interface CustomInteractionConditionCheck {
  targetId: string;
  input: InteractionInput;
  params: Readonly<Record<string, DialogueFlagValue>>;
}
export type CustomInteractionConditionRule = (
  check: CustomInteractionConditionCheck,
) => boolean;

interface NpcEntry {
  name: string;
  range: number;
  conditions: readonly InteractionCondition[];
}

interface Candidate {
  kind: "npc" | "object";
  id: string;
  label: string;
  distance: number;
  range: number;
  npc: NearbyNpc | null;
  conditions: readonly InteractionCondition[];
}

export class InteractionSystem {
  private readonly npcs = new Map<NpcId, NpcEntry>();
  private readonly objects = new Map<ObjectId, InteractableObject>();
  private readonly customRules = new Map<
    string,
    CustomInteractionConditionRule
  >();
  private active: ActiveInteraction | null = null;

  constructor(private readonly sources: InteractionSources) {}

  // -------------------------------------------------------------------------
  // Registering
  // -------------------------------------------------------------------------

  /**
   * Makes an NPC interactable. Name is COPIED from the profile.
   * @throws If the id is already used (by an NPC or an object), the NPC is not
   *         registered with DialogueSystem, or the range is not a positive finite number.
   */
  registerNpc(npc: NpcData, options: NpcInteractionOptions = {}): void {
    const npcId = npc.profile.id;
    this.requireFreeId(npcId);
    if (!this.sources.dialogue.hasNpc(npcId)) {
      throw new Error(
        `InteractionSystem: "${npcId}" is not registered with DialogueSystem.`,
      );
    }
    const range = options.range ?? DEFAULT_NPC_INTERACTION_RANGE;
    InteractionSystem.requireRange(range);

    this.npcs.set(npcId, {
      name: npc.profile.name,
      range,
      conditions: structuredClone(options.conditions ?? []),
    });
  }

  /**
   * Makes an object interactable (COPIED).
   * @throws If the id is already used, the position or range is invalid, or
   *         the action id is empty.
   */
  registerObject(object: InteractableObject): void {
    this.requireFreeId(object.id);
    InteractionSystem.requirePoint(
      object.position,
      `object "${object.id}" position`,
    );
    const range = object.range ?? DEFAULT_OBJECT_INTERACTION_RANGE;
    InteractionSystem.requireRange(range);
    if (object.action.id.trim() === "") {
      throw new Error(
        `InteractionSystem: object "${object.id}" needs an action id.`,
      );
    }

    this.objects.set(object.id, structuredClone({ ...object, range }));
  }

  /** Removes an NPC or object. Closes the conversation if it was with this NPC. */
  unregister(id: string): boolean {
    if (this.active?.npcId === id) this.active = null;
    return this.npcs.delete(id) || this.objects.delete(id);
  }

  /** Adds a rule for `custom` conditions. Must be pure. Unregistered ids count as "not met". */
  registerCondition(id: string, rule: CustomInteractionConditionRule): void {
    if (id.trim() === "") {
      throw new Error("InteractionSystem: condition id must not be empty.");
    }
    if (this.customRules.has(id)) {
      throw new Error(
        `InteractionSystem: condition "${id}" is already registered.`,
      );
    }
    this.customRules.set(id, rule);
  }

  // -------------------------------------------------------------------------
  // Detecting
  // -------------------------------------------------------------------------

  /**
   * Every registered NPC (that is in the world) and object within its own
   * interaction range of the player, nearest first (ties: NPCs, then id).
   * Each says whether it can be used right now, and if not, why.
   */
  getNearbyTargets(input: InteractionInput): InteractionTarget[] {
    this.requireInput(input);
    return this.candidates(input)
      .filter((c) => c.distance <= c.range)
      .map((c) => this.describe(c, input));
  }

  /**
   * The target an "interact" press should pick: the NEAREST one that is in
   * range and available. Unavailable ones are skipped, so a sleeping NPC
   * standing closer does not block the awake one behind them. Null if none.
   */
  getBestTarget(input: InteractionInput): InteractionTarget | null {
    return (
      this.getNearbyTargets(input).find((target) => target.available) ?? null
    );
  }

  /**
   * Can this target be used right now? `target` is null (and `reason` says
   * "unknown-target" or "not-present") when it cannot even be found.
   */
  canInteract(
    targetId: string,
    input: InteractionInput,
  ): InteractionAvailability {
    this.requireInput(input);
    const candidate = this.candidates(input).find((c) => c.id === targetId);
    if (candidate) {
      const target = this.describe(candidate, input);
      return Object.freeze({
        available: target.available,
        reason: target.reason,
        target,
      });
    }
    const reason =
      this.npcs.has(targetId) || this.objects.has(targetId)
        ? "not-present"
        : "unknown-target";
    return Object.freeze({ available: false, reason, target: null });
  }

  // -------------------------------------------------------------------------
  // Interacting
  // -------------------------------------------------------------------------

  /**
   * Interacts with `targetId`, or with the best target when it is left out.
   *
   * - NPC: asks DialogueSystem to start a conversation and keeps it open
   *   (until it ends or cancel()). The reply is in `result.dialogue`.
   * - Object: returns its action in `result.objectAction`; nothing stays open.
   * - Otherwise: status "unavailable" with the `reason`. DialogueSystem is
   *   not called, and nothing changes.
   */
  interact(input: InteractionInput, targetId?: string): InteractionResult {
    this.requireInput(input);

    let target: InteractionTarget | null;
    if (targetId === undefined) {
      target = this.getBestTarget(input);
      if (!target) {
        const busy = this.active !== null;
        return unavailable(
          busy ? "already-interacting" : "no-target",
          null,
          this.open(),
        );
      }
    } else {
      const found = this.canInteract(targetId, input);
      if (!found.target) return unavailable(found.reason!, null, this.open());
      target = found.target;
    }

    if (!target.available)
      return unavailable(target.reason!, target, this.open());

    if (target.kind === "object") {
      const action = this.objects.get(target.id)!.action;
      return freeze({
        status: "ok",
        reason: null,
        target,
        dialogue: null,
        objectAction: structuredClone(action),
        conversationOpen: false,
      });
    }

    const npc = input.npcs.find((n) => n.npcId === target.id)!;
    const dialogue = this.sources.dialogue.startConversation(
      npc.npcId,
      this.dialogueContext(input, npc),
    );
    // A conversation that ends at once (e.g. nothing more to say) stays closed.
    this.active = dialogue.ended
      ? null
      : { npcId: npc.npcId, startedAtGameHours: input.nowGameHours };

    return freeze({
      status: "ok",
      reason: null,
      target,
      dialogue,
      objectAction: null,
      conversationOpen: this.active !== null,
    });
  }

  /**
   * Closes the open conversation without a goodbye: no farewell, and so no
   * "conversation" relationship effect. Status "cancelled", or "unavailable"
   * with reason "no-session" if nothing was open.
   */
  cancel(): InteractionResult {
    if (!this.active) return unavailable("no-session", null, false);

    const npcId = this.active.npcId;
    this.active = null;
    return freeze({
      status: "cancelled",
      reason: "cancelled-by-player",
      target: this.closedTarget(npcId),
      dialogue: null,
      objectAction: null,
      conversationOpen: false,
    });
  }

  /** The open conversation, or null. */
  getActive(): ActiveInteraction | null {
    return this.active ? { ...this.active } : null;
  }

  /**
   * Continues the open conversation with a topic. If the player has walked
   * out of range (or the NPC left or fell asleep) the conversation is closed
   * first and the result is "cancelled" with the reason.
   */
  chooseTopic(topicId: string, input: InteractionInput): InteractionResult {
    return this.continueWith(input, (npcId, context) =>
      this.sources.dialogue.getTopic(npcId, topicId, context),
    );
  }

  /** Continues the open conversation with a response. Same walking-away rule as chooseTopic(). */
  selectResponse(
    topicId: string,
    responseId: string,
    input: InteractionInput,
  ): InteractionResult {
    return this.continueWith(input, (npcId, context) =>
      this.sources.dialogue.selectResponse(npcId, topicId, responseId, context),
    );
  }

  private continueWith(
    input: InteractionInput,
    ask: (
      npcId: NpcId,
      context: DialogueContext,
    ) => ReturnType<DialogueSystem["getTopic"]>,
  ): InteractionResult {
    this.requireInput(input);
    if (!this.active) return unavailable("no-session", null, false);

    const npcId = this.active.npcId;
    const candidate = this.candidates(input).find((c) => c.id === npcId);
    const reason = !candidate
      ? "not-present"
      : candidate.distance > candidate.range
        ? "out-of-range"
        : candidate.npc!.activity === "sleep"
          ? "asleep"
          : null;
    if (reason !== null || !candidate) {
      this.active = null;
      return freeze({
        status: "cancelled",
        reason: reason ?? "not-present",
        target: candidate
          ? this.describe(candidate, input)
          : this.closedTarget(npcId),
        dialogue: null,
        objectAction: null,
        conversationOpen: false,
      });
    }

    const dialogue = ask(npcId, this.dialogueContext(input, candidate.npc!));
    if (dialogue.ended) this.active = null;

    return freeze({
      status: "ok",
      reason: null,
      target: this.describe(candidate, input),
      dialogue,
      objectAction: null,
      conversationOpen: this.active !== null,
    });
  }

  // -------------------------------------------------------------------------
  // Availability
  // -------------------------------------------------------------------------

  private describe(
    candidate: Candidate,
    input: InteractionInput,
  ): InteractionTarget {
    const reason = this.blockReason(candidate, input);
    return Object.freeze({
      kind: candidate.kind,
      id: candidate.id,
      label: candidate.label,
      distance: candidate.distance,
      range: candidate.range,
      available: reason === null,
      reason,
    });
  }

  private blockReason(
    candidate: Candidate,
    input: InteractionInput,
  ): InteractionBlockReason | null {
    if (candidate.distance > candidate.range) return "out-of-range";
    if (this.active !== null) return "already-interacting";
    if (candidate.npc?.activity === "sleep") return "asleep";
    if (!candidate.conditions.every((c) => this.check(c, candidate, input))) {
      return "conditions";
    }
    return null;
  }

  /** Every registered NPC present in the input, and every object, with distances. */
  private candidates(input: InteractionInput): Candidate[] {
    const found: Candidate[] = [];

    for (const npc of input.npcs) {
      const entry = this.npcs.get(npc.npcId);
      if (!entry) continue;
      found.push({
        kind: "npc",
        id: npc.npcId,
        label: entry.name,
        distance: distance(input.player, npc.location),
        range: entry.range,
        npc,
        conditions: entry.conditions,
      });
    }
    for (const object of this.objects.values()) {
      found.push({
        kind: "object",
        id: object.id,
        label: object.label,
        distance: distance(input.player, object.position),
        range: object.range!,
        npc: null,
        conditions: object.conditions ?? [],
      });
    }

    return found.sort(
      (a, b) =>
        a.distance - b.distance ||
        (a.kind === b.kind ? 0 : a.kind === "npc" ? -1 : 1) ||
        compareText(a.id, b.id),
    );
  }

  // -------------------------------------------------------------------------
  // Conditions
  // -------------------------------------------------------------------------

  private check(
    condition: InteractionCondition,
    candidate: Candidate,
    input: InteractionInput,
  ): boolean {
    const npc = candidate.npc;
    const src = this.sources;

    switch (condition.type) {
      case "activity":
        return npc !== null && condition.is.includes(npc.activity);
      case "location":
        return (
          npc !== null && condition.placeIds.includes(npc.location.placeId)
        );
      case "need":
        return (
          npc !== null &&
          src.needs.hasNpc(npc.npcId) &&
          inRange(
            src.needs.getNeeds(npc.npcId)[condition.need],
            condition.min,
            condition.max,
          )
        );
      case "relationship":
        return (
          npc !== null &&
          src.relationships.hasNpc(npc.npcId) &&
          inRange(
            src.relationships.getRelationship(npc.npcId, PLAYER_ID)[
              condition.stat
            ],
            condition.min,
            condition.max,
          )
        );
      case "memory": {
        if (npc === null || !src.memory.hasNpc(npc.npcId)) return false;
        const text = condition.textIncludes?.toLowerCase();
        const matches = src.memory
          .getMemories(npc.npcId, {
            category: condition.category,
            participantId: condition.participant,
            minImportance: condition.minImportance,
          })
          .filter(
            (m) =>
              text === undefined || m.description.toLowerCase().includes(text),
          );
        return matches.length >= (condition.count ?? 1);
      }
      case "quest": {
        if (!src.quests.hasQuest(condition.questId)) return false;
        return condition.is.includes(
          src.quests.getQuest(condition.questId).state,
        );
      }
      case "objective": {
        if (!src.quests.hasQuest(condition.questId)) return false;
        const objective = src.quests
          .getQuest(condition.questId)
          .objectives.find((o) => o.id === condition.objectiveId);
        return (
          objective !== undefined &&
          objective.completed === (condition.complete ?? true)
        );
      }
      case "flag": {
        const flags = src.quests.getStoryFlags();
        return (
          Object.prototype.hasOwnProperty.call(flags, condition.key) &&
          flags[condition.key] === (condition.equals ?? true)
        );
      }
      case "time": {
        const hour = ((input.nowGameHours % 24) + 24) % 24;
        return condition.from <= condition.to
          ? hour >= condition.from && hour < condition.to
          : hour >= condition.from || hour < condition.to;
      }
      case "not":
        return !this.check(condition.condition, candidate, input);
      case "all":
        return condition.conditions.every((c) =>
          this.check(c, candidate, input),
        );
      case "any":
        return condition.conditions.some((c) =>
          this.check(c, candidate, input),
        );
      case "custom": {
        const rule = this.customRules.get(condition.id);
        return rule
          ? rule({
              targetId: candidate.id,
              input,
              params: condition.params ?? {},
            }) === true
          : false;
      }
      default:
        return false; // unknown condition type: fail closed
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private dialogueContext(
    input: InteractionInput,
    npc: NearbyNpc,
  ): DialogueContext {
    return {
      speakerId: PLAYER_ID,
      speakerName: input.playerName,
      nowGameHours: input.nowGameHours,
      activity: npc.activity,
      placeId: npc.location.placeId,
      storyFlags: this.sources.quests.getStoryFlags(),
    };
  }

  private open(): boolean {
    return this.active !== null;
  }

  /** A target description for an NPC that was not evaluated (no distance). */
  private closedTarget(npcId: NpcId): InteractionTarget | null {
    const entry = this.npcs.get(npcId);
    if (!entry) return null;
    return Object.freeze({
      kind: "npc",
      id: npcId,
      label: entry.name,
      distance: null,
      range: entry.range,
      available: false,
      reason: null,
    });
  }

  private requireFreeId(id: string): void {
    if (typeof id !== "string" || id.trim() === "") {
      throw new Error("InteractionSystem: id must not be empty.");
    }
    if (this.npcs.has(id) || this.objects.has(id)) {
      throw new Error(`InteractionSystem: "${id}" is already registered.`);
    }
  }

  private requireInput(input: InteractionInput): void {
    if (!Number.isFinite(input.nowGameHours)) {
      throw new Error(
        "InteractionSystem: nowGameHours must be a finite number.",
      );
    }
    InteractionSystem.requirePoint(input.player, "player position");

    const seen = new Set<string>();
    for (const npc of input.npcs) {
      InteractionSystem.requirePoint(
        npc.location,
        `NPC "${npc.npcId}" position`,
      );
      if (seen.has(npc.npcId)) {
        throw new Error(
          `InteractionSystem: NPC "${npc.npcId}" is listed twice.`,
        );
      }
      seen.add(npc.npcId);
    }
  }

  private static requirePoint(point: Point, what: string): void {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new Error(`InteractionSystem: ${what} must be finite numbers.`);
    }
  }

  private static requireRange(range: number): void {
    if (!Number.isFinite(range) || range <= 0) {
      throw new Error(
        "InteractionSystem: range must be a positive finite number.",
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Small pure functions
// ---------------------------------------------------------------------------

function unavailable(
  reason: InteractionBlockReason,
  target: InteractionTarget | null,
  conversationOpen: boolean,
): InteractionResult {
  return freeze({
    status: "unavailable",
    reason,
    target,
    dialogue: null,
    objectAction: null,
    conversationOpen,
  });
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function inRange(value: number, min?: number, max?: number): boolean {
  return (
    (min === undefined || value >= min) && (max === undefined || value <= max)
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Freezes the result's own objects (the dialogue inside is already frozen). */
function freeze(result: InteractionResult): InteractionResult {
  return Object.freeze({
    ...result,
    objectAction: result.objectAction ? deepFreeze(result.objectAction) : null,
  });
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
