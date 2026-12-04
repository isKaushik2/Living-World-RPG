import * as Phaser from "phaser";

type Direction = "down" | "up" | "left" | "right";

const PLAYER_SPEED = 120;
const WALK_FRAME_DURATION_MS = 160;
const DIRECTIONS: Direction[] = ["down", "up", "left", "right"];

/**
 * The player character: sprite, pixel-art textures, keyboard input,
 * movement and walking animation.
 */
export class Player {
  /** The Phaser sprite. Other systems (camera, collisions) use this. */
  readonly sprite: Phaser.Physics.Arcade.Sprite;

  private readonly cursors: Phaser.Types.Input.Keyboard.CursorKeys;
  private readonly wasd: Record<
    "W" | "A" | "S" | "D",
    Phaser.Input.Keyboard.Key
  >;
  private facing: Direction = "down";

  constructor(scene: Phaser.Scene, x: number, y: number) {
    const keyboard = scene.input.keyboard;
    if (!keyboard) {
      throw new Error("Keyboard input is not available.");
    }

    // Phaser removes these keys automatically when the scene shuts down.
    this.cursors = keyboard.createCursorKeys();
    this.wasd = keyboard.addKeys("W,A,S,D") as Record<
      "W" | "A" | "S" | "D",
      Phaser.Input.Keyboard.Key
    >;

    this.sprite = scene.physics.add.sprite(x, y, "player-down-0");
    this.sprite.setCollideWorldBounds(true);
    this.sprite.setDepth(5);

    // Small collision box around the feet
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(18, 14);
    body.setOffset(7, 16);
    body.setMaxVelocity(200, 200);
  }

  /**
   * Draws the 8 player textures (4 directions x 2 walking poses).
   * Call once, before creating a Player.
   */
  static createTextures(scene: Phaser.Scene): void {
    if (scene.textures.exists("player-down-0")) return;

    const drawCharacter = (key: string, direction: Direction, step: number) => {
      const g = scene.make.graphics({});

      const pixel = (
        x: number,
        y: number,
        width: number,
        height: number,
        color: number,
      ) => {
        g.fillStyle(color);
        g.fillRect(x, y, width, height);
      };

      // Shadow
      pixel(8, 28, 16, 3, 0x45623a);

      // Hair
      pixel(9, 4, 14, 5, 0x38251c);
      pixel(7, 7, 18, 5, 0x38251c);

      // Face
      pixel(9, 9, 14, 9, 0xf1bd91);

      if (direction === "up") {
        // Back of head
        pixel(7, 6, 18, 14, 0x38251c);
        pixel(9, 17, 14, 3, 0x38251c);
      } else if (direction === "left") {
        // Hair at the back of the head (right side)
        pixel(17, 6, 9, 13, 0x38251c);

        // Side-facing face
        pixel(7, 10, 12, 8, 0xf1bd91);

        // Eye facing left
        pixel(9, 12, 2, 2, 0x282828);
      } else if (direction === "right") {
        // Hair at the back of the head (left side)
        pixel(6, 6, 9, 13, 0x38251c);

        // Side-facing face
        pixel(13, 10, 12, 8, 0xf1bd91);

        // Eye facing right
        pixel(21, 12, 2, 2, 0x282828);
      } else {
        // Front-facing eyes
        pixel(12, 13, 2, 2, 0x282828);
        pixel(19, 13, 2, 2, 0x282828);
      }

      // Shirt
      pixel(8, 18, 16, 8, 0x3d79c5);

      // Arms
      pixel(6, 19, 4, 7, 0xf1bd91);
      pixel(22, 19, 4, 7, 0xf1bd91);

      // Animate both legs by alternating their positions
      if (step === 0) {
        pixel(10, 25, 5, 5, 0x333d57);
        pixel(18, 25, 5, 5, 0x333d57);

        pixel(9, 29, 6, 2, 0x30251f);
        pixel(17, 29, 6, 2, 0x30251f);
      } else {
        pixel(8, 24, 5, 6, 0x333d57);
        pixel(19, 26, 5, 4, 0x333d57);

        pixel(7, 29, 6, 2, 0x30251f);
        pixel(19, 29, 6, 2, 0x30251f);
      }

      g.generateTexture(key, 32, 32);
      g.destroy();
    };

    for (const direction of DIRECTIONS) {
      drawCharacter(`player-${direction}-0`, direction, 0);
      drawCharacter(`player-${direction}-1`, direction, 1);
    }
  }

  /** Reads the keyboard, moves the player and picks the walking frame. */
  update(now: number): void {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;

    body.setVelocity(0);

    let isMoving = false;

    if (this.wasd.A.isDown || this.cursors.left.isDown) {
      body.setVelocityX(-PLAYER_SPEED);
      this.facing = "left";
      isMoving = true;
    } else if (this.wasd.D.isDown || this.cursors.right.isDown) {
      body.setVelocityX(PLAYER_SPEED);
      this.facing = "right";
      isMoving = true;
    }

    if (this.wasd.W.isDown || this.cursors.up.isDown) {
      body.setVelocityY(-PLAYER_SPEED);
      this.facing = "up";
      isMoving = true;
    } else if (this.wasd.S.isDown || this.cursors.down.isDown) {
      body.setVelocityY(PLAYER_SPEED);
      this.facing = "down";
      isMoving = true;
    }

    // Normalize diagonal movement so it is not faster than straight movement
    body.velocity.normalize().scale(PLAYER_SPEED);

    // Switch between two walking poses while moving
    const frame = isMoving ? Math.floor(now / WALK_FRAME_DURATION_MS) % 2 : 0;

    this.sprite.setTexture(`player-${this.facing}-${frame}`);
  }
}
