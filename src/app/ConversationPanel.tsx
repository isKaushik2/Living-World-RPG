"use client";

import type {
  ConversationChoice,
  ConversationView,
} from "@/game/interaction/conversationView";

interface ConversationPanelProps {
  view: ConversationView | null;
  onChoice: (choice: ConversationChoice) => void;
}

/**
 * Shows the conversation the game is running. It only displays the view it is
 * given and reports which button the player pressed.
 */
export default function ConversationPanel({
  view,
  onChoice,
}: ConversationPanelProps) {
  if (!view) {
    return (
      <div className="dialogue-panel">
        <p className="dialogue-panel__hint">
          Walk up to a villager and press E to talk.
        </p>
      </div>
    );
  }

  return (
    <div className="dialogue-panel">
      <h2 className="dialogue-panel__name">{view.npcName}</h2>

      <div className="dialogue-panel__lines">
        {view.lines.map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>

      {view.ended ? (
        <div className="dialogue-panel__choices">
          <button type="button" onClick={() => onChoice({ type: "close" })}>
            Close
          </button>
        </div>
      ) : (
        <>
          {view.topics.length > 0 && (
            <div className="dialogue-panel__choices">
              <span className="dialogue-panel__label">Topics</span>
              {view.topics.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => onChoice({ type: "topic", topicId: topic.id })}
                >
                  {topic.label}
                </button>
              ))}
            </div>
          )}
          {view.responses.length > 0 && (
            <div className="dialogue-panel__choices">
              <span className="dialogue-panel__label">Reply</span>
              {view.responses.map((response) => (
                <button
                  key={response.id}
                  type="button"
                  onClick={() =>
                    onChoice({ type: "response", responseId: response.id })
                  }
                >
                  {response.text}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
