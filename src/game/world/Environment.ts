import type * as Phaser from "phaser";
import type { CollisionSystem } from "../systems/CollisionSystem";

// [x, y] positions of all trees
const TREE_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [100, 120],
  [200, 150],
  [350, 100],
  [500, 140],
  [900, 100],
  [1050, 130],
  [1350, 100],
  [1500, 180],
  [150, 650],
  [300, 750],
  [500, 850],
  [900, 750],
  [1100, 650],
  [1400, 750],
  [1500, 950],
  [300, 1050],
];

const HOUSES: ReadonlyArray<{ x: number; y: number; name: string }> = [
  { x: 350, y: 350, name: "Player's Home" },
  { x: 950, y: 550, name: "Old Village House" },
];

/**
 * Solid objects that decorate the village: trees, houses and fences.
 *
 * Objects are drawn by their vertical position (depth), and each one gets an
 * invisible collision area registered with the CollisionSystem.
 */
export class Environment {
  private readonly scene: Phaser.Scene;
  private readonly collisions: CollisionSystem;

  constructor(scene: Phaser.Scene, collisions: CollisionSystem) {
    this.scene = scene;
    this.collisions = collisions;
  }

  create(): void {
    for (const [x, y] of TREE_POSITIONS) {
      this.createTree(x, y);
    }

    for (const house of HOUSES) {
      this.createHouse(house.x, house.y, house.name);
    }

    this.createGardenFence();
  }

  private createTree(x: number, y: number): void {
    const tree = this.scene.add.container(x, y);

    // Tree shadow
    const shadow = this.scene.add.ellipse(0, 17, 45, 17, 0x45623a, 0.5);

    // Trunk
    const trunk = this.scene.add.rectangle(0, 8, 15, 25, 0x80502e);

    // Leaves
    const leaves = this.scene.add.circle(0, -12, 25, 0x397a39);

    const highlight = this.scene.add.circle(-8, -20, 12, 0x559c48);

    tree.add([shadow, trunk, leaves, highlight]);

    // Trees are drawn according to their vertical position
    tree.setDepth(y);

    // Invisible collision area at the trunk
    const obstacle = this.scene.add.rectangle(x, y + 8, 18, 18, 0xffffff, 0);
    this.collisions.addObstacle(obstacle);
  }

  private createHouse(x: number, y: number, name: string): void {
    const house = this.scene.add.container(x, y);

    // House shadow
    const shadow = this.scene.add.rectangle(5, 35, 120, 65, 0x30452b, 0.35);

    // Main wooden walls
    const walls = this.scene.add.rectangle(0, 20, 110, 65, 0xd8b17a);

    // Roof
    const roof = this.scene.add.triangle(0, -25, -65, 35, 65, 35, 0, 0x914b38);

    // Door
    const door = this.scene.add.rectangle(0, 40, 20, 32, 0x69432c);

    // Windows
    const window1 = this.scene.add.rectangle(-35, 15, 18, 18, 0x83c5d9);
    const window2 = this.scene.add.rectangle(35, 15, 18, 18, 0x83c5d9);

    // House name
    const label = this.scene.add
      .text(0, 65, name, {
        fontSize: "12px",
        color: "#ffffff",
        backgroundColor: "#00000088",
        padding: { x: 5, y: 3 },
      })
      .setOrigin(0.5);

    house.add([shadow, walls, roof, door, window1, window2, label]);

    house.setDepth(y + 100);

    // Invisible collision area
    const obstacle = this.scene.add.rectangle(x, y + 15, 105, 65, 0xffffff, 0);
    this.collisions.addObstacle(obstacle);
  }

  private createFence(x: number, y: number, horizontal = true): void {
    const fence = this.scene.add.rectangle(
      x,
      y,
      horizontal ? 48 : 12,
      horizontal ? 12 : 48,
      0x9b683b,
    );

    fence.setDepth(y);

    // The fence itself is the collision area
    this.collisions.addObstacle(fence);
  }

  /** A U-shaped wooden garden fence */
  private createGardenFence(): void {
    for (let x = 250; x <= 450; x += 48) {
      this.createFence(x, 600);
    }

    for (let y = 600; y <= 700; y += 48) {
      this.createFence(250, y, false);
      this.createFence(450, y, false);
    }
  }
}
