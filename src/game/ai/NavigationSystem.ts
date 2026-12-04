import type { PlaceId } from "../data/npcTypes";
import { VILLAGE_ROUTES } from "../data/villagePlaces";
import type { Route, WorldPoint } from "../data/villagePlaces";

/**
 * Looks up the walking route between two named places.
 *
 * This system only reads route data. It does not move anything and knows
 * nothing about Phaser, sprites or NPCs. It answers one question:
 * "Which points should I walk through to get from place A to place B?"
 *
 * Example:
 *
 *   const navigation = new NavigationSystem();
 *   const waypoints = navigation.getRoute("old-village-house", "village-square");
 *   // -> [{ x: 750, y: 625 }, { x: 750, y: 480 }]
 */
export class NavigationSystem {
  private readonly routes: Route[];

  /**
   * @param routes The routes to search. Defaults to the village routes from
   *               villagePlaces.ts. Passing your own list is mainly useful
   *               for tests.
   */
  constructor(routes: Route[] = VILLAGE_ROUTES) {
    this.routes = routes;
  }

  /**
   * Returns the waypoints to walk through, in order, to get from one place
   * to another. The last waypoint is the destination's standing point.
   *
   * - Same start and destination: returns an empty list (nothing to walk).
   *   This check does not look at whether the place exists.
   * - No matching route: returns null.
   *
   * The returned list is a copy, so changing it can never change the
   * original route data.
   */
  getRoute(fromPlaceId: PlaceId, toPlaceId: PlaceId): WorldPoint[] | null {
    if (fromPlaceId === toPlaceId) return [];

    // If the data lists the same pair twice, the first one wins.
    const route = this.routes.find(
      (candidate) =>
        candidate.fromPlaceId === fromPlaceId &&
        candidate.toPlaceId === toPlaceId,
    );

    if (!route) return null;

    return route.waypoints.map((point) => ({ x: point.x, y: point.y }));
  }
}
