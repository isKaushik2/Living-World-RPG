"use client";

import { useEffect, useRef } from "react";
import {
  CONVERSATION_CHOICE_EVENT,
  CONVERSATION_VIEW_EVENT,
} from "./interaction/conversationView";
import type {
  ConversationChoice,
  ConversationChoiceSender,
  ConversationView,
} from "./interaction/conversationView";
import { NPC_DEBUG_EVENT } from "./debug/npcDebug";
import type { NpcDebugSnapshot } from "./debug/npcDebug";

interface PhaserGameProps {
  /** Receives read-only NPC debug snapshots a few times per second. */
  onNpcDebugSnapshot?: (snapshot: NpcDebugSnapshot) => void;
  /** Receives the open conversation (or null) whenever it changes. */
  onConversationView?: (view: ConversationView | null) => void;
  /** Filled with a function that sends the player's dialogue choices to the game. */
  choiceSender?: { current: ConversationChoiceSender | null };
}

/**
 * React wrapper around the Phaser game.
 *
 * This is the ONLY file in src/game that React imports directly for the game
 * itself (./debug/npcDebug is plain data and helpers: it never loads Phaser).
 * Phaser touches `window` when it loads, so it must never be imported on the
 * server. Both Phaser and our scene are therefore loaded with dynamic
 * import() inside useEffect, which only runs in the browser.
 */
export default function PhaserGame({
  onNpcDebugSnapshot,
  onConversationView,
  choiceSender,
}: PhaserGameProps) {
  const gameContainer = useRef<HTMLDivElement>(null);

  // Always call the latest callback without recreating the game when the
  // parent passes a new function.
  const snapshotCallback = useRef(onNpcDebugSnapshot);
  useEffect(() => {
    snapshotCallback.current = onNpcDebugSnapshot;
  }, [onNpcDebugSnapshot]);

  const viewCallback = useRef(onConversationView);
  useEffect(() => {
    viewCallback.current = onConversationView;
  }, [onConversationView]);

  useEffect(() => {
    let game: import("phaser").Game | undefined;
    let isMounted = true;

    const handleDebugSnapshot = (snapshot: NpcDebugSnapshot) => {
      if (isMounted) snapshotCallback.current?.(snapshot);
    };

    const handleConversationView = (view: ConversationView | null) => {
      if (isMounted) viewCallback.current?.(view);
    };

    async function initializeGame() {
      // Load Phaser and the scene (which imports Phaser itself) browser-side only.
      const [Phaser, { MainScene }] = await Promise.all([
        import("phaser"),
        import("./scenes/MainScene"),
      ]);

      // The component may have unmounted while the imports were loading
      // (this also happens in React Strict Mode during development).
      if (!isMounted || !gameContainer.current) return;

      game = new Phaser.Game({
        type: Phaser.AUTO,

        width: 960,
        height: 540,

        parent: gameContainer.current,

        backgroundColor: "#70a85b",

        pixelArt: true,
        roundPixels: true,

        physics: {
          default: "arcade",
          arcade: {
            debug: false,
          },
        },

        scale: {
          mode: Phaser.Scale.FIT,
          autoCenter: Phaser.Scale.CENTER_BOTH,
        },

        scene: [MainScene],
      });

      // The scene only starts after the game has booted asynchronously, and
      // it re-sends its snapshot every few hundred ms, so nothing is missed.
      game.events.on(NPC_DEBUG_EVENT, handleDebugSnapshot);

      // Conversation: view out (scene -> React), choices in (React -> scene).
      game.events.on(CONVERSATION_VIEW_EVENT, handleConversationView);
      const events = game.events;
      if (choiceSender) {
        choiceSender.current = (choice: ConversationChoice) =>
          events.emit(CONVERSATION_CHOICE_EVENT, choice);
      }
    }

    initializeGame().catch(console.error);

    return () => {
      isMounted = false;
      game?.events.off(NPC_DEBUG_EVENT, handleDebugSnapshot);
      game?.events.off(CONVERSATION_VIEW_EVENT, handleConversationView);
      if (choiceSender) choiceSender.current = null;
      // true = also remove the <canvas> from the page
      game?.destroy(true);
      game = undefined;
    };
  }, []);

  return <div ref={gameContainer} className="game-container" />;
}
