/** Default speed: 60 real seconds = 1 in-game hour. */
export const DEFAULT_REAL_SECONDS_PER_GAME_HOUR = 60;

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/** The clock starts at 06:00 (6 AM). */
const START_HOUR = 6;

/**
 * In-game clock.
 *
 * It does NOT use the computer's real-world clock. Time only moves forward
 * when update() is called with the real time that has passed, so pausing the
 * game (not calling update) also pauses the clock.
 *
 * Usage inside a Phaser scene:
 *
 *   private clock = new GameClock();          // 60 real seconds = 1 game hour
 *   update(_time: number, delta: number) {
 *     this.clock.update(delta);               // delta is in milliseconds
 *     console.log(this.clock.getFormattedTime());
 *   }
 */
export class GameClock {
  /** How many real-world seconds make up one in-game hour. */
  private realSecondsPerGameHour: number;

  /**
   * Minutes since midnight of the current day, from 0 up to (but not
   * including) 1440. It can have decimals, so time moves smoothly between
   * frames. The getters below round it down.
   */
  private minutesSinceMidnight: number = START_HOUR * MINUTES_PER_HOUR;

  /** Which in-game day it is. The game starts on day 1. */
  private day: number = 1;

  constructor(
    realSecondsPerGameHour: number = DEFAULT_REAL_SECONDS_PER_GAME_HOUR,
  ) {
    this.realSecondsPerGameHour = GameClock.validateSpeed(
      realSecondsPerGameHour,
    );
  }

  /**
   * Advances the clock. Call this once per frame.
   * @param delta Real time since the last frame, in milliseconds
   *              (the `delta` that Phaser passes to a scene's update()).
   */
  update(delta: number): void {
    // Ignore invalid or zero/negative values so the clock never runs backwards.
    if (!Number.isFinite(delta) || delta <= 0) return;

    const realSeconds = delta / 1000;
    const gameHoursPassed = realSeconds / this.realSecondsPerGameHour;

    this.minutesSinceMidnight += gameHoursPassed * MINUTES_PER_HOUR;

    // Passing midnight: wrap back to 00:00 and start the next day.
    // Math.floor also handles a very large delta that spans several days.
    const fullDaysPassed = Math.floor(
      this.minutesSinceMidnight / MINUTES_PER_DAY,
    );
    if (fullDaysPassed > 0) {
      this.day += fullDaysPassed;
      this.minutesSinceMidnight -= fullDaysPassed * MINUTES_PER_DAY;
    }
  }

  /** Current hour, 0-23 (24-hour format). */
  getHour(): number {
    return Math.floor(this.minutesSinceMidnight / MINUTES_PER_HOUR);
  }

  /** Current minute, 0-59. */
  getMinute(): number {
    return Math.floor(this.minutesSinceMidnight % MINUTES_PER_HOUR);
  }

  /** Current in-game day. Starts at 1 and goes up every midnight. */
  getDay(): number {
    return this.day;
  }

  /**
   * Total in-game hours since 00:00 on day 1, with decimals.
   *
   * Unlike getHour(), which wraps back to 0 every midnight, this value only
   * ever goes up as time passes (06:00 on day 1 is 6, 00:00 on day 2 is 24,
   * 06:00 on day 2 is 30). Subtract two readings to get the game time that
   * passed between them, even across midnight or several days.
   */
  getTotalGameHours(): number {
    return (
      ((this.day - 1) * MINUTES_PER_DAY + this.minutesSinceMidnight) /
      MINUTES_PER_HOUR
    );
  }

  /**
   * Time as text in 12-hour format, e.g. "06:00 AM" or "01:30 PM".
   * Midnight is "12:00 AM" and noon is "12:00 PM".
   */
  getFormattedTime(): string {
    const hour = this.getHour();
    const minute = this.getMinute();

    const period = hour < 12 ? "AM" : "PM";
    const hour12 = hour % 12 === 0 ? 12 : hour % 12; // 0 -> 12, 13 -> 1, ...

    return `${GameClock.twoDigits(hour12)}:${GameClock.twoDigits(minute)} ${period}`;
  }

  /** Current speed setting: real seconds per in-game hour. */
  getRealSecondsPerGameHour(): number {
    return this.realSecondsPerGameHour;
  }

  /** Changes the speed. Lower = faster time. The current time is kept. */
  setRealSecondsPerGameHour(seconds: number): void {
    this.realSecondsPerGameHour = GameClock.validateSpeed(seconds);
  }

  /** The speed must be a positive number, otherwise the clock would break. */
  private static validateSpeed(seconds: number): number {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error(
        "realSecondsPerGameHour must be a number greater than 0.",
      );
    }
    return seconds;
  }

  /** 6 -> "06", 15 -> "15". */
  private static twoDigits(value: number): string {
    return value.toString().padStart(2, "0");
  }
}
