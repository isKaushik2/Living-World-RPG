import type * as Phaser from "phaser";
import type { NavigationSystem } from "../ai/NavigationSystem";
import type {
  DailySchedule,
  NpcActivity,
  NpcData,
  PlaceId,
  ScheduleEntry,
} from "../data/npcTypes";
import type { WorldPoint } from "../data/villagePlaces";

const VILLAGER_TEXTURE_KEY = "villager";
export const VILLAGER_WALK_SPEED = 45;

/** Within this many pixels of a waypoint counts as having reached it. */
const ARRIVE_DISTANCE = 6;

/** How often (ms) progress is measured while walking. */
export const STUCK_CHECK_MS = 1000;
/** Moving less than this many pixels between two checks is a failed check. */
const STUCK_MIN_MOVE = 10;
/** After this many failed checks in a row, stop briefly and try again. */
export const STUCK_FAILED_CHECKS = 3;
/** How long (ms) to stand still before retrying the same waypoint. */
export const STUCK_PAUSE_MS = 600;

/**
 * A villager NPC: sprite, name label, physics, and schedule-driven walking.
 *
 * Each frame the scene tells it what it is scheduled to be doing. If that
 * place is not where the villager is, it asks NavigationSystem for the
 * waypoints and walks them one by one at VILLAGER_WALK_SPEED. There is no
 * random wandering: the only thing that ever sets its velocity is the route.
 *
 * Phaser is imported as a type only, so this file can be loaded by the
 * Node test runner with a fake scene.
 */
export class Villager {
  readonly id: string;
  readonly name: string;
  /** The Phaser sprite. Collisions use this. */
  readonly sprite: Phaser.Physics.Arcade.Sprite;

  /** The NPC's daily schedule (read only; the scene looks entries up in it). */
  readonly schedule: DailySchedule;

  private readonly label: Phaser.GameObjects.Text;
  private readonly navigation: NavigationSystem;

  /**
   * Own copies of the runtime values, so the shared NpcData object (for
   * example `elderRowan`) is never modified.
   */
  private activity: NpcActivity;
  /** The place the villager is standing at, or null while walking. */
  private placeId: PlaceId | null;

  /** Waypoints still to walk, first one is the current target. */
  private route: WorldPoint[] = [];
  private destinationId: PlaceId | null = null;

  // Stuck detection
  private stuckCheckTime = 0;
  private stuckX = 0;
  private stuckY = 0;
  private failedChecks = 0;
  private pauseUntil = 0;

  /** "from->to" of the last missing route we warned about (warn once). */
  private warnedRoute: string | null = null;

  constructor(scene: Phaser.Scene, npc: NpcData, navigation: NavigationSystem) {
    this.id = npc.profile.id;
    this.name = npc.profile.name;
    this.schedule = npc.profile.schedule;
    this.navigation = navigation;
    this.activity = npc.state.currentActivity;
    this.placeId = npc.state.currentLocation.placeId;

    // Spawn where the NPC's saved state says it currently is
    const { x, y } = npc.state.currentLocation;

    this.sprite = scene.physics.add.sprite(x, y, VILLAGER_TEXTURE_KEY);
    this.sprite.setCollideWorldBounds(true);
    this.sprite.setDepth(y);

    // Small collision box around the feet
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(18, 14);
    body.setOffset(7, 16);
    body.setMaxVelocity(50, 50);

    // Name shown above the villager
    this.label = scene.add
      .text(x, y - 25, this.name, {
        fontSize: "12px",
        color: "#ffffff",
        backgroundColor: "#263b25",
        padding: { x: 5, y: 3 },
      })
      .setOrigin(0.5);
    this.label.setDepth(1000);
  }

  /** Draws the villager's pixel-art texture. Call once before creating villagers. */
  static createTexture(scene: Phaser.Scene): void {
    if (scene.textures.exists(VILLAGER_TEXTURE_KEY)) return;

    const graphics = scene.make.graphics({});

    // Shadow
    graphics.fillStyle(0x45623a);
    graphics.fillRect(8, 28, 16, 3);

    // Hair
    graphics.fillStyle(0x57402c);
    graphics.fillRect(8, 5, 16, 9);

    // Face
    graphics.fillStyle(0xe8b98f);
    graphics.fillRect(9, 10, 14, 9);

    // Eyes
    graphics.fillStyle(0x282828);
    graphics.fillRect(12, 13, 2, 2);
    graphics.fillRect(19, 13, 2, 2);

    // Shirt
    graphics.fillStyle(0x5c9b57);
    graphics.fillRect(7, 19, 18, 8);

    // Arms
    graphics.fillStyle(0xe8b98f);
    graphics.fillRect(5, 20, 3, 6);
    graphics.fillRect(24, 20, 3, 6);

    // Legs
    graphics.fillStyle(0x454b60);
    graphics.fillRect(10, 26, 5, 5);
    graphics.fillRect(18, 26, 5, 5);

    graphics.generateTexture(VILLAGER_TEXTURE_KEY, 32, 32);
    graphics.destroy();
  }

