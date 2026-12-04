import type { DialogueSystem } from "../ai/DialogueSystem";
import type { InteractionSystem } from "../ai/InteractionSystem";
import type { MemorySystem } from "../ai/MemorySystem";
import type { QuestSystem } from "../ai/QuestSystem";
import { PLAYER_ID } from "../ai/RelationshipSystem";
import type { RelationshipSystem } from "../ai/RelationshipSystem";
import type { DialogueEffect } from "../data/dialogueTypes";
import type {
  InteractionInput,
  InteractionResult,
} from "../data/interactionTypes";
import type { QuestEffect } from "../data/questTypes";
import type { ConversationChoice, ConversationView } from "./conversationView";

export interface ConversationSources {
  interaction: Pick<
    InteractionSystem,
    | "getBestTarget"
    | "getNearbyTargets"
    | "getActive"
    | "interact"
    | "chooseTopic"
    | "selectResponse"
    | "cancel"
  >;
  dialogue: Pick<DialogueSystem, "grantKnowledge">;
  relationships: Pick<RelationshipSystem, "applyAction">;
  memory: Pick<MemorySystem, "remember">;
  quests: Pick<QuestSystem, "setStoryFlag" | "refresh">;
}

/**
 * Connects the game to InteractionSystem. It holds no rules of its own:
 * InteractionSystem / DialogueSystem decide what is said, QuestSystem decides
 * story state. This class only
 *   - forwards the player's key press and choices,
 *   - applies the effects that come back (the systems only describe them),
 *   - turns the latest DialogueResult into a plain view for the UI.
 * It never touches Phaser, so it runs under the Node test runner.
 */
export class ConversationController {
  private view: ConversationView | null = null;

  constructor(private readonly sources: ConversationSources) {}

  /** The conversation to show, or null. A new object only when something changed. */
  getView(): ConversationView | null {
    return this.view;
  }

  /** "Press E to talk to Name" when an NPC could be talked to now, else null. */
  getPrompt(input: InteractionInput): string | null {
    if (this.view) return null;
    const target = this.sources.interaction.getBestTarget(input);
    return target?.kind === "npc" ? `Press E to talk to ${target.label}` : null;
  }

  /** Call every frame: closes the conversation once the player is out of range. */
  update(input: InteractionInput): void {
    if (!this.view) return;
    const npcId = this.view.npcId;
    const inRange = this.sources.interaction
      .getNearbyTargets(input)
      .some((target) => target.id === npcId);
    if (!inRange) this.close();
  }

  /** The interact key (E). Starts a conversation with the best target; a finished one is dismissed. */
  press(input: InteractionInput): void {
    if (this.view) {
      if (this.view.ended) this.close();
      return;
    }
    this.show(this.sources.interaction.interact(input), input);
  }

  /** A choice made in the UI. */
  choose(choice: ConversationChoice, input: InteractionInput): void {
    if (!this.view) return;
    switch (choice.type) {
      case "close":
        this.close();
        return;
      case "topic":
        if (this.view.ended) return;
        this.show(
          this.sources.interaction.chooseTopic(choice.topicId, input),
          input,
        );
        return;
      case "response":
        if (this.view.ended) return;
        this.show(
          this.sources.interaction.selectResponse(
            this.view.topicId ?? "",
            choice.responseId,
            input,
          ),
          input,
        );
        return;
    }
  }

  /** Ends the conversation without a goodbye. */
  close(): void {
    if (this.sources.interaction.getActive()) this.sources.interaction.cancel();
    this.view = null;
  }

  private show(result: InteractionResult, input: InteractionInput): void {
    if (result.status === "cancelled") {
      this.view = null;
      return;
    }
    const dialogue = result.dialogue;
    if (result.status !== "ok" || !dialogue) return;

    this.applyDialogueEffects(dialogue.npcId, dialogue.effects, input);

    this.view = Object.freeze({
      npcId: dialogue.npcId,
      npcName: dialogue.npcName,
      topicId: dialogue.topicId,
      lines: Object.freeze(dialogue.lines.map((line) => line.text)),
      topics: Object.freeze(
        dialogue.topics.map((t) => ({ id: t.id, label: t.label })),
      ),
      responses: Object.freeze(
        dialogue.responses.map((r) => ({ id: r.id, text: r.text })),
      ),
      ended: dialogue.ended,
    });
  }

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  private applyDialogueEffects(
    npcId: string,
    effects: readonly DialogueEffect[],
    input: InteractionInput,
  ): void {
    const context = { nowGameHours: input.nowGameHours };

    for (const effect of effects) {
      switch (effect.type) {
        case "relationshipAction":
          this.sources.relationships.applyAction(
            npcId,
            PLAYER_ID,
            effect.action,
            effect.intensity,
          );
          break;
        case "remember":
          this.sources.memory.remember(npcId, {
            description: effect.description,
            category: effect.category,
            importance: effect.importance,
            participants: effect.participants,
            gameTime: effect.gameTime ?? input.nowGameHours,
          });
          break;
        case "grantKnowledge":
          this.sources.dialogue.grantKnowledge(npcId, effect.factId);
          break;
        case "setFlag":
          this.applyQuestEffects(
            this.sources.quests.setStoryFlag(effect.key, effect.value, context)
              .effects,
          );
          break;
        case "custom":
          break; // No game rule handles custom dialogue effects yet.
      }
    }

    // Relationships and memories may have unlocked or failed quests.
    if (effects.length > 0) {
      this.applyQuestEffects(this.sources.quests.refresh(context).effects);
    }
  }

  private applyQuestEffects(effects: readonly QuestEffect[]): void {
    for (const effect of effects) {
      switch (effect.type) {
        case "relationshipAction":
          this.sources.relationships.applyAction(
            effect.npcId,
            effect.targetId ?? PLAYER_ID,
            effect.action,
            effect.intensity,
          );
          break;
        case "remember":
          this.sources.memory.remember(effect.npcId, {
            description: effect.description,
            category: effect.category,
            importance: effect.importance,
            participants: effect.participants,
            gameTime: effect.gameTime ?? 0,
          });
          break;
        case "grantKnowledge":
          this.sources.dialogue.grantKnowledge(effect.npcId, effect.factId);
          break;
        // QuestSystem already applied flags and revealed facts itself; rewards
        // and custom effects have no game rule yet.
        default:
          break;
      }
    }
  }
}
