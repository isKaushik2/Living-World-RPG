import {
  DEFAULT_MAX_MEMORIES_PER_NPC,
  DEFAULT_MEMORY_IMPORTANCE,
  MAX_MEMORY_IMPORTANCE,
  MEMORY_CATEGORIES,
  MIN_MEMORY_IMPORTANCE,
} from "../data/memoryLimits";
import type { MemoryCategory, MemorySource } from "../data/memoryLimits";
import type { GameHour, NpcData, NpcId } from "../data/npcTypes";

/**
 * Remembers what each NPC has experienced or been told.
 *
 * It knows nothing about Phaser, relationships, dialogue or an LLM. Time
 * arrives as a plain number: total game hours (GameClock.getTotalGameHours()).
 *
 * Each NPC has its OWN list. Nothing is ever copied from one NPC to another
 * by the system: for an NPC to know something it did not witness, the caller
 * must add it to that NPC with source "learned" (and say who told it).
 *
 * Memories are stored separately from relationship values. Participants use
 * the same ids as RelationshipSystem (NPC ids and PLAYER_ID), so a future
 * system can read both for the same person.
 *
 * Duplicates: adding something with the same id, or with the same category,
 * description (ignoring case and extra spaces), participants and time, returns
 * the memory already stored and changes nothing.
 *
 * Retention: each NPC keeps at most `maxMemoriesPerNpc` memories (and
 * optionally a limit per category). The weakest one is forgotten first:
 * lowest importance, then oldest time, then added first. This is fully
 * deterministic.
 *
 * Like NeedsSystem, it keeps its OWN data: the NpcData passed to
 * registerNpc() is only read. Memories are frozen, so they are safe to hand out.
 *
 * Example:
 *
 *   const memory = new MemorySystem();
 *   memory.registerNpc(elderRowan);
 *   memory.remember("elder-rowan", {
 *     description: "The player helped repair the well.",
 *     gameTime: clock.getTotalGameHours(),
 *     category: "player",
 *     importance: 70,
 *     participants: [PLAYER_ID],
 *   });
 *   memory.getMemories("elder-rowan", { category: "player" });
 */

export interface MemoryInput {
  /** Optional. Must be unique for the NPC. Generated if left out. */
  id?: string;
  description: string;
  /** Total game hours when it happened (or when the NPC was told). */
  gameTime: GameHour;
  category: MemoryCategory;
  /** 0-100. Defaults to DEFAULT_MEMORY_IMPORTANCE. Clamped. */
  importance?: number;
  /** Ids of the people involved (NPC ids or "player"). */
  participants?: readonly string[];
  /** Defaults to "experienced". */
  source?: MemorySource;
  /** Who told the NPC. Only for source "learned". */
  learnedFrom?: string;
}

export interface Memory {
  readonly id: string;
  readonly description: string;
  readonly gameTime: GameHour;
  readonly importance: number;
  readonly category: MemoryCategory;
  /** Sorted, without repeats. */
  readonly participants: readonly string[];
  readonly source: MemorySource;
  readonly learnedFrom: string | null;
}

export type RememberResult =
  | { status: "added"; memory: Memory }
  /** Already known: `memory` is the one that was already stored. */
  | { status: "duplicate"; memory: Memory }
  /** Added, but it was the weakest memory and retention forgot it at once. */
  | { status: "dropped" };

/** Which memories to pick. Every field that is set must match. */
export interface MemoryFilter {
  category?: MemoryCategory;
  /** Must be one of the participants. */
  participantId?: string;
  /** Importance at least this. */
  minImportance?: number;
  /** gameTime at least this. */
  since?: GameHour;
  /** gameTime at most this. */
  until?: GameHour;
  source?: MemorySource;
}

export interface MemoryQuery extends MemoryFilter {
  /** Default "newest". "importance" puts the most important first. */
  sort?: "newest" | "oldest" | "importance";
  /** Return at most this many. */
  limit?: number;
}

export interface MemorySystemOptions {
  /** Most memories per NPC. Whole number >= 1. */
  maxMemoriesPerNpc?: number;
  /** Optional extra limit for some categories. Whole numbers >= 1. */
  maxMemoriesPerCategory?: Partial<Record<MemoryCategory, number>>;
}

interface Entry {
  memory: Memory;
  /** Content used to detect duplicates. */
  key: string;
  /** Order added, to break ties. */
  sequence: number;
}

interface NpcMemoryRecord {
  entries: Map<string, Entry>;
  keys: Map<string, string>;
  nextSequence: number;
  nextId: number;
}

