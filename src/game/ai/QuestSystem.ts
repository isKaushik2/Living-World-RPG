import type {
  ObjectiveId,
  QuestCondition,
  QuestContext,
  QuestDefinition,
  QuestEffect,
  QuestEvent,
  QuestId,
  QuestOutcome,
  QuestSnapshot,
  QuestState,
  QuestUpdate,
} from "../data/questTypes";
import type { DialogueFlagValue } from "../data/dialogueTypes";
import { MEMORY_CATEGORIES } from "../data/memoryLimits";
import { RELATIONSHIP_STATS } from "../data/relationshipRates";
import type { NpcId } from "../data/npcTypes";
import type { MemorySystem } from "./MemorySystem";
import { PLAYER_ID } from "./RelationshipSystem";
import type { RelationshipSystem } from "./RelationshipSystem";

/**
 * Tracks the player's quests: what each one needs, where it stands, which
 * story flags are set, and who knows what about them.
 *
 * What it is:
 *  - Separate from NPCs. Quest definitions are plain data (data/quests/);
 *    nothing is stored in an NPC profile or NpcState. It only READS
 *    RelationshipSystem and MemorySystem (to check conditions).
 *  - Deterministic. No randomness and no clock: time arrives as
 *    `nowGameHours`. The same calls in the same order always give the same
 *    state, events and effects.
 *  - A state machine with no way out of a finished quest:
 *
 *        locked --(prerequisites pass)--> available --start--> active
 *        active --complete--> completed        active --fail--> failed
 *
 *    Anything else (starting twice, completing twice, progressing an
 *    inactive quest...) throws. Unlocking is automatic after every change
 *    and in refresh(); once unlocked a quest stays unlocked.
 *  - Honest about knowledge. Each quest lists its facts and who knows them
 *    at the start. An NPC knows a fact only if it was listed or a
 *    `revealFact` effect told it, and conditions can test that.
 *  - Output only. Every call returns a frozen QuestUpdate: `events` (what
 *    happened) and `effects` (what other systems may apply: relationship
 *    changes, memories, rewards, DialogueSystem knowledge...). The system
 *    changes only its OWN state (quests, story flags, quest knowledge).
 *
 * Story flags: the system owns them. Pass getStoryFlags() to DialogueSystem
 * as `storyFlags`.
 *
 * Example:
 *
 *   const quests = new QuestSystem({ relationships, memory }, [theForgottenRecord]);
 *   quests.refresh({ nowGameHours });                       // unlocks it once Rowan trusts you
 *   quests.startQuest("the-forgotten-record", { nowGameHours });
 *   quests.progressObjective("the-forgotten-record", "ask-rowan", { nowGameHours });
 *   const done = quests.completeQuest("the-forgotten-record", { nowGameHours });
 *   // apply done.effects to the other systems...
 */

/** The systems QuestSystem reads from (read-only methods only). */
export interface QuestSources {
  relationships: Pick<RelationshipSystem, "hasNpc" | "getRelationship">;
  memory: Pick<MemorySystem, "hasNpc" | "getMemories">;
}

/** What a `custom` condition rule receives. Must be pure. */
export interface CustomQuestConditionCheck {
  questId: QuestId;
  context: QuestContext;
  params: Readonly<Record<string, DialogueFlagValue>>;
}
export type CustomQuestConditionRule = (
  check: CustomQuestConditionCheck,
) => boolean;

interface QuestRecord {
  readonly def: QuestDefinition;
  state: QuestState;
  startedAt: number | null;
  endedAt: number | null;
  outcomeId: string | null;
  progress: Map<ObjectiveId, number>;
  decisions: Map<string, string>;
}

/** Collects what one call did. */
interface Draft {
  events: QuestEvent[];
  effects: QuestEffect[];
}

export class QuestSystem {
  private readonly quests = new Map<QuestId, QuestRecord>();
  /** Registration order, so every loop is deterministic. */
  private readonly order: QuestId[] = [];
  private readonly flags = new Map<string, DialogueFlagValue>();
  /** fact id -> NPCs that know it. */
  private readonly knowledge = new Map<string, Set<NpcId>>();
  /** fact id -> the quest that owns it. */
  private readonly factOwner = new Map<string, QuestId>();
  private readonly customRules = new Map<string, CustomQuestConditionRule>();

