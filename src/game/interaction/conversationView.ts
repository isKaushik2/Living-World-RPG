/**
 * What travels between the Phaser scene and the React conversation panel.
 * Plain data and event names only: no Phaser, no React, no game systems.
 *
 *   MainScene --CONVERSATION_VIEW_EVENT--> PhaserGame.tsx -> page.tsx -> ConversationPanel
 *   ConversationPanel -> page.tsx -> PhaserGame.tsx --CONVERSATION_CHOICE_EVENT--> MainScene
 *
 * The view is a frozen copy of the latest DialogueResult. The panel only
 * shows it and sends back the player's choice; it never decides anything.
 */

export const CONVERSATION_VIEW_EVENT = "conversation:view";
export const CONVERSATION_CHOICE_EVENT = "conversation:choice";

export interface ConversationView {
  readonly npcId: string;
  readonly npcName: string;
  /** The topic being discussed, or null for a greeting / farewell. */
  readonly topicId: string | null;
  readonly lines: readonly string[];
  readonly topics: readonly { readonly id: string; readonly label: string }[];
  readonly responses: readonly { readonly id: string; readonly text: string }[];
  /** True once the NPC has said goodbye (or refused): only "close" is left. */
  readonly ended: boolean;
}

export type ConversationChoice =
  | { readonly type: "topic"; readonly topicId: string }
  | { readonly type: "response"; readonly responseId: string }
  | { readonly type: "close" };

/** Sends a choice to the game. Set by PhaserGame once the game exists. */
export type ConversationChoiceSender = (choice: ConversationChoice) => void;
