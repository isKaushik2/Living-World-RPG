import type { NpcActivity, PlaceId } from "./npcTypes";

/**
 * Named places in the village and the walking routes between them.
 *
 * This file is DATA ONLY. It does not move anything. A future navigation
 * system will read it to turn a scheduled placeId (such as "village-square")
 * into real world coordinates and a safe path to walk.
 *
 * All coordinates are world pixels (the world is 1600 x 1200).
 *
 * The standing points and route segments were checked against the real
 * collision boxes using a villager's 18 x 14 foot box. If you move houses,
 * trees, fences or the pond, check them again.
 */

/** A point in the world. */
export interface WorldPoint {
  x: number;
  y: number;
}

/** A named place and the exact spot an NPC stands when "at" it. */
export interface WorldPlace {
  id: PlaceId;
  name: string;
  /**
   * Where an NPC stands. Houses cannot be entered, so for a house this is
   * the free ground just in front of its door.
   */
  standingPoint: WorldPoint;
  /** What an NPC can do here. */
  activities: NpcActivity[];
}

/**
 * A safe walking route from one place to another.
 *
 * `waypoints` are the points to walk through, in order. They do NOT include
 * the starting spot, and the last one is the destination's standing point.
 * Every straight segment (start -> first waypoint -> ... -> last waypoint)
 * is free of obstacles.
 */
export interface Route {
  fromPlaceId: PlaceId;
  toPlaceId: PlaceId;
  waypoints: WorldPoint[];
}

export const VILLAGE_PLACES: WorldPlace[] = [
  {
    id: "old-village-house",
    name: "Old Village House",
    // In front of the door. Same spot as Elder Rowan's home location.
    standingPoint: { x: 950, y: 625 },
    activities: ["sleep", "eat", "relax"],
  },
  {
    id: "village-square",
    name: "Village Square",
    // Centre of the crossing of the two dirt paths (x 700-800, y 430-530).
    standingPoint: { x: 750, y: 480 },
    activities: ["work", "eat", "socialize"],
  },
];

export const VILLAGE_ROUTES: Route[] = [
  {
    // Walk left along the open ground, then up the vertical dirt path.
    fromPlaceId: "old-village-house",
    toPlaceId: "village-square",
    waypoints: [
      { x: 750, y: 625 },
      { x: 750, y: 480 },
    ],
  },
  {
    // The same route walked in the opposite direction.
    fromPlaceId: "village-square",
    toPlaceId: "old-village-house",
    waypoints: [
      { x: 750, y: 625 },
      { x: 950, y: 625 },
    ],
  },
];