  constructor(
    private readonly sources: QuestSources,
    definitions: readonly QuestDefinition[] = [],
  ) {
    for (const definition of definitions) this.registerQuest(definition);
  }

  // -------------------------------------------------------------------------
  // Registering
  // -------------------------------------------------------------------------

  /**
   * Adds a quest (COPIED, so later edits to the object change nothing). It
   * starts "locked"; it unlocks on the next refresh() or state change.
   *
   * @throws If the id or a fact id is already used, ids inside the quest are
   *         empty or duplicated, a reference points at something missing,
   *         a target is not a whole number >= 1, or there is no "completed" outcome.
   */
  registerQuest(definition: QuestDefinition): void {
    const def = structuredClone(definition);
    this.validate(def);

    this.quests.set(def.id, {
      def,
      state: "locked",
      startedAt: null,
      endedAt: null,
      outcomeId: null,
      progress: new Map(def.objectives.map((o) => [o.id, 0])),
      decisions: new Map(),
    });
    this.order.push(def.id);

    for (const fact of def.knowledge ?? []) {
      this.factOwner.set(fact.id, def.id);
      this.knowledge.set(fact.id, new Set(fact.knownBy));
    }
  }

  hasQuest(questId: QuestId): boolean {
    return this.quests.has(questId);
  }

  /**
   * Adds a rule for `custom` conditions (e.g. "it is raining"). Rules must be
   * pure. An unregistered id counts as "not met".
   */
  registerCondition(id: string, rule: CustomQuestConditionRule): void {
    if (id.trim() === "") {
      throw new Error("QuestSystem: condition id must not be empty.");
    }
    if (this.customRules.has(id)) {
      throw new Error(`QuestSystem: condition "${id}" is already registered.`);
    }
    this.customRules.set(id, rule);
  }

  // -------------------------------------------------------------------------
  // Changing quests
  // -------------------------------------------------------------------------

  /**
   * Unlocks quests whose prerequisites now pass and fails active quests whose
   * `failConditions` now pass. Call it when something outside the quests
   * changed (a relationship, a memory, a flag). Every other method already
   * does this after its own change.
   */
  refresh(context: QuestContext): QuestUpdate {
    this.requireContext(context);
    const draft = newDraft();

    for (const questId of this.order) {
      const record = this.quests.get(questId)!;
      if (record.state !== "active") continue;
      const triggers = record.def.failConditions ?? [];
      if (triggers.length === 0 || !this.allPass(triggers, questId, context))
        continue;

      const outcome = this.candidates(record, "failed", context)[0] ?? null;
      this.finish(record, "failed", outcome, context, draft);
    }

    this.unlockPass(context, draft);
    return toUpdate(null, draft);
  }

  /**
   * Starts an available quest.
   * @throws If the quest is unknown or is not "available".
   */
  startQuest(questId: QuestId, context: QuestContext): QuestUpdate {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    this.requireState(record, "available", "start");

    const draft = newDraft();
    record.state = "active";
    record.startedAt = context.nowGameHours;
    draft.events.push({
      type: "questStarted",
      questId,
      gameTime: context.nowGameHours,
    });
    this.applyEffects(record.def.startEffects, questId, context, draft);

    this.unlockPass(context, draft);
    return toUpdate(questId, draft);
  }

  /**
   * Moves an objective forward by `amount` (default 1), up to its target.
   * @throws If the quest is not active, the objective is unknown or already
   *         complete, an objective it `requires` is not complete, its
   *         conditions do not pass, or `amount` is not a positive finite number.
   */
  progressObjective(
    questId: QuestId,
    objectiveId: ObjectiveId,
    context: QuestContext,
    amount = 1,
  ): QuestUpdate {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    this.requireState(record, "active", "progress an objective of");

    const objective = record.def.objectives.find((o) => o.id === objectiveId);
    if (!objective) {
      throw new Error(
        `QuestSystem: quest "${questId}" has no objective "${objectiveId}".`,
      );
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("QuestSystem: amount must be a positive finite number.");
    }
    if (this.isObjectiveComplete(record, objectiveId)) {
      throw new Error(
        `QuestSystem: objective "${objectiveId}" of "${questId}" is already complete.`,
      );
    }
    for (const required of objective.requires ?? []) {
      if (!this.isObjectiveComplete(record, required)) {
        throw new Error(
          `QuestSystem: objective "${objectiveId}" needs "${required}" first.`,
        );
      }
    }
    if (!this.allPass(objective.conditions, questId, context)) {
      throw new Error(
        `QuestSystem: conditions for objective "${objectiveId}" of "${questId}" are not met.`,
      );
    }

    const draft = newDraft();
    const target = objective.target ?? 1;
    const progress = Math.min(
      target,
      (record.progress.get(objectiveId) ?? 0) + amount,
    );
    record.progress.set(objectiveId, progress);

    draft.events.push({
      type: "objectiveProgressed",
      questId,
      objectiveId,
      progress,
      target,
      gameTime: context.nowGameHours,
    });
    if (progress >= target) {
      draft.events.push({
        type: "objectiveCompleted",
        questId,
        objectiveId,
        gameTime: context.nowGameHours,
      });
      this.applyEffects(objective.effects, questId, context, draft);
    }

    this.unlockPass(context, draft);
    return toUpdate(questId, draft);
  }

