/**
 * Tests for NavigationSystem.
 * Uses Node's built-in test runner (node:test). Run instructions are at the bottom.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { NavigationSystem } from "./NavigationSystem";
import { VILLAGE_PLACES, VILLAGE_ROUTES } from "../data/villagePlaces";
import type { Route } from "../data/villagePlaces";

const HOME = "old-village-house";
const SQUARE = "village-square";

const navigation = new NavigationSystem();

describe("NavigationSystem: home to village square", () => {
  it("returns the route's waypoints", () => {
    assert.deepEqual(navigation.getRoute(HOME, SQUARE), [
      { x: 750, y: 625 },
      { x: 750, y: 480 },
    ]);
  });
});

describe("NavigationSystem: village square to home", () => {
  it("returns the route's waypoints", () => {
    assert.deepEqual(navigation.getRoute(SQUARE, HOME), [
      { x: 750, y: 625 },
      { x: 950, y: 625 },
    ]);
  });
});

describe("NavigationSystem: same start and destination", () => {
  it("returns an empty list for home to home", () => {
    assert.deepEqual(navigation.getRoute(HOME, HOME), []);
  });

  it("returns an empty list for square to square", () => {
    assert.deepEqual(navigation.getRoute(SQUARE, SQUARE), []);
  });
});

describe("NavigationSystem: unknown routes", () => {
  it("returns null when both places are unknown", () => {
    assert.equal(navigation.getRoute("nowhere", "elsewhere"), null);
  });

  it("returns null when only the start is unknown", () => {
    assert.equal(navigation.getRoute("nowhere", SQUARE), null);
  });

  it("returns null when only the destination is unknown", () => {
    assert.equal(navigation.getRoute(HOME, "nowhere"), null);
  });

  it("returns null for a known pair that has no route in the data", () => {
    // A system that only knows the one-way route home -> square.
    const oneWayRoutes: Route[] = [VILLAGE_ROUTES[0]];
    const oneWayNavigation = new NavigationSystem(oneWayRoutes);

    assert.ok(oneWayNavigation.getRoute(HOME, SQUARE));
    assert.equal(oneWayNavigation.getRoute(SQUARE, HOME), null);
  });
});

describe("NavigationSystem: waypoint order", () => {
  it("lists home -> square waypoints in walking order (left first, then up)", () => {
    const waypoints = navigation.getRoute(HOME, SQUARE);

    assert.ok(waypoints);
    assert.equal(waypoints.length, 2);
    assert.deepEqual(waypoints[0], { x: 750, y: 625 }); // first stop
    assert.deepEqual(waypoints[1], { x: 750, y: 480 }); // last stop
  });

  it("lists square -> home waypoints in walking order (down first, then right)", () => {
    const waypoints = navigation.getRoute(SQUARE, HOME);

    assert.ok(waypoints);
    assert.equal(waypoints.length, 2);
    assert.deepEqual(waypoints[0], { x: 750, y: 625 });
    assert.deepEqual(waypoints[1], { x: 950, y: 625 });
  });

  it("always ends at the destination's standing point", () => {
    for (const route of VILLAGE_ROUTES) {
      const waypoints = navigation.getRoute(route.fromPlaceId, route.toPlaceId);
      const destination = VILLAGE_PLACES.find(
        (place) => place.id === route.toPlaceId,
      );

      assert.ok(waypoints && waypoints.length > 0);
      assert.ok(destination, `unknown destination ${route.toPlaceId}`);
      assert.deepEqual(
        waypoints[waypoints.length - 1],
        destination.standingPoint,
      );
    }
  });
});

describe("NavigationSystem: route data is never modified", () => {
  it("returns a copy, so changing the result does not change the data", () => {
    const first = navigation.getRoute(HOME, SQUARE);
    assert.ok(first);

    // Vandalize the returned list.
    first[0].x = 9999;
    first.pop();
    first.push({ x: -1, y: -1 });

    // Asking again still gives the original route.
    assert.deepEqual(navigation.getRoute(HOME, SQUARE), [
      { x: 750, y: 625 },
      { x: 750, y: 480 },
    ]);
    assert.deepEqual(VILLAGE_ROUTES[0].waypoints, [
      { x: 750, y: 625 },
      { x: 750, y: 480 },
    ]);
  });

  it("returns new point objects, not the ones stored in the data", () => {
    const waypoints = navigation.getRoute(HOME, SQUARE);

    assert.ok(waypoints);
    assert.notEqual(waypoints[0], VILLAGE_ROUTES[0].waypoints[0]);
  });
});

/*
 * HOW TO RUN (PowerShell, from the project root). This runs ALL *.test.ts
 * files under src. List each compiled test file after "node --test":
 *
 *   npx tsc -p tsconfig.tests.json; node --test .test-build/game/ai/ScheduleSystem.test.js .test-build/game/ai/NavigationSystem.test.js; Remove-Item -Recurse -Force .test-build
 */
