import type {
  NpcData,
  NpcGoal,
  NpcLocation,
  NpcProfile,
  NpcState,
  PlaceId,
} from "../npcTypes";

/**
 * Elder Rowan: static profile, initial runtime state, and both combined.
 *
 * Place ids used here ("old-village-house", "village-square") are names
 * only for now. They will be given real coordinates when the world gets a
 * list of named places.
 */

const OLD_VILLAGE_HOUSE: PlaceId = "old-village-house";
const VILLAGE_SQUARE: PlaceId = "village-square";

/**
 * Home: the spot just in front of the Old Village House door.
 *
 * The house is drawn at (950, 550), but its invisible collision box covers
 * roughly x 897-1002 and y 532-597, so standing at (950, 550) would put
 * Rowan inside a solid wall. y = 625 is clear of that box, just below the door.
 */
const homeLocation: NpcLocation = {
  x: 950,
  y: 625,
  placeId: OLD_VILLAGE_HOUSE,
};

/** Goals Rowan has when the game begins. */
const startingGoals: NpcGoal[] = [
  {
    id: "preserve-village-history",
    description: "Preserve the village's history for future generations.",
    priority: 80,
    status: "active",
    progress: 0,
    pursuit: { activity: "work", placeId: VILLAGE_SQUARE },
  },
  {
    id: "help-younger-villagers",
    description: "Teach and help the younger villagers.",
    priority: 85,
    status: "active",
    progress: 0,
    pursuit: { activity: "socialize", placeId: VILLAGE_SQUARE },
  },
  {
    id: "maintain-good-relationships",
    description: "Maintain good relationships with all the residents.",
    priority: 75,
    status: "active",
    progress: 0,
    pursuit: { activity: "socialize", placeId: VILLAGE_SQUARE },
  },
];

/** STATIC identity: who Rowan is. Does not change while playing. */
export const elderRowanProfile: NpcProfile = {
  id: "elder-rowan",
  name: "Elder Rowan",
  age: 67,
  occupation: "Village Elder",
  backstory:
    "Rowan was born in this village and has lived here his entire life. " +
    "He helped establish the village and is respected by most residents. " +
    "He lost his wife several years ago and now lives alone. " +
    "He enjoys teaching younger villagers and preserving the village's history.",

  personality: {
    traits: {
      openness: 35,
      conscientiousness: 85,
      extraversion: 55,
      agreeableness: 90,
      neuroticism: 30,
    },
    descriptors: ["wise", "patient", "kind", "traditional", "protective"],
  },

  preferences: {
    likes: ["gardening", "reading", "talking with villagers", "quiet mornings"],
    dislikes: ["dishonesty", "loud arguments", "carelessness"],
  },

  homeLocation,

  // Hours are 0-24; startHour is inclusive, endHour is exclusive.
  schedule: [
    { startHour: 0, endHour: 6, activity: "sleep", placeId: OLD_VILLAGE_HOUSE },
    { startHour: 6, endHour: 7, activity: "relax", placeId: OLD_VILLAGE_HOUSE },
    { startHour: 7, endHour: 8, activity: "eat", placeId: OLD_VILLAGE_HOUSE },
    { startHour: 8, endHour: 12, activity: "work", placeId: VILLAGE_SQUARE },
    { startHour: 12, endHour: 13, activity: "eat", placeId: VILLAGE_SQUARE },
    {
      startHour: 13,
      endHour: 17,
      activity: "socialize",
      placeId: VILLAGE_SQUARE,
    },
    {
      startHour: 17,
      endHour: 19,
      activity: "relax",
      placeId: OLD_VILLAGE_HOUSE,
    },
    { startHour: 19, endHour: 20, activity: "eat", placeId: OLD_VILLAGE_HOUSE },
    {
      startHour: 20,
      endHour: 24,
      activity: "sleep",
      placeId: OLD_VILLAGE_HOUSE,
    },
  ],

  startingGoals,

  // Empty until other NPC profiles exist.
  startingRelationships: [],
};

/**
 * DYNAMIC state: Rowan at the start of the game (asleep at home).
 * Everything is copied from the profile so changing the state later never
 * changes the profile.
 */
export const elderRowanInitialState: NpcState = {
  npcId: elderRowanProfile.id,
  currentLocation: { ...elderRowanProfile.homeLocation },
  currentActivity: "sleep",
  needs: {
    hunger: 70,
    energy: 60,
    social: 50,
    fun: 50,
  },
  goals: elderRowanProfile.startingGoals.map((goal) => ({ ...goal })),
  relationships: [],
};

/** Both halves bundled, for code that needs the whole NPC in memory. */
export const elderRowan: NpcData = {
  profile: elderRowanProfile,
  state: elderRowanInitialState,
};
