import type { NpcDebugSnapshot } from "@/game/debug/npcDebug";
import type { NeedType } from "@/game/data/npcTypes";

/**
 * Presentation only. Everything shown comes from the snapshot the Phaser
 * scene publishes; nothing here reads or changes game state.
 */

const NEED_ROWS: ReadonlyArray<{ need: NeedType; label: string }> = [
  { need: "hunger", label: "Hunger" },
  { need: "energy", label: "Energy" },
  { need: "social", label: "Social" },
  { need: "fun", label: "Fun" },
];

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export default function NpcDebugPanel({
  snapshot,
}: {
  snapshot: NpcDebugSnapshot | null;
}) {
  return (
    <aside className="npc-panel" aria-label="NPC Debug Panel">
      <h2 className="npc-panel__title">NPC Debug Panel</h2>

      {snapshot === null ? (
        <div className="npc-panel__empty">Waiting for the game to start…</div>
      ) : (
        <>
          <div className="npc-panel__facts">
            <div>
              <dt>NPC</dt>
              <dd>{snapshot.name}</dd>
            </div>
            <div>
              <dt>Activity</dt>
              <dd>{capitalize(snapshot.activity)}</dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>{snapshot.location}</dd>
            </div>
            <div>
              <dt>Urgency</dt>
              <dd>
                <span
                  className={`npc-urgency npc-urgency--${snapshot.overallUrgency}`}
                >
                  {capitalize(snapshot.overallUrgency)}
                </span>
              </dd>
            </div>
          </div>

          <div className="npc-needs">
            {NEED_ROWS.map(({ need, label }) => {
              const value = clampPercent(snapshot.needs[need]);
              const rounded = Math.round(value);

              return (
                <li key={need} className="npc-need">
                  <span className="npc-need__label">{label}</span>
                  <div
                    className="npc-bar"
                    role="progressbar"
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={rounded}
                  >
                    <div
                      className={`npc-bar__fill npc-bar__fill--${snapshot.needUrgency[need]}`}
                      style={{ width: `${value}%` }}
                    />
                  </div>
                  <span className="npc-need__value">{rounded}</span>
                </li>
              );
            })}
          </div>
        </>
      )}
    </aside>
  );
}