  /**
   * Records the player's choice on a decision. Each decision is made once.
   * @throws If the quest is not active, the decision or choice is unknown,
   *         the decision was already made, or its / the choice's conditions fail.
   */
  decide(
    questId: QuestId,
    decisionId: string,
    choiceId: string,
    context: QuestContext,
  ): QuestUpdate {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    this.requireState(record, "active", "make a decision in");

    const decision = (record.def.decisions ?? []).find(
      (d) => d.id === decisionId,
    );
    if (!decision) {
      throw new Error(
        `QuestSystem: quest "${questId}" has no decision "${decisionId}".`,
      );
    }
    const choice = decision.choices.find((c) => c.id === choiceId);
    if (!choice) {
      throw new Error(
        `QuestSystem: decision "${decisionId}" has no choice "${choiceId}".`,
      );
    }
    if (record.decisions.has(decisionId)) {
      throw new Error(
        `QuestSystem: decision "${decisionId}" of "${questId}" was already made.`,
      );
    }
    if (
      !this.allPass(decision.conditions, questId, context) ||
      !this.allPass(choice.conditions, questId, context)
    ) {
      throw new Error(
        `QuestSystem: decision "${decisionId}" of "${questId}" is not available.`,
      );
    }

    const draft = newDraft();
    record.decisions.set(decisionId, choiceId);
    draft.events.push({
      type: "decisionMade",
      questId,
      decisionId,
      choiceId,
      gameTime: context.nowGameHours,
    });
    this.applyEffects(choice.effects, questId, context, draft);

    this.unlockPass(context, draft);
    return toUpdate(questId, draft);
  }

  /**
   * Finishes an active quest with a "completed" outcome. With no `outcomeId`
   * the best outcome that fits wins (highest priority, then definition
   * order), so the player's decisions and the world's conditions pick the ending.
   *
   * @throws If the quest is not active (so it can never complete twice), the
   *         outcome is unknown, not a "completed" one, or its conditions /
   *         required objectives are not met, or no outcome fits.
   */
  completeQuest(
    questId: QuestId,
    context: QuestContext,
    outcomeId?: string,
  ): QuestUpdate {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    this.requireState(record, "active", "complete");

    const outcome = this.chooseOutcome(record, "completed", context, outcomeId);
    if (!outcome) {
      throw new Error(
        `QuestSystem: no outcome of "${questId}" can complete it right now.`,
      );
    }

    const draft = newDraft();
    this.finish(record, "completed", outcome, context, draft);
    this.unlockPass(context, draft);
    return toUpdate(questId, draft);
  }

  /**
   * Fails an active quest, with a "failed" outcome if one fits (or the one
   * named). A quest with no fitting failed outcome still fails, with none.
   *
   * @throws If the quest is not active, or the named outcome is unknown,
   *         not a "failed" one, or its conditions are not met.
   */
  failQuest(
    questId: QuestId,
    context: QuestContext,
    outcomeId?: string,
  ): QuestUpdate {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    this.requireState(record, "active", "fail");

    const outcome =
      outcomeId === undefined
        ? (this.candidates(record, "failed", context)[0] ?? null)
        : this.chooseOutcome(record, "failed", context, outcomeId);

    const draft = newDraft();
    this.finish(record, "failed", outcome, context, draft);
    this.unlockPass(context, draft);
    return toUpdate(questId, draft);
  }

