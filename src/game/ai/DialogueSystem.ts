import {
  ABOUT_ATTITUDE_LINES,
  ABOUT_ONLY_HEARD_NOTE,
  ABOUT_TOPIC_PREFIX,
  ACTIVITY_ASIDES,
  ACTIVITY_PHRASES,
  ASLEEP_LINES,
  ATTITUDE_AFFINITY_WEIGHT,
  ATTITUDE_REMARKS,
  ATTITUDE_THRESHOLDS,
  BUILTIN_LABELS,
  DECLINE_LINES,
  FAMILIARITY_THRESHOLDS,
  FAREWELLS,
  GOODBYE_RESPONSE_ID,
  GOODBYE_RESPONSE_TEXT,
  GREETING_MEMORY_MIN_IMPORTANCE,
  GREETING_MEMORY_REMARKS,
  HOW_ARE_YOU_LINES,
  MAX_GREETING_ASIDES,
  MAX_MEMORIES_PER_TOPIC,
  MEMORY_RELEVANCE,
  NEED_ASIDES,
  NEED_MENTION_MAX,
  NEED_MENTION_MAX_RESERVED,
  NO_KNOWLEDGE_LINES,
  OPENINGS,
  RECOUNT_EXPERIENCED,
  RECOUNT_LEARNED,
  STYLE_THRESHOLDS,
  TOPIC_HOW_ARE_YOU,
  TOPIC_SHARED_MEMORIES,
  TOPIC_WHAT_DOING,
} from "../data/dialogueData";
import type {
  AttitudeBand,
  AuthoredLine,
  AuthoredResponse,
  DialogueCondition,
  DialogueContext,
  DialogueDeclineReason,
  DialogueEffect,
  DialogueFlagValue,
  DialogueLine,
  DialogueMeta,
  DialogueResponseOption,
  DialogueResult,
  DialogueStyle,
  DialogueTopic,
  DialogueTopicOption,
  FamiliarityBand,
  GreetingOverride,
  NpcDialogueData,
} from "../data/dialogueTypes";
import { NEED_TYPES } from "../data/needRates";
import type { RelationshipValues } from "../data/relationshipRates";
import type {
  NpcActivity,
  NpcData,
  NpcId,
  PersonalityTraits,
  PlaceId,
} from "../data/npcTypes";
import { VILLAGE_PLACES } from "../data/villagePlaces";
import type { Memory, MemorySystem } from "./MemorySystem";
import type { NeedsAssessment, NeedsSystem } from "./NeedsSystem";
import { PLAYER_ID } from "./RelationshipSystem";
import type { RelationshipSystem } from "./RelationshipSystem";

/**
 * Turns an NPC's personality, situation, relationships, memories and
 * knowledge into structured dialogue.
 *
 * What it is:
 *  - A pure reader. It reads RelationshipSystem, MemorySystem and
 *    NeedsSystem (only for the NPC being talked to) and returns frozen
 *    plain data. It never changes any of them. Anything the conversation
 *    could cause comes back as `effects` for the caller to apply or ignore.
 *  - Deterministic. There is no randomness and no clock. Wording variants
 *    are chosen by hashing the NPC, the speaker, the line and an optional
 *    `variationSeed`, so the same state always gives the same dialogue.
 *  - Isolated. Each NPC has its own authored topics and knowledge, and its
 *    memories are read by its own id only. Nothing an NPC does not know can
 *    come out of its mouth: authored topics need `requiresKnowledge` facts,
 *    and built-in topics are built only from that NPC's own memories and
 *    relationships.
 *
 * What it is not: it knows nothing about Phaser, quests or an LLM. Future
 * quests plug in through `storyFlags` (input), `custom` conditions and
 * effects, and grantKnowledge(). A future LLM can read the structured
 * result (style, meta, lines) and rewrite the lines; the options and
 * effects stay authoritative.
 *
 * Example:
 *
 *   const dialogue = new DialogueSystem({ relationships, memory, needs });
 *   dialogue.registerNpc(elderRowan, elderRowanDialogue);
 *   const ctx = { nowGameHours: clock.getTotalGameHours(), activity: "work", placeId: "village-square" };
 *   const hello = dialogue.startConversation("elder-rowan", ctx);
 *   const answer = dialogue.getTopic("elder-rowan", "village-history", ctx);
 */

/** The systems DialogueSystem reads from (read-only methods only). */
export interface DialogueSources {
  relationships: Pick<
    RelationshipSystem,
    "getRelationship" | "getRelationshipsOf"
  >;
  memory: Pick<MemorySystem, "getMemories">;
  needs: Pick<NeedsSystem, "getAssessment">;
}

export interface DialogueSystemOptions {
  /** Place id -> display name. Defaults to the village places. */
  placeNames?: Readonly<Record<PlaceId, string>>;
}

/** What a `custom` condition rule receives. Must be pure. */
export interface CustomConditionCheck {
  npcId: NpcId;
  speakerId: string;
  context: DialogueContext;
  params: Readonly<Record<string, DialogueFlagValue>>;
}
export type CustomConditionRule = (check: CustomConditionCheck) => boolean;