export class MemorySystem {
  private readonly records = new Map<NpcId, NpcMemoryRecord>();
  private readonly maxMemoriesPerNpc: number;
  private readonly maxMemoriesPerCategory: Partial<
    Record<MemoryCategory, number>
  >;

  constructor(options: MemorySystemOptions = {}) {
    this.maxMemoriesPerNpc =
      options.maxMemoriesPerNpc ?? DEFAULT_MAX_MEMORIES_PER_NPC;
    this.maxMemoriesPerCategory = { ...options.maxMemoriesPerCategory };

    MemorySystem.requireLimit(this.maxMemoriesPerNpc, "maxMemoriesPerNpc");
    for (const [category, limit] of Object.entries(
      this.maxMemoriesPerCategory,
    )) {
      MemorySystem.requireLimit(limit, `maxMemoriesPerCategory.${category}`);
    }
  }

  // -------------------------------------------------------------------------
  // Registering NPCs
  // -------------------------------------------------------------------------

  /** Starts a memory list for the NPC. It starts empty. */
  registerNpc(npc: NpcData): void {
    const npcId = npc.profile.id;

    if (this.records.has(npcId)) {
      throw new Error(`MemorySystem: "${npcId}" is already registered.`);
    }

    this.records.set(npcId, {
      entries: new Map(),
      keys: new Map(),
      nextSequence: 0,
      nextId: 1,
    });
  }

  /** Forgets the NPC and all its memories. Returns true if it was registered. */
  unregisterNpc(npcId: NpcId): boolean {
    return this.records.delete(npcId);
  }

  hasNpc(npcId: NpcId): boolean {
    return this.records.has(npcId);
  }

  // -------------------------------------------------------------------------
  // Adding
  // -------------------------------------------------------------------------

