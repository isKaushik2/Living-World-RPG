import * as Phaser from "phaser";
import { Player } from "../entities/Player";
import { Villager } from "../entities/Villager";
import { VillageMap, WORLD_WIDTH, WORLD_HEIGHT } from "../world/VillageMap";
import { Environment } from "../world/Environment";
import { CollisionSystem } from "../systems/CollisionSystem";
import { GameClock } from "../systems/GameClock";
import { NavigationSystem } from "../ai/NavigationSystem";
import { ScheduleSystem } from "../ai/ScheduleSystem";
import { NeedsSystem, resolveEffectiveActivity } from "../ai/NeedsSystem";
import { DecisionSystem } from "../ai/DecisionSystem";
import { DialogueSystem } from "../ai/DialogueSystem";
import { InteractionSystem } from "../ai/InteractionSystem";
import { MemorySystem } from "../ai/MemorySystem";
import { QuestSystem } from "../ai/QuestSystem";
import { RelationshipSystem } from "../ai/RelationshipSystem";
import { elderRowan } from "../data/npcs/elderRowan";
import { elderRowanDialogue } from "../data/npcs/elderRowanDialogue";
import { theForgottenRecord } from "../data/quests/theForgottenRecord";
import type { InteractionInput } from "../data/interactionTypes";
import type { NpcData } from "../data/npcTypes";
import { ConversationController } from "../interaction/ConversationController";
import {
  CONVERSATION_CHOICE_EVENT,
  CONVERSATION_VIEW_EVENT,
} from "../interaction/conversationView";
import type {
  ConversationChoice,
  ConversationView,
} from "../interaction/conversationView";
import {
  NPC_DEBUG_EVENT,
  NpcDebugPublisher,
  buildNpcDebugSnapshot,
} from "../debug/npcDebug";
import type { NpcDebugSnapshot } from "../debug/npcDebug";

/** Camera zoom. Shared because the HUD position maths below depends on it. */
const CAMERA_ZOOM = 2;

/** Draw order for the clock: higher than every world object (max about 1200). */
const CLOCK_DEPTH = 2000;

/**
 * The main (and currently only) scene.
 *
 * It does not contain any game details itself. It only creates the pieces in
 * the right order, connects them, and calls their update() every frame.
 */
export class MainScene extends Phaser.Scene {
  private player!: Player;
  private villagers: Villager[] = [];

  private clock!: GameClock;
  private readonly scheduleSystem = new ScheduleSystem();
  private readonly navigationSystem = new NavigationSystem();
  private needsSystem!: NeedsSystem;
  private decisionSystem!: DecisionSystem;
  /** Sends read-only NPC snapshots to the React debug panel. */
  private debugPublisher!: NpcDebugPublisher;
  private conversation!: ConversationController;
  private interactKey!: Phaser.Input.Keyboard.Key;
  private closeKey!: Phaser.Input.Keyboard.Key;
  private promptText!: Phaser.GameObjects.Text;
  /** Last conversation view sent to React (only changes are sent). */
  private lastPublishedView: ConversationView | null = null;
  private clockText!: Phaser.GameObjects.Text;
  /** The text currently shown, so we only redraw the text when it changes. */
  private lastClockLabel = "";

  constructor() {
    super("MainScene");
  }

  create() {
    // 1. Textures must exist before sprites that use them are created.
    Player.createTextures(this);
    Villager.createTexture(this);

    this.physics.world.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // 2. The collision system owns the group of solid obstacles.
    //    The world builders register their solid objects with it.
    const collisions = new CollisionSystem(this);

    // 3. The world: terrain first, then trees/houses/fences.
    new VillageMap(this, collisions).create();
    new Environment(this, collisions).create();

    // 4. Characters
    this.player = new Player(this, 400, 300);

    const npcs: NpcData[] = [elderRowan];
    this.villagers = npcs.map(
      (npc) => new Villager(this, npc, this.navigationSystem),
    );

    // 5. Now that everything exists, connect the collisions.
    collisions.enableCollisions(this.player, this.villagers);

    // 6. The in-game clock starts at 06:00 AM on day 1.
    this.clock = new GameClock();

    // 7. Needs: every NPC is registered with its own COPY of its starting
    //    needs, so the shared NPC data is never modified.
    this.needsSystem = new NeedsSystem();
    const startTime = this.clock.getTotalGameHours();
    for (const npc of npcs) {
      this.needsSystem.registerNpc(npc, startTime);
    }

    // 7b. Decisions: schedule by default, critical needs override it.
    this.decisionSystem = new DecisionSystem(this.navigationSystem);
    for (const npc of npcs) {
      this.decisionSystem.registerNpc(npc);
    }

    // 8. Debug panel feed: read-only snapshots go out on the game's event
    //    emitter, which Phaser clears when the game is destroyed.
    this.debugPublisher = new NpcDebugPublisher(
      () => this.readNpcDebugSnapshot(elderRowan.profile.id),
      (snapshot) => this.game.events.emit(NPC_DEBUG_EVENT, snapshot),
    );
    this.debugPublisher.publishNow(this.time.now);

    this.setupInteraction(npcs);

    this.setupCamera();
    this.createHud();
    this.createClockDisplay();
    this.createPrompt();
  }

