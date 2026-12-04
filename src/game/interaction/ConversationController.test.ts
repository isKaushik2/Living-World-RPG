/** Tests for ConversationController. Uses Node's built-in test runner. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DialogueSystem } from "../ai/DialogueSystem";
import { InteractionSystem } from "../ai/InteractionSystem";
import { MemorySystem } from "../ai/MemorySystem";
import { NeedsSystem } from "../ai/NeedsSystem";
import { QuestSystem } from "../ai/QuestSystem";
import { PLAYER_ID, RelationshipSystem } from "../ai/RelationshipSystem";
import { GOODBYE_RESPONSE_ID } from "../data/dialogueData";
import type { InteractionInput } from "../data/interactionTypes";
import { elderRowan } from "../data/npcs/elderRowan";
import { elderRowanDialogue } from "../data/npcs/elderRowanDialogue";
import type { NpcActivity } from "../data/npcTypes";
import { theForgottenRecord } from "../data/quests/theForgottenRecord";
import { ConversationController } from "./ConversationController";

const ROWAN = elderRowan.profile.id;

function setup() {
  const relationships = new RelationshipSystem();
  const memory = new MemorySystem();
  const needs = new NeedsSystem();
  const dialogue = new DialogueSystem({ relationships, memory, needs });
  const quests = new QuestSystem({ relationships, memory }, [
    theForgottenRecord,
  ]);
  relationships.registerNpc(elderRowan);
  memory.registerNpc(elderRowan);
  needs.registerNpc(elderRowan, 0);
  dialogue.registerNpc(elderRowan, elderRowanDialogue);

  const interaction = new InteractionSystem({
    dialogue,
    relationships,
    memory,
    needs,
    quests,
  });
  interaction.registerNpc(elderRowan);

  const controller = new ConversationController({
    interaction,
    dialogue,
    relationships,
    memory,
    quests,
  });
  return { controller, interaction, relationships };
}

/** Rowan stands at (100, 100); the player at (playerX, 100). */
function at(playerX: number, activity: NpcActivity = "work"): InteractionInput {
  return {
    nowGameHours: 10,
    player: { x: playerX, y: 100 },
    npcs: [
      {
        npcId: ROWAN,
        location: { x: 100, y: 100, placeId: "village-square" },
        activity,
      },
    ],
  };
}

describe("ConversationController", () => {
  it("offers a prompt only when an NPC can be talked to", () => {
    const { controller } = setup();
    assert.equal(
      controller.getPrompt(at(120)),
      "Press E to talk to Elder Rowan",
    );
    assert.equal(controller.getPrompt(at(300)), null);
    assert.equal(controller.getPrompt(at(120, "sleep")), null);
  });

  it("starts a conversation with a greeting and topics, and hides the prompt", () => {
    const { controller } = setup();
    controller.press(at(120));

    const view = controller.getView();
    assert.ok(view);
    assert.equal(view.npcName, "Elder Rowan");
    assert.ok(view.lines.length > 0);
    assert.ok(view.topics.length > 0);
    assert.equal(view.ended, false);
    assert.equal(controller.getPrompt(at(120)), null);
  });

  it("does nothing when E is pressed out of range or at a sleeping NPC", () => {
    const { controller } = setup();
    controller.press(at(300));
    controller.press(at(120, "sleep"));
    assert.equal(controller.getView(), null);
  });

  it("lets the player pick a topic and then a response", () => {
    const { controller } = setup();
    controller.press(at(120));
    controller.choose({ type: "topic", topicId: "village-history" }, at(120));

    const topicView = controller.getView()!;
    assert.equal(topicView.topicId, "village-history");
    assert.ok(topicView.responses.some((r) => r.id === "about-well"));

    controller.choose({ type: "response", responseId: "about-well" }, at(120));
    assert.equal(controller.getView()!.topicId, "old-well");
  });

  it("ends with a farewell, applies its effect, and E dismisses it", () => {
    const { controller, interaction, relationships } = setup();
    const before = relationships.getRelationship(ROWAN, PLAYER_ID).familiarity;

    controller.press(at(120));
    controller.choose(
      { type: "response", responseId: GOODBYE_RESPONSE_ID },
      at(120),
    );

    const view = controller.getView()!;
    assert.equal(view.ended, true);
    assert.equal(interaction.getActive(), null);
    assert.ok(
      relationships.getRelationship(ROWAN, PLAYER_ID).familiarity > before,
    );

    // Choices on a finished conversation are ignored; E dismisses it.
    controller.choose({ type: "topic", topicId: "village-history" }, at(120));
    assert.equal(controller.getView(), view);
    controller.press(at(120));
    assert.equal(controller.getView(), null);
  });

  it("ignores E while a conversation is open", () => {
    const { controller } = setup();
    controller.press(at(120));
    const view = controller.getView();
    controller.press(at(120));
    assert.equal(controller.getView(), view);
  });

  it("closes the conversation when the player walks out of range", () => {
    const { controller, interaction } = setup();
    controller.press(at(120));

    controller.update(at(130));
    assert.ok(controller.getView());

    controller.update(at(300));
    assert.equal(controller.getView(), null);
    assert.equal(interaction.getActive(), null);
  });

  it("also clears a finished conversation when the player walks away", () => {
    const { controller } = setup();
    controller.press(at(120));
    controller.choose(
      { type: "response", responseId: GOODBYE_RESPONSE_ID },
      at(120),
    );
    controller.update(at(300));
    assert.equal(controller.getView(), null);
  });

  it("closes a conversation if a choice arrives after the player left", () => {
    const { controller, interaction } = setup();
    controller.press(at(120));
    controller.choose({ type: "topic", topicId: "village-history" }, at(300));
    assert.equal(controller.getView(), null);
    assert.equal(interaction.getActive(), null);
  });

  it("closes without a goodbye and without a relationship change", () => {
    const { controller, interaction, relationships } = setup();
    const before = relationships.getRelationship(ROWAN, PLAYER_ID);
    controller.press(at(120));
    controller.choose({ type: "close" }, at(120));

    assert.equal(controller.getView(), null);
    assert.equal(interaction.getActive(), null);
    assert.deepEqual(relationships.getRelationship(ROWAN, PLAYER_ID), before);
  });

  it("can start a new conversation after closing one", () => {
    const { controller } = setup();
    controller.press(at(120));
    controller.close();
    controller.press(at(120));
    assert.ok(controller.getView());
  });

  it("gives the UI a frozen copy, not live game data", () => {
    const { controller } = setup();
    controller.press(at(120));
    const view = controller.getView()!;
    assert.ok(Object.isFrozen(view));
    assert.ok(Object.isFrozen(view.lines));
    assert.ok(Object.isFrozen(view.topics));
  });
});