  // -------------------------------------------------------------------------
  // Story flags
  // -------------------------------------------------------------------------

  /** A copy of every story flag. Give it to DialogueSystem as `storyFlags`. */
  getStoryFlags(): Readonly<Record<string, DialogueFlagValue>> {
    return Object.freeze(Object.fromEntries(this.flags));
  }

  /**
   * Sets a flag from outside the quests (e.g. the world: "well-repaired"),
   * then unlocks anything that now qualifies.
   */
  setStoryFlag(
    key: string,
    value: DialogueFlagValue,
    context: QuestContext,
  ): QuestUpdate {
    this.requireContext(context);
    if (key.trim() === "") {
      throw new Error("QuestSystem: flag key must not be empty.");
    }
    const draft = newDraft();
    this.flags.set(key, value);
    draft.events.push({
      type: "flagSet",
      questId: null,
      key,
      value,
      gameTime: context.nowGameHours,
    });
    this.unlockPass(context, draft);
    return toUpdate(null, draft);
  }

  // -------------------------------------------------------------------------
  // Knowledge
  // -------------------------------------------------------------------------

  /** Does this NPC know this quest fact? Unknown facts are known by nobody. */
  knows(npcId: NpcId, factId: string): boolean {
    return this.knowledge.get(factId)?.has(npcId) ?? false;
  }

  /** Quest fact ids this NPC knows, sorted. */
  getKnownFacts(npcId: NpcId): string[] {
    const facts: string[] = [];
    for (const [factId, npcs] of this.knowledge) {
      if (npcs.has(npcId)) facts.push(factId);
    }
    return facts.sort(compareText);
  }

  // -------------------------------------------------------------------------
  // Reading (always frozen copies)
  // -------------------------------------------------------------------------

  getQuest(questId: QuestId): QuestSnapshot {
    return this.snapshot(this.requireRecord(questId));
  }

  /** Every quest, in registration order. */
  getAllQuests(): QuestSnapshot[] {
    return this.order.map((id) => this.snapshot(this.quests.get(id)!));
  }

  getQuestsByState(state: QuestState): QuestSnapshot[] {
    return this.getAllQuests().filter((quest) => quest.state === state);
  }

  /**
   * Which "completed" outcomes could finish the quest right now (conditions
   * and required objectives pass), best first. Empty unless the quest is active.
   */
  getAvailableOutcomes(questId: QuestId, context: QuestContext): string[] {
    this.requireContext(context);
    const record = this.requireRecord(questId);
    if (record.state !== "active") return [];
    return this.candidates(record, "completed", context).map((o) => o.id);
  }

  // -------------------------------------------------------------------------
  // Outcomes and effects
  // -------------------------------------------------------------------------

  private chooseOutcome(
    record: QuestRecord,
    result: "completed" | "failed",
    context: QuestContext,
    outcomeId: string | undefined,
  ): QuestOutcome | null {
    if (outcomeId === undefined)
      return this.candidates(record, result, context)[0] ?? null;

    const outcome = record.def.outcomes.find((o) => o.id === outcomeId);
    if (!outcome) {
      throw new Error(
        `QuestSystem: quest "${record.def.id}" has no outcome "${outcomeId}".`,
      );
    }
    if (outcome.result !== result) {
      throw new Error(
        `QuestSystem: outcome "${outcomeId}" is a "${outcome.result}" outcome, not "${result}".`,
      );
    }
    if (!this.outcomeFits(record, outcome, context)) {
      throw new Error(
        `QuestSystem: outcome "${outcomeId}" does not fit right now.`,
      );
    }
    return outcome;
  }

  /** Outcomes of `result` that fit now: highest priority first, then definition order. */
  private candidates(
    record: QuestRecord,
    result: "completed" | "failed",
    context: QuestContext,
  ): QuestOutcome[] {
    return record.def.outcomes
      .map((outcome, index) => ({ outcome, index }))
      .filter(
        ({ outcome }) =>
          outcome.result === result &&
          this.outcomeFits(record, outcome, context),
      )
      .sort(
        (a, b) =>
          (b.outcome.priority ?? 0) - (a.outcome.priority ?? 0) ||
          a.index - b.index,
      )
      .map(({ outcome }) => outcome);
  }