  /**
   * Adds a memory to ONE NPC.
   * @throws If the NPC is not registered or the input is invalid
   *         (empty description, unknown category, non-finite time or importance,
   *         empty id or participant).
   */
  remember(npcId: NpcId, input: MemoryInput): RememberResult {
    const record = this.requireRecord(npcId);

    const description = input.description.trim();
    if (description === "") {
      throw new Error("MemorySystem: description must not be empty.");
    }
    if (!MEMORY_CATEGORIES.includes(input.category)) {
      throw new Error(
        `MemorySystem: unknown category "${String(input.category)}".`,
      );
    }
    if (!Number.isFinite(input.gameTime)) {
      throw new Error("MemorySystem: gameTime must be a finite number.");
    }
    const importance = input.importance ?? DEFAULT_MEMORY_IMPORTANCE;
    if (!Number.isFinite(importance)) {
      throw new Error("MemorySystem: importance must be a finite number.");
    }
    if (input.id !== undefined && input.id.trim() === "") {
      throw new Error("MemorySystem: id must not be empty.");
    }

    const participants = MemorySystem.normalizeParticipants(input.participants);
    const source = input.source ?? "experienced";
    if (input.learnedFrom !== undefined && source !== "learned") {
      throw new Error('MemorySystem: learnedFrom needs source "learned".');
    }

    const key = JSON.stringify([
      input.category,
      description.toLowerCase().replace(/\s+/g, " "),
      participants,
      input.gameTime,
    ]);
    const duplicateId =
      input.id !== undefined && record.entries.has(input.id)
        ? input.id
        : record.keys.get(key);
    if (duplicateId !== undefined) {
      return {
        status: "duplicate",
        memory: record.entries.get(duplicateId)!.memory,
      };
    }

    const id = input.id ?? MemorySystem.nextFreeId(npcId, record);
    const memory: Memory = Object.freeze({
      id,
      description,
      gameTime: input.gameTime,
      importance: Math.min(
        MAX_MEMORY_IMPORTANCE,
        Math.max(MIN_MEMORY_IMPORTANCE, importance),
      ),
      category: input.category,
      participants,
      source,
      learnedFrom: input.learnedFrom ?? null,
    });

    record.entries.set(id, { memory, key, sequence: record.nextSequence++ });
    record.keys.set(key, id);
    this.enforceLimits(record);

    return record.entries.has(id)
      ? { status: "added", memory }
      : { status: "dropped" };
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** One memory by id, or null if the NPC does not have it. */
  getMemory(npcId: NpcId, memoryId: string): Memory | null {
    return this.requireRecord(npcId).entries.get(memoryId)?.memory ?? null;
  }

  /** The NPC's memories that match the query (all of them if empty), sorted. */
  getMemories(npcId: NpcId, query: MemoryQuery = {}): Memory[] {
    const record = this.requireRecord(npcId);
    const sort = query.sort ?? "newest";

    const entries = [...record.entries.values()].filter((entry) =>
      MemorySystem.matches(entry.memory, query),
    );

    entries.sort((a, b) => {
      const newest =
        b.memory.gameTime - a.memory.gameTime || b.sequence - a.sequence;
      if (sort === "oldest") return -newest;
      if (sort === "importance") {
        return b.memory.importance - a.memory.importance || newest;
      }
      return newest;
    });

    const limited =
      query.limit === undefined
        ? entries
        : entries.slice(0, Math.max(0, query.limit));
    return limited.map((entry) => entry.memory);
  }

  // -------------------------------------------------------------------------
  // Forgetting
  // -------------------------------------------------------------------------

  /** Forgets one memory. Returns true if the NPC had it. */
  forget(npcId: NpcId, memoryId: string): boolean {
    const record = this.requireRecord(npcId);
    const entry = record.entries.get(memoryId);
    if (!entry) return false;

    MemorySystem.remove(record, entry);
    return true;
  }

  /** Forgets every memory of the NPC that matches the filter. Returns how many. */
  forgetWhere(npcId: NpcId, filter: MemoryFilter): number {
    const record = this.requireRecord(npcId);

    const matching = [...record.entries.values()].filter((entry) =>
      MemorySystem.matches(entry.memory, filter),
    );
    for (const entry of matching) MemorySystem.remove(record, entry);
    return matching.length;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private enforceLimits(record: NpcMemoryRecord): void {
    for (const category of MEMORY_CATEGORIES) {
      const limit = this.maxMemoriesPerCategory[category];
      if (limit === undefined) continue;

      while (MemorySystem.count(record, category) > limit) {
        MemorySystem.remove(record, MemorySystem.weakest(record, category));
      }
    }

    while (record.entries.size > this.maxMemoriesPerNpc) {
      MemorySystem.remove(record, MemorySystem.weakest(record));
    }
  }

  private requireRecord(npcId: NpcId): NpcMemoryRecord {
    const record = this.records.get(npcId);
    if (!record) {
      throw new Error(`MemorySystem: "${npcId}" is not registered.`);
    }
    return record;
  }

  private static matches(memory: Memory, filter: MemoryFilter): boolean {
    return (
      (filter.category === undefined || memory.category === filter.category) &&
      (filter.participantId === undefined ||
        memory.participants.includes(filter.participantId)) &&
      (filter.minImportance === undefined ||
        memory.importance >= filter.minImportance) &&
      (filter.since === undefined || memory.gameTime >= filter.since) &&
      (filter.until === undefined || memory.gameTime <= filter.until) &&
      (filter.source === undefined || memory.source === filter.source)
    );
  }

  /** Lowest importance, then oldest time, then added first. */
  private static weakest(
    record: NpcMemoryRecord,
    category?: MemoryCategory,
  ): Entry {
    let weakest: Entry | null = null;

    for (const entry of record.entries.values()) {
      if (category !== undefined && entry.memory.category !== category)
        continue;

      if (
        weakest === null ||
        entry.memory.importance < weakest.memory.importance ||
        (entry.memory.importance === weakest.memory.importance &&
          (entry.memory.gameTime < weakest.memory.gameTime ||
            (entry.memory.gameTime === weakest.memory.gameTime &&
              entry.sequence < weakest.sequence)))
      ) {
        weakest = entry;
      }
    }

    return weakest!;
  }

  private static count(
    record: NpcMemoryRecord,
    category: MemoryCategory,
  ): number {
    let total = 0;
    for (const entry of record.entries.values()) {
      if (entry.memory.category === category) total += 1;
    }
    return total;
  }

  private static remove(record: NpcMemoryRecord, entry: Entry): void {
    record.entries.delete(entry.memory.id);
    record.keys.delete(entry.key);
  }

  /** Ids are never reused, even after a memory is forgotten. */
  private static nextFreeId(npcId: NpcId, record: NpcMemoryRecord): string {
    let id = `${npcId}:memory-${record.nextId++}`;
    while (record.entries.has(id)) id = `${npcId}:memory-${record.nextId++}`;
    return id;
  }

  private static normalizeParticipants(
    participants: readonly string[] | undefined,
  ): readonly string[] {
    const unique = new Set<string>();
    for (const participant of participants ?? []) {
      if (participant.trim() === "") {
        throw new Error("MemorySystem: participant ids must not be empty.");
      }
      unique.add(participant);
    }
    return Object.freeze([...unique].sort());
  }

  private static requireLimit(value: number | undefined, name: string): void {
    if (value === undefined || !Number.isInteger(value) || value < 1) {
      throw new Error(`MemorySystem: ${name} must be a whole number >= 1.`);
    }
  }
}
