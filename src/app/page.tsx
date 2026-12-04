"use client";

import { useCallback, useRef, useState } from "react";
import PhaserGame from "@/game/PhaserGame";
import { snapshotsEqual } from "@/game/debug/npcDebug";
import type { NpcDebugSnapshot } from "@/game/debug/npcDebug";
import type {
  ConversationChoice,
  ConversationChoiceSender,
  ConversationView,
} from "@/game/interaction/conversationView";
import ConversationPanel from "./ConversationPanel";
import NpcDebugPanel from "./NpcDebugPanel";

export default function Home() {
  const [npcSnapshot, setNpcSnapshot] = useState<NpcDebugSnapshot | null>(null);

  const [conversation, setConversation] = useState<ConversationView | null>(
    null,
  );
  const choiceSender = useRef<ConversationChoiceSender | null>(null);
  const handleChoice = useCallback((choice: ConversationChoice) => {
    choiceSender.current?.(choice);
  }, []);

  // The scene re-sends its snapshot every few hundred ms. Returning the
  // previous object when nothing changed makes React skip the re-render.
  const handleNpcSnapshot = useCallback((next: NpcDebugSnapshot) => {
    setNpcSnapshot((previous) =>
      snapshotsEqual(previous, next) ? previous : next,
    );
  }, []);

  return (
    <main>
      <h1>Living World RPG</h1>

      <p>Welcome to our living world.</p>

      <div className="game-layout">
        <div className="game-column">
          <PhaserGame
            onNpcDebugSnapshot={handleNpcSnapshot}
            onConversationView={setConversation}
            choiceSender={choiceSender}
          />
          <ConversationPanel view={conversation} onChoice={handleChoice} />
        </div>
        <NpcDebugPanel snapshot={npcSnapshot} />
      </div>
    </main>
  );
}