  private outcomeFits(
    record: QuestRecord,
    outcome: QuestOutcome,
    context: QuestContext,
  ): boolean {
    return (
      this.requiredObjectives(record, outcome).every((id) =>
        this.isObjectiveComplete(record, id),
      ) && this.allPass(outcome.conditions, record.def.id, context)
    );
  }

  private requiredObjectives(
    record: QuestRecord,
    outcome: QuestOutcome,
  ): ObjectiveId[] {
    if (outcome.requiredObjectives) return [...outcome.requiredObjectives];
    return outcome.result === "completed"
      ? record.def.objectives.filter((o) => !o.optional).map((o) => o.id)
      : [];
  }

  private finish(
    record: QuestRecord,
    result: "completed" | "failed",
    outcome: QuestOutcome | null,
    context: QuestContext,
    draft: Draft,
  ): void {
    const questId = record.def.id;
    record.state = result;
    record.endedAt = context.nowGameHours;
    record.outcomeId = outcome?.id ?? null;

    this.applyEffects(outcome?.effects, questId, context, draft);

    draft.events.push(
      result === "completed"
        ? {
            type: "questCompleted",
            questId,
            outcomeId: outcome!.id,
            gameTime: context.nowGameHours,
          }
        : {
            type: "questFailed",
            questId,
            outcomeId: outcome?.id ?? null,
            gameTime: context.nowGameHours,
          },
    );
  }

  private applyEffects(
    effects: readonly QuestEffect[] | undefined,
    questId: QuestId,
    context: QuestContext,
    draft: Draft,
  ): void {
    const gameTime = context.nowGameHours;

    for (const effect of effects ?? []) {
      switch (effect.type) {
        case "setFlag":
          this.flags.set(effect.key, effect.value);
          draft.events.push({
            type: "flagSet",
            questId,
            key: effect.key,
            value: effect.value,
            gameTime,
          });
          break;

        case "revealFact": {
          const knownBy = this.knowledge.get(effect.factId)!;
          if (knownBy.has(effect.npcId)) break; // already knew: nothing new
          knownBy.add(effect.npcId);
          draft.events.push({
            type: "knowledgeRevealed",
            questId,
            npcId: effect.npcId,
            factId: effect.factId,
            gameTime,
          });
          draft.effects.push({
            type: "grantKnowledge",
            npcId: effect.npcId,
            factId: effect.factId,
          });
          break;
        }

        case "remember":
          draft.effects.push({
            ...structuredClone(effect),
            gameTime: effect.gameTime ?? gameTime,
          });
          break;

        default:
          draft.effects.push(structuredClone(effect));
      }
    }
  }

  // -------------------------------------------------------------------------
  // Unlocking
  // -------------------------------------------------------------------------

