import type * as Phaser from "phaser";
import type { Player } from "../entities/Player";
import type { Villager } from "../entities/Villager";

/**
 * Keeps all collision rules in one place.
 *
 * - World builders call addObstacle() for every solid object.
 * - The scene calls enableCollisions() once the characters exist.
 */
export class CollisionSystem {
  private readonly scene: Phaser.Scene;
  private readonly obstacles: Phaser.Physics.Arcade.StaticGroup;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.obstacles = scene.physics.add.staticGroup();
  }

  /**
   * Makes a game object solid. Usually an invisible rectangle/ellipse placed
   * where the collision area should be (e.g. a tree trunk).
   */
  addObstacle(obstacle: Phaser.GameObjects.GameObject): void {
    // `true` = static body: it never moves
    this.scene.physics.add.existing(obstacle, true);
    this.obstacles.add(obstacle);
  }

  /** Connects the player and villagers to the obstacles and to each other. */
  enableCollisions(player: Player, villagers: Villager[]): void {
    const { physics } = this.scene;

    // The player cannot walk through obstacles
    physics.add.collider(player.sprite, this.obstacles);

    for (const villager of villagers) {
      // Villagers respect obstacles
      physics.add.collider(villager.sprite, this.obstacles);

      // Player and villager cannot overlap
      physics.add.collider(player.sprite, villager.sprite);
    }
  }
}
