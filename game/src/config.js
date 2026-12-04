// STARLIGHT DRIFT — tuning constants. One place for every number the game feels.

export const CANVAS = Object.freeze({
  width: 1280,
  height: 800,
});

// ---- ship physics (Newtonian drift) ----
export const SHIP = Object.freeze({
  maxSpeed: 420,          // px/s cap on drift speed
  thrustAccel: 240,       // px/s^2 per thrust input
  turnDamping: 0.985,     // per-frame-ish velocity damping factor applied lightly
  autoThrustAccel: 160,   // weaker accel toward an autopilot waypoint
  autoBrakeDist: 60,      // px from waypoint where autopilot starts braking
  radius: 10,             // collision radius
});

// ---- fuel ----
export const FUEL = Object.freeze({
  start: 100,
  maxBase: 100,
  thrustDrainPerSec: 6,   // while thrusting
  idleDrainPerSec: 0.4,   // systems + life support
  tankUpgradeStep: 60,    // +fuel capacity per tank level
  refuelCostPerUnit: 1.2, // credits per fuel unit at a station
});

// ---- jump / starmap ----
export const JUMP = Object.freeze({
  // fuel cost = base + perUnit * distance between systems on the map
  baseCost: 15,
  perUnitCost: 0.9,
  mapScale: 1,            // starmap coordinates are already tuned
});

// ---- scanning ----
export const SCAN = Object.freeze({
  baseRange: 160,         // px from ship to scan target
  rangeUpgradeStep: 80,   // +scan range per scanner level
  scanTimeSec: 1.2,       // seconds the scan channel takes
  pingCooldownSec: 0.8,
});

// ---- credits / discoveries ----
export const ECONOMY = Object.freeze({
  planetCredits: 40,
  siteCredits: 60,
  anomalyCredits: 90,
  derelictCredits: 120,
  artifactCredits: 500,
  droneCredits: 35,       // salvage from a destroyed drone
  startCredits: 80,
});

// ---- upgrades (price scales per level) ----
export const UPGRADES = Object.freeze({
  fuelTank: { name: 'Fuel Tank',    basePrice: 120, priceStep: 0.6, maxLevel: 5, desc: '+60 max fuel per level' },
  scanner:  { name: 'Scanner Array', basePrice: 100, priceStep: 0.65, maxLevel: 5, desc: '+80 scan range per level' },
  shields:  { name: 'Shield Plating', basePrice: 140, priceStep: 0.6, maxLevel: 5, desc: '+25 max shields per level' },
  engine:   { name: 'Ion Thrusters', basePrice: 160, priceStep: 0.65, maxLevel: 5, desc: '+15% thrust per level' },
  cargo:    { name: 'Cargo Hold',    basePrice: 110, priceStep: 0.6, maxLevel: 5, desc: '+15% salvage per level' },
});

// ---- combat ----
export const COMBAT = Object.freeze({
  boltSpeed: 700,
  boltDamage: 20,
  fireCooldownSec: 0.22,
  droneHull: 40,
  droneSpeed: 130,
  droneDamage: 8,          // per hit on the player
});

// ---- hull / shields ----
export const HULL = Object.freeze({
  maxBase: 100,
  shieldBase: 50,
  shieldRegenPerSec: 4,    // when not recently hit
  shieldRegenDelaySec: 4,
});

// ---- hazards ----
export const HAZARD = Object.freeze({
  asteroidDamage: 18,      // hull damage per collision tick
  asteroidHitCooldownSec: 0.6,
  radiationShieldDrainPerSec: 12,
  radiationHullFloor: true,// radiation hits shields only while they last, then hull
});

// ---- camera ----
export const CAMERA = Object.freeze({
  lerp: 0.08,              // how fast the camera follows the ship
});

// ---- progression gates ----
export const PROGRESSION = Object.freeze({
  // systems beyond Solara require this many discovered sites to unlock
  discoveriesPerUnlock: 4,
  systemsToVisit: 6,       // all six must be visited to win (with the artifact)
});