// ---------------------------------------------------------------------------
// Pure helpers (exported so tuning is easy to test)
// ---------------------------------------------------------------------------

/** How the NPC talks, from its personality scores. */
export function deriveDialogueStyle(traits: PersonalityTraits): DialogueStyle {
  const t = STYLE_THRESHOLDS;
  return Object.freeze({
    warmth:
      traits.agreeableness >= t.warmAgreeableness
        ? "warm"
        : traits.agreeableness <= t.bluntAgreeableness
          ? "blunt"
          : "neutral",
    verbosity:
      traits.extraversion >= t.chattyExtraversion
        ? "chatty"
        : traits.extraversion <= t.reservedExtraversion
          ? "reserved"
          : "balanced",
    mood: traits.neuroticism >= t.anxiousNeuroticism ? "anxious" : "calm",
  });
}

export function getFamiliarityBand(familiarity: number): FamiliarityBand {
  const t = FAMILIARITY_THRESHOLDS;
  if (familiarity >= t.close) return "close";
  if (familiarity >= t.familiar) return "familiar";
  if (familiarity >= t.acquaintance) return "acquaintance";
  return "stranger";
}

export function getAttitudeBand(
  values: Pick<RelationshipValues, "affinity" | "trust">,
): AttitudeBand {
  const score =
    values.affinity * ATTITUDE_AFFINITY_WEIGHT +
    values.trust * (1 - ATTITUDE_AFFINITY_WEIGHT);
  const t = ATTITUDE_THRESHOLDS;
  if (score < t.cold) return "cold";
  if (score < t.wary) return "wary";
  if (score > t.fond) return "fond";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

interface NpcDialogueRecord {
  name: string;
  style: DialogueStyle;
  traits: PersonalityTraits;
  /** Known fact ids: authored knowledge plus granted ones. */
  knowledge: Set<string>;
  topics: Map<string, DialogueTopic>;
  /** Authored topic ids in display order. */
  topicOrder: string[];
  overrides: GreetingOverride[];
}

/** Everything one call needs, gathered once. */
interface Situation {
  npcId: NpcId;
  record: NpcDialogueRecord;
  speakerId: string;
  speakerName: string;
  context: DialogueContext;
  relationship: RelationshipValues;
  familiarity: FamiliarityBand;
  attitude: AttitudeBand;
  needs: NeedsAssessment;
  /** Only this NPC's own memories, newest first. */
  memories: readonly Memory[];
  /** What other people this NPC has a relationship record with. */
  knownRelationships: ReadonlyMap<string, RelationshipValues>;
  hour: number;
}

/** Collects what a result used. */
interface Usage {
  memoryIds: Set<string>;
  factIds: Set<string>;
}

type TopicMemorySpec = NonNullable<DialogueTopic["memory"]>;

const BUILTIN_TOPIC_IDS: readonly string[] = [
  TOPIC_HOW_ARE_YOU,
  TOPIC_WHAT_DOING,
  TOPIC_SHARED_MEMORIES,
];
const LINE_PLACEHOLDERS = new Set([
  "name",
  "speaker",
  "place",
  "atPlace",
  "activity",
  "memory",
]);
const ACTIVITIES = Object.keys(ACTIVITY_PHRASES) as NpcActivity[];

export class DialogueSystem {
  private readonly records = new Map<NpcId, NpcDialogueRecord>();
  private readonly customRules = new Map<string, CustomConditionRule>();
  private readonly placeNames: Readonly<Record<PlaceId, string>>;

  constructor(
    private readonly sources: DialogueSources,
    options: DialogueSystemOptions = {},
  ) {
    this.placeNames =
      options.placeNames ??
      Object.fromEntries(VILLAGE_PLACES.map((place) => [place.id, place.name]));
  }

  // -------------------------------------------------------------------------
  // Registering
  // -------------------------------------------------------------------------

  /**
   * Starts dialogue for an NPC. Name and personality are COPIED from the
   * profile; the authored data is COPIED too, so later edits to the objects
   * passed in change nothing.
   *
   * @throws If the NPC is already registered, `dialogue.npcId` does not match,
   *         or the authored data is invalid (duplicate ids, reserved ids,
   *         unknown placeholders, a response pointing at a missing topic).
   */
  registerNpc(npc: NpcData, dialogue?: NpcDialogueData): void {
    const npcId = npc.profile.id;

    if (this.records.has(npcId)) {
      throw new Error(`DialogueSystem: "${npcId}" is already registered.`);
    }
    if (dialogue && dialogue.npcId !== npcId) {
      throw new Error(
        `DialogueSystem: dialogue for "${dialogue.npcId}" cannot be registered on "${npcId}".`,
      );
    }

    const copy = dialogue ? structuredClone(dialogue) : { npcId };
    const topics = new Map<string, DialogueTopic>();
    const knowledge = new Set<string>();

    for (const fact of copy.knowledge ?? []) {
      if (fact.id.trim() === "" || knowledge.has(fact.id)) {
        throw new Error(
          `DialogueSystem: "${npcId}" has an empty or duplicate fact id "${fact.id}".`,
        );
      }
      knowledge.add(fact.id);
    }

    for (const topic of copy.topics ?? []) {
      this.validateTopicShell(npcId, topic, topics);
      topics.set(topic.id, topic);
    }
    for (const topic of topics.values()) {
      this.validateTopicContent(npcId, topic, topics);
    }

    const overrideIds = new Set<string>();
    for (const override of copy.greetingOverrides ?? []) {
      if (overrideIds.has(override.id)) {
        throw new Error(
          `DialogueSystem: "${npcId}" has a duplicate greeting override "${override.id}".`,
        );
      }
      overrideIds.add(override.id);
      this.validateLines(npcId, `override "${override.id}"`, override.lines);
    }

    const topicOrder = [...topics.values()]
      .sort(
        (a, b) =>
          (b.priority ?? 0) - (a.priority ?? 0) || compareText(a.id, b.id),
      )
      .map((topic) => topic.id);
    const overrides = [...(copy.greetingOverrides ?? [])].sort(
      (a, b) =>
        (b.priority ?? 0) - (a.priority ?? 0) || compareText(a.id, b.id),
    );

    this.records.set(npcId, {
      name: npc.profile.name,
      style: deriveDialogueStyle(npc.profile.personality.traits),
      traits: { ...npc.profile.personality.traits },
      knowledge,
      topics,
      topicOrder,
      overrides,
    });
  }

  unregisterNpc(npcId: NpcId): boolean {
    return this.records.delete(npcId);
  }

  hasNpc(npcId: NpcId): boolean {
    return this.records.has(npcId);
  }

  /**
   * Adds a rule for `custom` conditions (e.g. a future quest stage).
   * Rules must be pure: same input, same answer. An unregistered id counts
   * as "not met".
   */
  registerCondition(id: string, rule: CustomConditionRule): void {
    if (id.trim() === "") {
      throw new Error("DialogueSystem: condition id must not be empty.");
    }
    if (this.customRules.has(id)) {
      throw new Error(
        `DialogueSystem: condition "${id}" is already registered.`,
      );
    }
    this.customRules.set(id, rule);
  }

  // -------------------------------------------------------------------------
  // Knowledge
  // -------------------------------------------------------------------------

  /**
   * Teaches ONE NPC a fact so its topics that need it open up. This changes
   * what the NPC can say, so the caller does it (for example when applying a
   * "grantKnowledge" effect). Returns false if it already knew it.
   */
  grantKnowledge(npcId: NpcId, factId: string): boolean {
    const record = this.requireRecord(npcId);
    if (factId.trim() === "") {
      throw new Error("DialogueSystem: fact id must not be empty.");
    }
    if (record.knowledge.has(factId)) return false;
    record.knowledge.add(factId);
    return true;
  }

  knows(npcId: NpcId, factId: string): boolean {
    return this.requireRecord(npcId).knowledge.has(factId);
  }

  // -------------------------------------------------------------------------
  // Talking
  // -------------------------------------------------------------------------

  /**
   * The NPC's greeting plus the topics the speaker can pick. The greeting
   * depends on familiarity and attitude, the NPC's style, what it is doing
   * and where, urgent needs, and a relevant memory of the speaker. An
   * authored greeting override replaces the generated one when it applies.
   * A sleeping NPC only mumbles and offers nothing.
   *
   * @throws If the NPC is not registered, the speaker is not known to the
   *         RelationshipSystem (or is the NPC itself), or the context is invalid.
   */
  startConversation(npcId: NpcId, context: DialogueContext): DialogueResult {
    const sit = this.situation(npcId, context);
    const usage = newUsage();

    if (context.activity === "sleep") return this.asleep(sit, usage);

    const override = sit.record.overrides.find((o) =>
      this.allPass(o.conditions, sit),
    );
    const lines = override
      ? this.renderAuthored(
          override.lines,
          `greeting:${override.id}`,
          sit,
          usage,
          null,
        )
      : [];
    const spoken =
      override && lines.length > 0 ? lines : this.generatedGreeting(sit, usage);

    return this.build(sit, usage, {
      topicId: null,
      lines: spoken,
      effects: [],
      responses: [this.goodbye()],
    });
  }

  /** Topics the speaker can ask about right now (hidden ones are left out). */
  getAvailableTopics(
    npcId: NpcId,
    context: DialogueContext,
  ): DialogueTopicOption[] {
    const sit = this.situation(npcId, context);
    return context.activity === "sleep" ? [] : this.availableTopics(sit);
  }

  /**
   * What the NPC says about a topic. If the NPC does not know the subject,
   * will not discuss it now, or the topic does not exist, the result has
   * status "declined" with an in-character line and a `reason`.
   */
  getTopic(
    npcId: NpcId,
    topicId: string,
    context: DialogueContext,
  ): DialogueResult {
    const sit = this.situation(npcId, context);
    const usage = newUsage();

    if (context.activity === "sleep") return this.asleep(sit, usage);
    return this.topicResult(sit, usage, topicId, []);
  }

  /**
   * The speaker picked a response on a topic. Returns the response's own
   * effects plus the next topic (or the farewell if it ends the talk).
   * `"goodbye"` is always valid. A response whose conditions no longer pass
   * is declined with reason "conditions".
   */
  selectResponse(
    npcId: NpcId,
    topicId: string,
    responseId: string,
    context: DialogueContext,
  ): DialogueResult {
    const sit = this.situation(npcId, context);
    const usage = newUsage();

    if (context.activity === "sleep") return this.asleep(sit, usage);
    if (responseId === GOODBYE_RESPONSE_ID)
      return this.farewell(sit, usage, []);

    const response = sit.record.topics
      .get(topicId)
      ?.responses?.find((r) => r.id === responseId);
    if (!response) {
      return this.declined(sit, usage, topicId, "unknown-topic", []);
    }
    if (!this.allPass(response.conditions, sit)) {
      return this.declined(sit, usage, topicId, "conditions", []);
    }

    const effects = this.effectsOf(response.effects, sit);
    if (response.next === undefined || response.next === null) {
      return this.farewell(sit, usage, effects);
    }
    return this.topicResult(sit, usage, response.next, effects);
  }

  // -------------------------------------------------------------------------
  // Greeting
  // -------------------------------------------------------------------------

  private generatedGreeting(sit: Situation, usage: Usage): DialogueLine[] {
    const { style } = sit.record;
    const lines: DialogueLine[] = [];
    const vars = this.variables(sit, null);

    lines.push({
      id: "greeting:opening",
      text: fill(
        pick(OPENINGS[style.warmth][sit.familiarity], "opening", sit),
        vars,
      ),
    });

    if (sit.attitude !== "neutral") {
      lines.push({
        id: "greeting:attitude",
        text: ATTITUDE_REMARKS[sit.attitude][style.warmth],
      });
    }

    // Optional asides, most meaningful first, capped by how talkative the NPC is.
    const asides: DialogueLine[] = [];

    const memory = this.rankMemories(sit, {
      participant: "speaker",
      minImportance: GREETING_MEMORY_MIN_IMPORTANCE,
      source: "experienced",
    })[0];
    if (memory && sit.familiarity !== "stranger") {
      asides.push({
        id: "greeting:memory",
        text: fill(GREETING_MEMORY_REMARKS[sit.attitude], {
          memory: sentence(memory.description),
        }),
      });
      usage.memoryIds.add(memory.id);
    }

    const need = this.mostPressingNeed(sit);
    if (need) {
      asides.push({
        id: "greeting:need",
        text: NEED_ASIDES[need][style.mood],
      });
    }

    if (style.verbosity === "chatty" || sit.familiarity !== "stranger") {
      asides.push({
        id: "greeting:activity",
        text: fill(pick(ACTIVITY_ASIDES, "activity", sit), vars),
      });
    }

    return [...lines, ...asides.slice(0, MAX_GREETING_ASIDES[style.verbosity])];
  }

  /** The lowest need worth mentioning, or null. Ties go to the first in NEED_TYPES. */
  private mostPressingNeed(sit: Situation) {
    const limit =
      sit.record.style.verbosity === "reserved"
        ? NEED_MENTION_MAX_RESERVED
        : NEED_MENTION_MAX;
    let best: (typeof NEED_TYPES)[number] | null = null;
    for (const need of NEED_TYPES) {
      const value = sit.needs.needs[need];
      if (value > limit) continue;
      if (best === null || value < sit.needs.needs[best]) best = need;
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Topics
  // -------------------------------------------------------------------------

  private topicResult(
    sit: Situation,
    usage: Usage,
    topicId: string,
    leadingEffects: readonly DialogueEffect[],
  ): DialogueResult {
    const authored = sit.record.topics.get(topicId);
    if (authored) {
      for (const factId of authored.requiresKnowledge ?? []) {
        if (!sit.record.knowledge.has(factId)) {
          return this.declined(
            sit,
            usage,
            topicId,
            "no-knowledge",
            leadingEffects,
          );
        }
        usage.factIds.add(factId);
      }
      if (!this.allPass(authored.conditions, sit)) {
        return this.declined(sit, usage, topicId, "conditions", leadingEffects);
      }

      const lines = this.renderAuthored(
        authored.lines,
        authored.id,
        sit,
        usage,
        authored.memory ?? null,
      );
      return this.build(sit, usage, {
        topicId,
        lines,
        effects: [...leadingEffects, ...this.effectsOf(authored.effects, sit)],
        responses: [
          ...this.authoredResponses(authored.responses, sit),
          this.goodbye(),
        ],
        excludeTopicId: topicId,
      });
    }

    const builtin = this.builtinTopic(sit, usage, topicId);
    if (builtin) {
      return this.build(sit, usage, {
        topicId,
        lines: builtin,
        effects: [...leadingEffects],
        responses: [this.goodbye()],
        excludeTopicId: topicId,
      });
    }

    return this.declined(sit, usage, topicId, "unknown-topic", leadingEffects);
  }

  /** Built-in topics. Returns null if this is not one the NPC can offer now. */
  private builtinTopic(
    sit: Situation,
    usage: Usage,
    topicId: string,
  ): DialogueLine[] | null {
    const { style } = sit.record;
    const vars = this.variables(sit, null);

    if (topicId === TOPIC_HOW_ARE_YOU) {
      const lines: DialogueLine[] = [
        {
          id: `${topicId}:mood`,
          text: pick(HOW_ARE_YOU_LINES[style.warmth][style.mood], topicId, sit),
        },
      ];
      const need = this.mostPressingNeed(sit);
      if (need) {
        lines.push({
          id: `${topicId}:need`,
          text: NEED_ASIDES[need][style.mood],
        });
      }
      return lines;
    }

    if (topicId === TOPIC_WHAT_DOING) {
      return [
        {
          id: `${topicId}:activity`,
          text: fill(pick(ACTIVITY_ASIDES, topicId, sit), vars),
        },
      ];
    }

    if (topicId === TOPIC_SHARED_MEMORIES) {
      const memories = this.rankMemories(sit, { participant: "speaker" }).slice(
        0,
        MAX_MEMORIES_PER_TOPIC,
      );
      if (memories.length === 0) return null;
      return this.recount(sit, usage, topicId, memories);
    }

    if (topicId.startsWith(ABOUT_TOPIC_PREFIX)) {
      const targetId = topicId.slice(ABOUT_TOPIC_PREFIX.length);
      return this.aboutLines(sit, usage, topicId, targetId);
    }

    return null;
  }

  /** What the NPC says about another person, from its own memories and feelings only. */
  private aboutLines(
    sit: Situation,
    usage: Usage,
    topicId: string,
    targetId: string,
  ): DialogueLine[] | null {
    if (!this.knowsPerson(sit, targetId)) return null;

    const lines: DialogueLine[] = [];
    const targetName = this.nameOf(targetId, sit);

    const relationship = sit.knownRelationships.get(targetId);
    if (relationship) {
      lines.push({
        id: `${topicId}:attitude`,
        text: fill(ABOUT_ATTITUDE_LINES[getAttitudeBand(relationship)], {
          target: targetName,
        }),
      });
    }

    const memories = this.rankMemories(sit, { participant: targetId }).slice(
      0,
      MAX_MEMORIES_PER_TOPIC,
    );
    lines.push(...this.recount(sit, usage, topicId, memories));
    if (memories.length > 0 && memories.every((m) => m.source === "learned")) {
      lines.push({ id: `${topicId}:hearsay`, text: ABOUT_ONLY_HEARD_NOTE });
    }
    return lines;
  }

  private recount(
    sit: Situation,
    usage: Usage,
    topicId: string,
    memories: readonly Memory[],
  ): DialogueLine[] {
    return memories.map((memory) => {
      usage.memoryIds.add(memory.id);
      const template =
        memory.source === "learned" ? RECOUNT_LEARNED : RECOUNT_EXPERIENCED;
      return {
        id: `${topicId}:${memory.id}`,
        text: fill(template, {
          teller: memory.learnedFrom
            ? this.nameOf(memory.learnedFrom, sit)
            : "Someone",
          memory: sentence(memory.description),
        }),
      };
    });
  }

  /** Does this NPC know anything about `targetId`? Its own records only. */
  private knowsPerson(sit: Situation, targetId: string): boolean {
    if (targetId === sit.npcId || targetId === sit.speakerId) return false;
    if (sit.knownRelationships.has(targetId)) return true;
    return sit.memories.some((m) => m.participants.includes(targetId));
  }

  private availableTopics(sit: Situation): DialogueTopicOption[] {
    const options: DialogueTopicOption[] = [];

    for (const id of sit.record.topicOrder) {
      const topic = sit.record.topics.get(id)!;
      const known = (topic.requiresKnowledge ?? []).every((fact) =>
        sit.record.knowledge.has(fact),
      );
      if (known && this.allPass(topic.conditions, sit)) {
        options.push({ id, label: topic.label });
      }
    }

    options.push(
      { id: TOPIC_HOW_ARE_YOU, label: BUILTIN_LABELS.howAreYou },
      { id: TOPIC_WHAT_DOING, label: BUILTIN_LABELS.whatDoing },
    );

    if (this.rankMemories(sit, { participant: "speaker" }).length > 0) {
      options.push({
        id: TOPIC_SHARED_MEMORIES,
        label: BUILTIN_LABELS.sharedMemories,
      });
    }

    const targets = new Set<string>(sit.knownRelationships.keys());
    for (const memory of sit.memories) {
      for (const participant of memory.participants) targets.add(participant);
    }
    for (const targetId of [...targets].sort(compareText)) {
      if (!this.knowsPerson(sit, targetId)) continue;
      options.push({
        id: `${ABOUT_TOPIC_PREFIX}${targetId}`,
        label: fill(BUILTIN_LABELS.about, {
          target: this.nameOf(targetId, sit),
        }),
      });
    }

    return options;
  }

  // -------------------------------------------------------------------------
  // Memory relevance
  // -------------------------------------------------------------------------

  /**
   * The NPC's own memories that match `spec`, most relevant first.
   * Every field of `spec` is a requirement; relevance then orders them:
   * importance, plus bonuses for involving the speaker, matching the text
   * or category, and being recent. Ties go to the newest, then the id.
   */
  private rankMemories(
    sit: Situation,
    spec: TopicMemorySpec & {
      minImportance?: number;
      source?: "experienced" | "learned";
    },
  ): Memory[] {
    const participant =
      spec.participant === "speaker" ? sit.speakerId : spec.participant;
    const text = spec.textIncludes?.toLowerCase();
    const w = MEMORY_RELEVANCE;

    const scored: { memory: Memory; score: number }[] = [];
    for (const memory of sit.memories) {
      if (spec.category !== undefined && memory.category !== spec.category)
        continue;
      if (
        participant !== undefined &&
        !memory.participants.includes(participant)
      )
        continue;
      if (
        text !== undefined &&
        !memory.description.toLowerCase().includes(text)
      )
        continue;
      if (
        spec.minImportance !== undefined &&
        memory.importance < spec.minImportance
      )
        continue;
      if (spec.source !== undefined && memory.source !== spec.source) continue;

      const age = Math.max(0, sit.context.nowGameHours - memory.gameTime);
      const recency =
        w.recencyMax * Math.max(0, 1 - age / w.recencyWindowGameHours);
      const score =
        memory.importance +
        (memory.participants.includes(sit.speakerId)
          ? w.speakerParticipant
          : 0) +
        (text !== undefined ? w.textMatch : 0) +
        (spec.category !== undefined ? w.categoryMatch : 0) +
        recency;
      scored.push({ memory, score });
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        b.memory.gameTime - a.memory.gameTime ||
        compareText(a.memory.id, b.memory.id),
    );
    return scored.map((entry) => entry.memory);
  }

  // -------------------------------------------------------------------------
  // Conditions
  // -------------------------------------------------------------------------

  private allPass(
    conditions: readonly DialogueCondition[] | undefined,
    sit: Situation,
  ): boolean {
    return (conditions ?? []).every((c) => this.check(c, sit));
  }

  private check(condition: DialogueCondition, sit: Situation): boolean {
    switch (condition.type) {
      case "relationship":
        return inRange(
          sit.relationship[condition.stat],
          condition.min,
          condition.max,
        );
      case "activity":
        return condition.is.includes(sit.context.activity);
      case "location":
        return condition.placeIds.includes(sit.context.placeId);
      case "need":
        return inRange(
          sit.needs.needs[condition.need],
          condition.min,
          condition.max,
        );
      case "time":
        return condition.from <= condition.to
          ? sit.hour >= condition.from && sit.hour < condition.to
          : sit.hour >= condition.from || sit.hour < condition.to;
      case "trait":
        return inRange(
          sit.record.traits[condition.trait],
          condition.min,
          condition.max,
        );
      case "knows":
        return sit.record.knowledge.has(condition.factId);
      case "memory":
        return (
          this.rankMemories(sit, {
            category: condition.category,
            source: condition.source,
            minImportance: condition.minImportance,
            participant: condition.participant,
            textIncludes: condition.textIncludes,
          }).length >= (condition.count ?? 1)
        );
      case "flag": {
        const flags = sit.context.storyFlags ?? {};
        const has = Object.prototype.hasOwnProperty.call(flags, condition.key);
        return has && flags[condition.key] === (condition.equals ?? true);
      }
      case "speaker":
        return sit.speakerId === condition.is;
      case "not":
        return !this.check(condition.condition, sit);
      case "all":
        return condition.conditions.every((c) => this.check(c, sit));
      case "any":
        return condition.conditions.some((c) => this.check(c, sit));
      case "custom": {
        const rule = this.customRules.get(condition.id);
        return rule
          ? rule({
              npcId: sit.npcId,
              speakerId: sit.speakerId,
              context: sit.context,
              params: condition.params ?? {},
            }) === true
          : false;
      }
      default:
        return false; // unknown condition type: fail closed
    }
  }

  // -------------------------------------------------------------------------
  // Building results
  // -------------------------------------------------------------------------

  private renderAuthored(
    lines: readonly AuthoredLine[],
    scope: string,
    sit: Situation,
    usage: Usage,
    memorySpec: TopicMemorySpec | null,
  ): DialogueLine[] {
    const memory = memorySpec
      ? this.rankMemories(sit, memorySpec)[0]
      : undefined;
    const out: DialogueLine[] = [];

    for (const line of lines) {
      if (!this.allPass(line.conditions, sit)) continue;

      const usesMemory = /\{memory\}/.test(line.text);
      if (usesMemory && !memory) continue; // never invent a memory
      if (usesMemory && memory) usage.memoryIds.add(memory.id);

      out.push({
        id: `${scope}:${line.id}`,
        text: fill(line.text, {
          ...this.variables(sit, memory ?? null),
        }),
      });
    }
    return out;
  }

  private authoredResponses(
    responses: readonly AuthoredResponse[] | undefined,
    sit: Situation,
  ): DialogueResponseOption[] {
    const out: DialogueResponseOption[] = [];
    for (const response of responses ?? []) {
      if (!this.allPass(response.conditions, sit)) continue;
      out.push({
        id: response.id,
        text: response.text,
        next: response.next ?? null,
      });
    }
    return out;
  }

  private goodbye(): DialogueResponseOption {
    return { id: GOODBYE_RESPONSE_ID, text: GOODBYE_RESPONSE_TEXT, next: null };
  }

  private effectsOf(
    effects: readonly DialogueEffect[] | undefined,
    sit: Situation,
  ): DialogueEffect[] {
    return (effects ?? []).map((effect) => {
      const copy = structuredClone(effect) as DialogueEffect;
      if (copy.type === "remember" && copy.gameTime === undefined) {
        return { ...copy, gameTime: sit.context.nowGameHours };
      }
      return copy;
    });
  }

  private asleep(sit: Situation, usage: Usage): DialogueResult {
    return this.build(sit, usage, {
      topicId: null,
      status: "declined",
      reason: "asleep",
      lines: [
        {
          id: "asleep",
          text: pick(ASLEEP_LINES[sit.record.style.warmth], "asleep", sit),
        },
      ],
      effects: [],
      responses: [],
      topics: [],
      ended: true,
    });
  }

  private farewell(
    sit: Situation,
    usage: Usage,
    leadingEffects: readonly DialogueEffect[],
  ): DialogueResult {
    return this.build(sit, usage, {
      topicId: null,
      lines: [
        {
          id: "farewell",
          text: pick(
            FAREWELLS[sit.record.style.warmth][sit.attitude],
            "farewell",
            sit,
          ),
        },
      ],
      // Talking at all is a small bond-builder; the caller decides whether to apply it.
      effects: [
        ...leadingEffects,
        { type: "relationshipAction", action: "conversation" },
      ],
      responses: [],
      topics: [],
      ended: true,
    });
  }

  private declined(
    sit: Situation,
    usage: Usage,
    topicId: string,
    reason: DialogueDeclineReason,
    leadingEffects: readonly DialogueEffect[],
  ): DialogueResult {
    const { warmth } = sit.record.style;
    const variants =
      reason === "conditions"
        ? DECLINE_LINES[warmth]
        : NO_KNOWLEDGE_LINES[warmth];

    return this.build(sit, usage, {
      topicId: null,
      status: "declined",
      reason,
      lines: [
        {
          id: `declined:${reason}`,
          text: pick(variants, `declined:${topicId}`, sit),
        },
      ],
      effects: [...leadingEffects],
      responses: [this.goodbye()],
    });
  }

  /** Assembles, copies and freezes a result. */
  private build(
    sit: Situation,
    usage: Usage,
    parts: {
      topicId: string | null;
      lines: readonly DialogueLine[];
      effects: readonly DialogueEffect[];
      responses: readonly DialogueResponseOption[];
      status?: DialogueResult["status"];
      reason?: DialogueDeclineReason;
      topics?: readonly DialogueTopicOption[];
      ended?: boolean;
      excludeTopicId?: string;
    },
  ): DialogueResult {
    const topics =
      parts.topics ??
      this.availableTopics(sit).filter((t) => t.id !== parts.excludeTopicId);

    const meta: DialogueMeta = {
      style: sit.record.style,
      familiarity: sit.familiarity,
      attitude: sit.attitude,
      activity: sit.context.activity,
      placeId: sit.context.placeId,
      memoryIds: [...usage.memoryIds].sort(compareText),
      factIds: [...usage.factIds].sort(compareText),
    };

    return deepFreeze({
      npcId: sit.npcId,
      npcName: sit.record.name,
      speakerId: sit.speakerId,
      topicId: parts.topicId,
      status: parts.status ?? "ok",
      reason: parts.reason ?? null,
      lines: parts.lines.map((line) => ({ ...line })),
      topics: topics.map((topic) => ({ ...topic })),
      responses: parts.responses.map((response) => ({ ...response })),
      effects: structuredClone([...parts.effects]),
      ended: parts.ended ?? false,
      meta: structuredClone(meta),
    });
  }

  // -------------------------------------------------------------------------
  // Situation
  // -------------------------------------------------------------------------

  private situation(npcId: NpcId, context: DialogueContext): Situation {
    const record = this.requireRecord(npcId);

    if (!Number.isFinite(context.nowGameHours)) {
      throw new Error("DialogueSystem: nowGameHours must be a finite number.");
    }
    if (!ACTIVITIES.includes(context.activity)) {
      throw new Error(
        `DialogueSystem: unknown activity "${String(context.activity)}".`,
      );
    }

    const speakerId = context.speakerId ?? PLAYER_ID;
    const relationship = this.sources.relationships.getRelationship(
      npcId,
      speakerId,
    );

    const known = new Map<string, RelationshipValues>();
    for (const {
      targetId,
      ...values
    } of this.sources.relationships.getRelationshipsOf(npcId)) {
      known.set(targetId, values);
    }

    return {
      npcId,
      record,
      speakerId,
      speakerName:
        context.speakerName ?? this.nameFromRecord(speakerId) ?? "friend",
      context,
      relationship,
      familiarity: getFamiliarityBand(relationship.familiarity),
      attitude: getAttitudeBand(relationship),
      needs: this.sources.needs.getAssessment(npcId),
      memories: this.sources.memory.getMemories(npcId),
      knownRelationships: known,
      hour: ((context.nowGameHours % 24) + 24) % 24,
    };
  }

  private variables(
    sit: Situation,
    memory: Memory | null,
  ): Record<string, string> {
    const placeId = sit.context.placeId;
    const place =
      placeId === null ? null : (this.placeNames[placeId] ?? humanize(placeId));
    return {
      name: sit.record.name,
      speaker: sit.speakerName,
      place: place ?? "somewhere in the village",
      atPlace: place === null ? "" : ` at the ${place}`,
      activity: ACTIVITY_PHRASES[sit.context.activity],
      memory: memory ? sentence(memory.description) : "",
    };
  }

  private nameOf(id: string, sit: Situation): string {
    if (id === sit.speakerId) return sit.speakerName;
    return this.nameFromRecord(id) ?? humanize(id);
  }

  private nameFromRecord(id: string): string | null {
    return this.records.get(id)?.name ?? null;
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  private validateTopicShell(
    npcId: NpcId,
    topic: DialogueTopic,
    existing: ReadonlyMap<string, DialogueTopic>,
  ): void {
    if (
      topic.id.trim() === "" ||
      existing.has(topic.id) ||
      BUILTIN_TOPIC_IDS.includes(topic.id) ||
      topic.id.startsWith(ABOUT_TOPIC_PREFIX)
    ) {
      throw new Error(
        `DialogueSystem: "${npcId}" has an empty, duplicate or reserved topic id "${topic.id}".`,
      );
    }
  }

  private validateTopicContent(
    npcId: NpcId,
    topic: DialogueTopic,
    topics: ReadonlyMap<string, DialogueTopic>,
  ): void {
    this.validateLines(npcId, `topic "${topic.id}"`, topic.lines);

    const responseIds = new Set<string>();
    for (const response of topic.responses ?? []) {
      if (
        response.id.trim() === "" ||
        response.id === GOODBYE_RESPONSE_ID ||
        responseIds.has(response.id)
      ) {
        throw new Error(
          `DialogueSystem: "${npcId}" topic "${topic.id}" has an empty, duplicate or reserved response id "${response.id}".`,
        );
      }
      responseIds.add(response.id);

      const next = response.next;
      if (
        next !== undefined &&
        next !== null &&
        !topics.has(next) &&
        !BUILTIN_TOPIC_IDS.includes(next) &&
        !next.startsWith(ABOUT_TOPIC_PREFIX)
      ) {
        throw new Error(
          `DialogueSystem: "${npcId}" response "${response.id}" points to unknown topic "${next}".`,
        );
      }
    }
  }

  private validateLines(
    npcId: NpcId,
    where: string,
    lines: readonly AuthoredLine[],
  ): void {
    const ids = new Set<string>();
    for (const line of lines) {
      if (line.id.trim() === "" || ids.has(line.id)) {
        throw new Error(
          `DialogueSystem: "${npcId}" ${where} has an empty or duplicate line id "${line.id}".`,
        );
      }
      ids.add(line.id);

      for (const match of line.text.matchAll(/\{(\w+)\}/g)) {
        if (!LINE_PLACEHOLDERS.has(match[1])) {
          throw new Error(
            `DialogueSystem: "${npcId}" ${where} line "${line.id}" uses unknown placeholder {${match[1]}}.`,
          );
        }
      }
    }
  }

  private requireRecord(npcId: NpcId): NpcDialogueRecord {
    const record = this.records.get(npcId);
    if (!record) {
      throw new Error(`DialogueSystem: "${npcId}" is not registered.`);
    }
    return record;
  }
}

// ---------------------------------------------------------------------------
// Small pure functions
// ---------------------------------------------------------------------------

function newUsage(): Usage {
  return { memoryIds: new Set(), factIds: new Set() };
}

function inRange(value: number, min?: number, max?: number): boolean {
  return (
    (min === undefined || value >= min) && (max === undefined || value <= max)
  );
}

/** Replaces {key} with vars[key]. Unknown keys are left as they are. */
function fill(
  template: string,
  vars: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : whole,
  );
}

/** Makes sure a remembered description ends like a sentence. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** "elder-rowan" -> "Elder Rowan". Used only when no display name is known. */
function humanize(id: string): string {
  return id
    .split(/[-_:\s]+/)
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Locale-independent string order, so sorting never depends on the machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** FNV-1a: a tiny, stable 32-bit hash. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Picks one variant, the same one every time for the same NPC, speaker, key and seed. */
function pick(
  variants: readonly string[],
  key: string,
  sit: Situation,
): string {
  const seed = sit.context.variationSeed ?? 0;
  return variants[
    hash(`${sit.npcId}|${sit.speakerId}|${key}|${seed}`) % variants.length
  ];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