  /** Unlocks every locked quest whose prerequisites pass, until nothing changes. */
  private unlockPass(context: QuestContext, draft: Draft): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const questId of this.order) {
        const record = this.quests.get(questId)!;
        if (record.state !== "locked") continue;
        if (!this.allPass(record.def.prerequisites, questId, context)) continue;

        record.state = "available";
        draft.events.push({
          type: "questUnlocked",
          questId,
          gameTime: context.nowGameHours,
        });
        changed = true;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Conditions
  // -------------------------------------------------------------------------

  private allPass(
    conditions: readonly QuestCondition[] | undefined,
    selfId: QuestId,
    context: QuestContext,
  ): boolean {
    return (conditions ?? []).every((c) => this.check(c, selfId, context));
  }

  private check(
    condition: QuestCondition,
    selfId: QuestId,
    context: QuestContext,
  ): boolean {
    switch (condition.type) {
      case "relationship": {
        if (!this.sources.relationships.hasNpc(condition.npcId)) return false;
        const value = this.sources.relationships.getRelationship(
          condition.npcId,
          PLAYER_ID,
        )[condition.stat];
        return inRange(value, condition.min, condition.max);
      }
      case "flag": {
        const has = this.flags.has(condition.key);
        return (
          has && this.flags.get(condition.key) === (condition.equals ?? true)
        );
      }
      case "quest": {
        const state = this.quests.get(condition.questId)?.state;
        return state !== undefined && condition.is.includes(state);
      }
      case "objective": {
        const record = this.quests.get(condition.questId ?? selfId);
        if (!record || !record.progress.has(condition.objectiveId))
          return false;
        return (
          this.isObjectiveComplete(record, condition.objectiveId) ===
          (condition.complete ?? true)
        );
      }
      case "decision":
        return (
          this.quests
            .get(condition.questId ?? selfId)
            ?.decisions.get(condition.decisionId) === condition.choiceId
        );
      case "memory": {
        if (!this.sources.memory.hasNpc(condition.npcId)) return false;
        const text = condition.textIncludes?.toLowerCase();
        const matches = this.sources.memory
          .getMemories(condition.npcId, {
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
      case "knows":
        return this.knows(condition.npcId, condition.factId);
      case "not":
        return !this.check(condition.condition, selfId, context);
      case "all":
        return condition.conditions.every((c) =>
          this.check(c, selfId, context),
        );
      case "any":
        return condition.conditions.some((c) => this.check(c, selfId, context));
      case "custom": {
        const rule = this.customRules.get(condition.id);
        return rule
          ? rule({
              questId: selfId,
              context,
              params: condition.params ?? {},
            }) === true
          : false;
      }
      default:
        return false; // unknown condition type: fail closed
    }
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  private snapshot(record: QuestRecord): QuestSnapshot {
    const { def } = record;
    return deepFreeze({
      id: def.id,
      title: def.title,
      state: record.state,
      startedAtGameHours: record.startedAt,
      endedAtGameHours: record.endedAt,
      outcomeId: record.outcomeId,
      objectives: def.objectives.map((objective) => {
        const target = objective.target ?? 1;
        const progress = record.progress.get(objective.id) ?? 0;
        return {
          id: objective.id,
          description: objective.description,
          progress,
          target,
          completed: progress >= target,
          optional: objective.optional ?? false,
        };
      }),
      decisions: Object.fromEntries(record.decisions),
      readyToComplete:
        record.state === "active" &&
        def.outcomes.some(
          (outcome) =>
            outcome.result === "completed" &&
            this.requiredObjectives(record, outcome).every((id) =>
              this.isObjectiveComplete(record, id),
            ),
        ),
    });
  }

  private isObjectiveComplete(
    record: QuestRecord,
    objectiveId: ObjectiveId,
  ): boolean {
    const objective = record.def.objectives.find((o) => o.id === objectiveId);
    return (
      objective !== undefined &&
      (record.progress.get(objectiveId) ?? 0) >= (objective.target ?? 1)
    );
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  private validate(def: QuestDefinition): void {
    const fail = (message: string): never => {
      throw new Error(`QuestSystem: quest "${def.id}": ${message}`);
    };
    const unique = (what: string, ids: readonly string[]): Set<string> => {
      const seen = new Set<string>();
      for (const id of ids) {
        if (typeof id !== "string" || id.trim() === "" || seen.has(id)) {
          fail(`empty or duplicate ${what} id "${id}".`);
        }
        seen.add(id);
      }
      return seen;
    };

    if (typeof def.id !== "string" || def.id.trim() === "") {
      throw new Error("QuestSystem: quest id must not be empty.");
    }
    if (this.quests.has(def.id)) {
      throw new Error(`QuestSystem: quest "${def.id}" is already registered.`);
    }

    const objectiveIds = unique(
      "objective",
      def.objectives.map((o) => o.id),
    );
    unique(
      "decision",
      (def.decisions ?? []).map((d) => d.id),
    );
    unique(
      "outcome",
      def.outcomes.map((o) => o.id),
    );
    const factIds = unique(
      "fact",
      (def.knowledge ?? []).map((f) => f.id),
    );
    for (const factId of factIds) {
      if (this.factOwner.has(factId)) {
        fail(
          `fact "${factId}" already belongs to quest "${this.factOwner.get(factId)}".`,
        );
      }
    }

    if (!def.outcomes.some((o) => o.result === "completed")) {
      fail('needs at least one "completed" outcome.');
    }

    const checkEffects = (
      where: string,
      effects: readonly QuestEffect[] | undefined,
    ) => {
      for (const effect of effects ?? []) {
        if (effect.type === "revealFact" && !factIds.has(effect.factId)) {
          fail(`${where} reveals unknown fact "${effect.factId}".`);
        }
        if (
          effect.type === "remember" &&
          !MEMORY_CATEGORIES.includes(effect.category)
        ) {
          fail(
            `${where} has unknown memory category "${String(effect.category)}".`,
          );
        }
      }
    };
    const checkConditions = (
      where: string,
      conditions: readonly QuestCondition[] | undefined,
    ) => {
      for (const condition of conditions ?? []) {
        if (
          condition.type === "relationship" &&
          !RELATIONSHIP_STATS.includes(condition.stat)
        ) {
          fail(
            `${where} has unknown relationship stat "${String(condition.stat)}".`,
          );
        }
        if (condition.type === "all" || condition.type === "any") {
          checkConditions(where, condition.conditions);
        }
        if (condition.type === "not")
          checkConditions(where, [condition.condition]);
        if (
          (condition.type === "objective" || condition.type === "decision") &&
          condition.questId === undefined
        ) {
          if (
            condition.type === "objective" &&
            !objectiveIds.has(condition.objectiveId)
          ) {
            fail(
              `${where} refers to unknown objective "${condition.objectiveId}".`,
            );
          }
          if (
            condition.type === "decision" &&
            !(def.decisions ?? []).some(
              (d) =>
                d.id === condition.decisionId &&
                d.choices.some((c) => c.id === condition.choiceId),
            )
          ) {
            fail(
              `${where} refers to unknown decision "${condition.decisionId}/${condition.choiceId}".`,
            );
          }
        }
      }
    };

    checkConditions("prerequisites", def.prerequisites);
    checkConditions("failConditions", def.failConditions);
    checkEffects("startEffects", def.startEffects);

    for (const objective of def.objectives) {
      const where = `objective "${objective.id}"`;
      const target = objective.target ?? 1;
      if (!Number.isInteger(target) || target < 1) {
        fail(`${where} target must be a whole number >= 1.`);
      }
      for (const required of objective.requires ?? []) {
        if (!objectiveIds.has(required) || required === objective.id) {
          fail(`${where} requires unknown objective "${required}".`);
        }
      }
      checkConditions(where, objective.conditions);
      checkEffects(where, objective.effects);
    }

    for (const decision of def.decisions ?? []) {
      const where = `decision "${decision.id}"`;
      if (decision.choices.length === 0) fail(`${where} has no choices.`);
      unique(
        `${where} choice`,
        decision.choices.map((c) => c.id),
      );
      checkConditions(where, decision.conditions);
      for (const choice of decision.choices) {
        checkConditions(`${where} choice "${choice.id}"`, choice.conditions);
        checkEffects(`${where} choice "${choice.id}"`, choice.effects);
      }
    }

    for (const outcome of def.outcomes) {
      const where = `outcome "${outcome.id}"`;
      if (outcome.result !== "completed" && outcome.result !== "failed") {
        fail(`${where} has unknown result "${String(outcome.result)}".`);
      }
      for (const required of outcome.requiredObjectives ?? []) {
        if (!objectiveIds.has(required)) {
          fail(`${where} requires unknown objective "${required}".`);
        }
      }
      checkConditions(where, outcome.conditions);
      checkEffects(where, outcome.effects);
    }
  }

  private requireRecord(questId: QuestId): QuestRecord {
    const record = this.quests.get(questId);
    if (!record)
      throw new Error(`QuestSystem: quest "${questId}" is not registered.`);
    return record;
  }

  private requireState(
    record: QuestRecord,
    needed: QuestState,
    action: string,
  ): void {
    if (record.state !== needed) {
      throw new Error(
        `QuestSystem: cannot ${action} quest "${record.def.id}": it is ${record.state}, not ${needed}.`,
      );
    }
  }

  private requireContext(context: QuestContext): void {
    if (!Number.isFinite(context.nowGameHours)) {
      throw new Error("QuestSystem: nowGameHours must be a finite number.");
    }
  }
}

// ---------------------------------------------------------------------------
// Small pure functions
// ---------------------------------------------------------------------------

function newDraft(): Draft {
  return { events: [], effects: [] };
}

function toUpdate(questId: QuestId | null, draft: Draft): QuestUpdate {
  return deepFreeze({
    questId,
    events: draft.events,
    effects: draft.effects,
  });
}

function inRange(value: number, min?: number, max?: number): boolean {
  return (
    (min === undefined || value >= min) && (max === undefined || value <= max)
  );
}

/** Locale-independent string order. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