  /** What the villager is currently doing (from the last schedule entry). */
  getActivity(): NpcActivity {
    return this.activity;
  }

  /** The place the villager is standing at, or null while walking. */
  getPlaceId(): PlaceId | null {
    return this.placeId;
  }

  /** True while a route is being walked. */
  isWalking(): boolean {
    return this.route.length > 0;
  }

  /**
   * Called every frame by the scene.
   *
   * @param now   Scene time in milliseconds.
   * @param entry What the villager should be doing now (a schedule entry or
   *              a decision), or null if nothing is wanted (the villager
   *              then keeps doing what it is doing).
   */
  update(
    now: number,
    entry: Pick<ScheduleEntry, "activity" | "placeId"> | null,
  ): void {
    if (entry) this.activity = entry.activity;

    // Idle and not at the scheduled place: plan a walk. If the schedule
    // changes mid-walk, the current route is finished first, then this
    // runs again from the place he arrived at.
    if (this.route.length === 0 && entry && entry.placeId !== this.placeId) {
      this.startWalking(entry.placeId, now);
    }

    if (this.route.length > 0) {
      this.followRoute(now);
    }

    // Keep the name above the villager
    this.label.setPosition(this.sprite.x, this.sprite.y - 25);

    // Characters lower on the screen are drawn in front
    this.sprite.setDepth(this.sprite.y);
  }

  /**
   * Moves the villager at the given velocity (pixels per second).
   * Only the route-following code below calls this.
   */
  setMovement(velocityX: number, velocityY: number): void {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setVelocity(velocityX, velocityY);
  }

  private startWalking(destinationId: PlaceId, now: number): void {
    if (this.placeId === null) return; // origin unknown: no route can be found

    const route = this.navigation.getRoute(this.placeId, destinationId);

    if (!route || route.length === 0) {
      const key = `${this.placeId}->${destinationId}`;
      if (this.warnedRoute !== key) {
        console.warn(`${this.name}: no route from ${key}. Staying put.`);
        this.warnedRoute = key;
      }
      return;
    }

    this.route = route;
    this.destinationId = destinationId;
    this.placeId = null; // on the way
    this.failedChecks = 0;
    this.pauseUntil = 0;
    this.markProgress(now);
  }

  private followRoute(now: number): void {
    // Standing still briefly after being stuck. Velocity is already zero.
    if (now < this.pauseUntil) return;

    const target = this.route[0];
    const dx = target.x - this.sprite.x;
    const dy = target.y - this.sprite.y;
    const distance = Math.hypot(dx, dy);

    if (distance <= ARRIVE_DISTANCE) {
      this.route.shift();

      if (this.route.length > 0) {
        // Reached a waypoint: aim at the next one straight away.
        this.followRoute(now);
        return;
      }

      // Final waypoint: stop exactly on the standing point. reset() zeroes
      // the velocity and removes the last few pixels of error.
      const body = this.sprite.body as Phaser.Physics.Arcade.Body;
      body.reset(target.x, target.y);
      this.placeId = this.destinationId;
      this.destinationId = null;
      return;
    }

    // Unit direction times speed, so diagonals are not faster.
    this.setMovement(
      (dx / distance) * VILLAGER_WALK_SPEED,
      (dy / distance) * VILLAGER_WALK_SPEED,
    );

    this.checkStuck(now);
  }

  /**
   * Every STUCK_CHECK_MS, check that the villager really moved. After
   * STUCK_FAILED_CHECKS failed checks in a row, stand still for
   * STUCK_PAUSE_MS and then carry on toward the SAME waypoint (for example
   * the player may have been in the way). The villager is never moved
   * except by walking.
   */
  private checkStuck(now: number): void {
    if (now - this.stuckCheckTime < STUCK_CHECK_MS) return;

    const moved = Math.hypot(
      this.sprite.x - this.stuckX,
      this.sprite.y - this.stuckY,
    );
    this.markProgress(now);

    if (moved >= STUCK_MIN_MOVE) {
      this.failedChecks = 0;
      return;
    }

    this.failedChecks += 1;
    if (this.failedChecks < STUCK_FAILED_CHECKS) return;

    this.failedChecks = 0;
    this.setMovement(0, 0);
    this.pauseUntil = now + STUCK_PAUSE_MS;
    // Measure again from when the pause ends, so standing still during the
    // pause does not count as another failed check.
    this.stuckCheckTime = this.pauseUntil;
  }

  private markProgress(now: number): void {
    this.stuckCheckTime = now;
    this.stuckX = this.sprite.x;
    this.stuckY = this.sprite.y;
  }
}
