import type { DailySchedule, GameHour, ScheduleEntry } from "../data/npcTypes";

/**
 * Works out what an NPC is scheduled to be doing at a given time of day.
 *
 * This system only reads schedule data. It knows nothing about Phaser,
 * sprites, movement or the AI: it takes a schedule and an hour, and returns
 * the matching schedule entry (which holds the activity and the place).
 *
 * Example:
 *
 *   const scheduleSystem = new ScheduleSystem();
 *   const entry = scheduleSystem.getEntryAtHour(
 *     elderRowan.profile.schedule,
 *     clock.getHour(),
 *   );
 *   if (entry) {
 *     console.log(entry.activity, entry.placeId); // e.g. "work", "village-square"
 *   }
 *
 * How hours are matched:
 *  - startHour is INCLUSIVE and endHour is EXCLUSIVE, so at 08:00 an entry
 *    running 8-12 is active, and an entry running 6-8 is not.
 *  - An entry whose startHour is greater than its endHour crosses midnight.
 *    For example 22 -> 6 covers 22:00-24:00 and 00:00-06:00.
 *  - Entries with invalid hours are ignored, never thrown on.
 *  - If several entries match, the first one in the list wins.
 */
export class ScheduleSystem {
  /**
   * Returns the schedule entry that is active at the given hour, or null if
   * there is none (empty/missing schedule, invalid hour, or a gap in the day).
   *
   * @param schedule The NPC's daily schedule (may be missing).
   * @param hour     Hour of the day, 0 up to (but not including) 24.
   *                 Fractions are fine, so 13.5 means 1:30 PM.
   *
   * The returned entry is the same object stored in the schedule.
   * Read it, but do not modify it.
   */
  getEntryAtHour(
    schedule: DailySchedule | null | undefined,
    hour: GameHour,
  ): ScheduleEntry | null {
    // Missing or empty schedule: nothing is scheduled.
    if (!schedule || schedule.length === 0) return null;

    // The hour itself must be a real number within one day.
    if (!Number.isFinite(hour) || hour < 0 || hour >= 24) return null;

    for (const entry of schedule) {
      if (this.isValidEntry(entry) && this.isHourInEntry(entry, hour)) {
        return entry;
      }
    }

    return null;
  }

  /**
   * True when the entry can be used safely:
   * both hours are real numbers, startHour is 0-23.99, endHour is 0-24,
   * and the entry is not zero-length (start and end are different).
   */
  private isValidEntry(
    entry: ScheduleEntry | null | undefined,
  ): entry is ScheduleEntry {
    if (!entry) return false;

    const { startHour, endHour } = entry;

    return (
      Number.isFinite(startHour) &&
      Number.isFinite(endHour) &&
      startHour >= 0 &&
      startHour < 24 &&
      endHour >= 0 &&
      endHour <= 24 &&
      startHour !== endHour
    );
  }

  /** Checks whether the hour falls inside the entry, including past midnight. */
  private isHourInEntry(entry: ScheduleEntry, hour: GameHour): boolean {
    const { startHour, endHour } = entry;

    // Normal entry inside one day, e.g. 8 -> 12: from 08:00 up to 11:59.
    if (startHour < endHour) {
      return hour >= startHour && hour < endHour;
    }

    // Entry that crosses midnight, e.g. 22 -> 6: late evening OR early morning.
    return hour >= startHour || hour < endHour;
  }
}