  /**
   * Talking to NPCs. The systems below are the authority; the scene only
   * gives them plain positions, forwards E / the UI's choices, and publishes
   * the resulting view.
   */
  private setupInteraction(npcs: NpcData[]) {
    const relationships = new RelationshipSystem();
    const memory = new MemorySystem();
    const dialogue = new DialogueSystem({
      relationships,
      memory,
      needs: this.needsSystem,
    });
    const quests = new QuestSystem({ relationships, memory }, [
      theForgottenRecord,
    ]);
    const interaction = new InteractionSystem({
      dialogue,
      relationships,
      memory,
      needs: this.needsSystem,
      quests,
    });

    for (const npc of npcs) {
      relationships.registerNpc(npc);
      memory.registerNpc(npc);
      dialogue.registerNpc(
        npc,
        npc.profile.id === elderRowanDialogue.npcId
          ? elderRowanDialogue
          : undefined,
      );
      interaction.registerNpc(npc);
    }

    this.conversation = new ConversationController({
      interaction,
      dialogue,
      relationships,
      memory,
      quests,
    });

    const keyboard = this.input.keyboard!;
    this.interactKey = keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E);
    this.closeKey = keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ESC);

    // Choices from the React panel arrive on the game's event emitter.
    this.game.events.on(CONVERSATION_CHOICE_EVENT, this.handleChoice, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(CONVERSATION_CHOICE_EVENT, this.handleChoice, this);
    });
  }

  private handleChoice(choice: ConversationChoice) {
    this.conversation.choose(choice, this.buildInteractionInput());
    this.publishConversation();
  }

  /** Plain positions and activities only: no Phaser objects leave the scene. */
  private buildInteractionInput(): InteractionInput {
    return {
      nowGameHours: this.clock.getTotalGameHours(),
      player: { x: this.player.sprite.x, y: this.player.sprite.y },
      npcs: this.villagers.map((villager) => ({
        npcId: villager.id,
        location: {
          x: villager.sprite.x,
          y: villager.sprite.y,
          placeId: villager.getPlaceId(),
        },
        activity: this.needsSystem.getCurrentActivity(villager.id),
      })),
    };
  }

  private updateInteraction() {
    const input = this.buildInteractionInput();

    this.conversation.update(input);
    if (Phaser.Input.Keyboard.JustDown(this.interactKey)) {
      this.conversation.press(input);
    }
    if (Phaser.Input.Keyboard.JustDown(this.closeKey)) {
      this.conversation.close();
    }

    this.publishConversation();

    const prompt = this.conversation.getPrompt(input);
    this.promptText.setVisible(prompt !== null);
    if (prompt !== null && this.promptText.text !== prompt) {
      this.promptText.setText(prompt);
    }
  }

  private publishConversation() {
    const view = this.conversation.getView();
    if (view === this.lastPublishedView) return;
    this.lastPublishedView = view;
    this.game.events.emit(CONVERSATION_VIEW_EVENT, view);
  }

  /** "Press E to talk" near the bottom of the screen. Hidden until needed. */
  private createPrompt() {
    const { x, y } = this.screenToHudPosition(
      this.cameras.main.width / 2,
      this.cameras.main.height - 24,
    );
    this.promptText = this.add
      .text(x, y, "", {
        fontSize: "16px",
        color: "#ffffff",
        fontStyle: "bold",
        backgroundColor: "#263b25",
        padding: { x: 10, y: 6 },
      })
      .setOrigin(0.5, 1)
      .setScale(1 / CAMERA_ZOOM)
      .setScrollFactor(0)
      .setDepth(CLOCK_DEPTH)
      .setVisible(false);
  }

  update(_time: number, delta: number) {
    // Advance the in-game clock (delta = milliseconds since the last frame).
    this.clock.update(delta);

    // Use the scene clock, exactly like the original single-file version.
    const now = this.time.now;

    this.player.update(now);

    // What is each villager scheduled to be doing, and what should it do?
    const hour = this.clock.getHour();
    const gameHours = this.clock.getTotalGameHours();
    for (const villager of this.villagers) {
      const entry = this.scheduleSystem.getEntryAtHour(villager.schedule, hour);
      const decision = this.decisionSystem.decide(villager.id, {
        nowGameHours: gameHours,
        scheduledEntry: entry,
        currentPlaceId: villager.getPlaceId(),
        isWalking: villager.isWalking(),
        needs: this.needsSystem.getAssessment(villager.id),
      });
      villager.update(now, decision);

      // Needs follow what the villager is REALLY doing: walking, or not
      // being at the decided place, counts as an errand.
      this.needsSystem.updateNpc(
        villager.id,
        gameHours,
        resolveEffectiveActivity({
          actualActivity: villager.getActivity(),
          scheduledPlaceId: decision.placeId,
          currentPlaceId: villager.getPlaceId(),
          isWalking: villager.isWalking(),
        }),
      );
    }

    this.updateInteraction();
    this.updateClockDisplay();

    // Throttled: does real work only a few times per second.
    this.debugPublisher.publishIfDue(now);
  }

  /**
   * Reads the NPC's current values from the existing systems (nothing is
   * written or settled) and returns them as a frozen plain-data snapshot.
   */
  private readNpcDebugSnapshot(npcId: string): NpcDebugSnapshot | null {
    const villager = this.villagers.find((v) => v.id === npcId);
    if (!villager || !this.needsSystem.hasNpc(npcId)) return null;

    return buildNpcDebugSnapshot({
      npcId,
      name: villager.name,
      activity: this.needsSystem.getCurrentActivity(npcId),
      placeId: villager.getPlaceId(),
      assessment: this.needsSystem.getAssessment(npcId),
    });
  }

  private setupCamera() {
    const camera = this.cameras.main;

    camera.startFollow(this.player.sprite);
    camera.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    camera.setZoom(CAMERA_ZOOM);
  }

  /** On-screen text (kept exactly as it was in the original code). */
  private createHud() {
    this.add
      .text(20, 20, "LIVING WORLD RPG", {
        fontSize: "22px",
        color: "#ffffff",
        fontStyle: "bold",
        backgroundColor: "#00000088",
        padding: { x: 10, y: 6 },
      })
      .setScrollFactor(0)
      .setDepth(10);

    this.add
      .text(20, 60, "WASD / Arrow Keys to move", {
        fontSize: "14px",
        color: "#ffffff",
        backgroundColor: "#00000088",
        padding: { x: 8, y: 5 },
      })
      .setScrollFactor(0)
      .setDepth(10);
  }

  /** Creates the clock text in the top-right corner. Created once, then reused. */
  private createClockDisplay() {
    const margin = 20;
    const camera = this.cameras.main;

    // Right edge of the text goes `margin` pixels from the right of the screen.
    const { x, y } = this.screenToHudPosition(camera.width - margin, margin);

    const label = this.getClockLabel();
    this.lastClockLabel = label;

    this.clockText = this.add
      .text(x, y, label, {
        fontSize: "16px",
        color: "#ffffff",
        fontStyle: "bold",
        backgroundColor: "#00000088",
        padding: { x: 10, y: 6 },
        align: "right",
      })
      .setOrigin(1, 0) // anchor at the top-right corner of the text
      .setScale(1 / CAMERA_ZOOM) // cancel the camera zoom so it appears at 16px
      .setScrollFactor(0) // stay fixed on screen while the camera follows the player
      .setDepth(CLOCK_DEPTH);
  }

  /** Redraws the clock text, but only when the displayed text actually changed. */
  private updateClockDisplay() {
    const label = this.getClockLabel();

    if (label !== this.lastClockLabel) {
      this.clockText.setText(label);
      this.lastClockLabel = label;
    }
  }

  /** Two lines: the day, then the time. For example "Day 1" / "06:00 AM". */
  private getClockLabel(): string {
    return `Day ${this.clock.getDay()}\n${this.clock.getFormattedTime()}`;
  }

  /**
   * Converts a position on the visible game screen into the x/y to give a
   * game object that uses setScrollFactor(0).
   *
   * Why this is needed: Phaser applies the camera zoom around the centre of
   * the screen, even to scroll-factor-0 objects. With zoom 2, an object at
   * (20, 20) would appear off-screen, so we pre-compensate here.
   */
  private screenToHudPosition(screenX: number, screenY: number) {
    const { width, height } = this.cameras.main;
    const centerX = width / 2;
    const centerY = height / 2;

    return {
      x: centerX + (screenX - centerX) / CAMERA_ZOOM,
      y: centerY + (screenY - centerY) / CAMERA_ZOOM,
    };
  }
}
