import type * as Phaser from "phaser";
import type { CollisionSystem } from "../systems/CollisionSystem";

export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 1200;

const GRASS_TEXTURE_KEY = "grass";

// Pond position and size (used for both drawing and collision)
const POND = { x: 1150, y: 300, width: 240, height: 150 };

/**
 * The ground of the village: grass, dirt paths and the pond.
 * Trees, houses and fences live in Environment.ts.
 */
export class VillageMap {
  private readonly scene: Phaser.Scene;
  private readonly collisions: CollisionSystem;

  constructor(scene: Phaser.Scene, collisions: CollisionSystem) {
    this.scene = scene;
    this.collisions = collisions;
  }

  create(): void {
    this.createGrass();
    this.createPathsAndPond();
    this.createPondCollision();
  }

  private createGrass(): void {
    if (!this.scene.textures.exists(GRASS_TEXTURE_KEY)) {
      const graphics = this.scene.make.graphics({});

      graphics.fillStyle(0x70a85b);
      graphics.fillRect(0, 0, 32, 32);

      graphics.fillStyle(0x629b50);
      graphics.fillRect(5, 8, 2, 2);
      graphics.fillRect(22, 19, 2, 2);
      graphics.fillRect(13, 27, 2, 2);

      graphics.generateTexture(GRASS_TEXTURE_KEY, 32, 32);
      graphics.destroy();
    }

    // Repeat the small grass tile across the whole world
    this.scene.add
      .tileSprite(0, 0, WORLD_WIDTH, WORLD_HEIGHT, GRASS_TEXTURE_KEY)
      .setOrigin(0, 0);
  }

  private createPathsAndPond(): void {
    const map = this.scene.add.graphics();

    // Dirt pathway
    map.fillStyle(0xb58a55);
    map.fillRect(0, 430, 1600, 100);
    map.fillRect(700, 200, 100, 700);

    // Pond
    map.fillStyle(0x397fa8);
    map.fillEllipse(POND.x, POND.y, POND.width, POND.height);

    // Pond edge
    map.lineStyle(8, 0x789b53);
    map.strokeEllipse(POND.x, POND.y, POND.width, POND.height);

    // Small pond highlights
    map.fillStyle(0x75b9d1);
    map.fillEllipse(1100, 280, 45, 12);
    map.fillEllipse(1190, 320, 30, 9);

    map.setDepth(1);
  }

  /** Invisible collision area for the pond */
  private createPondCollision(): void {
    const pondObstacle = this.scene.add.ellipse(
      POND.x,
      POND.y,
      POND.width,
      POND.height,
      0xffffff,
      0,
    );

    this.collisions.addObstacle(pondObstacle);
  }
}
