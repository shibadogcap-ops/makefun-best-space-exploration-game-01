// STARLIGHT DRIFT — galaxy data + generation.
// Six star systems on a map, routes between them, and the generated contents of
// each system: planets/sites, anomalies, derelicts, asteroid fields, radiation
// zones, drone patrols, and the dock station. Everything is seeded so the same
// seed always yields the same galaxy.

import { makeRng } from './random.js';
import { JUMP, PROGRESSION } from './config.js';

// Map-space extent: starmap coordinates live in a 2000x1400 box.
export const MAP = Object.freeze({ width: 2000, height: 1400 });

// Per-system playfield size (flight space is centred on the star).
const SYSTEM_SPAN = 3200; // half-extent of a system's local space

function system(id, name, x, y, starColor, starName, starDesc, unlockDiscoveries, flavor) {
  return {
    id,
    name,
    mapX: x,
    mapY: y,
    starColor,
    starName,
    starDesc,
    unlockDiscoveries, // discoveries required before this system can be jumped to
    flavor,
    routes: [],        // filled below
    bodies: [],        // planets/sites/anomalies/derelicts/artifact
    hazards: [],       // asteroid fields + radiation zones
    drones: [],        // patrol routes
    station: null,     // filled during generation
  };
}

/** Build the six-system galaxy skeleton with names, map positions, routes and gates. */
function buildSkeleton() {
  const systems = [
    system('solara', 'Solara', 260, 700, '#ffd98a', 'Sol',
      'An unremarkable G-type star — except for the humans who left their mark on it.',
      0, 'The home system. Quiet lanes, a busy dock, and the first lessons of deep space.'),
    system('vey', 'Veyl Reach', 560, 420, '#9adfff', 'Veyl Prime',
      'A blue giant wrapped in slow auroras that bend starlight like glass.',
      PROGRESSION.discoveriesPerUnlock, 'Open lanes and curious worlds; the frontier starts here.'),
    system('kestrel', 'Kestrel Deep', 900, 620, '#ffb27a', 'Kestrel',
      'A dim ember star at the bottom of a gravity well everyone underestimated.',
      PROGRESSION.discoveriesPerUnlock * 2, 'A crowded deep system where salvage crews work dangerous wrecks.'),
    system('ember', 'The Ember Veil', 1180, 300, '#ff7a5c', 'Cinder',
      'A red supergiant exhaling a nebula of warm dust and old fires.',
      PROGRESSION.discoveriesPerUnlock * 3, 'Beautiful and hostile; the radiation here is measured in centuries.'),
    system('hollow', 'Hollow Star', 1450, 760, '#c9a7ff', 'The Hollow',
      'A neutron star so dense it sings a note only instruments can hear.',
      PROGRESSION.discoveriesPerUnlock * 4, 'Time runs strange near the Hollow. Bring spare fuel and spare nerve.'),
    system('gate', 'Precursor\'s Gate', 1780, 460, '#7affd4', 'The Gate',
      'A star that does not burn. It was placed here, and it is still watching.',
      PROGRESSION.discoveriesPerUnlock * 5, 'The farthest door in the chart. Something ancient waits beyond it.'),
  ];

  const byId = Object.fromEntries(systems.map((s) => [s.id, s]));
  const link = (a, b) => {
    byId[a].routes.push(b);
    byId[b].routes.push(a);
  };
  link('solara', 'vey');
  link('solara', 'kestrel');
  link('vey', 'kestrel');
  link('vey', 'ember');
  link('kestrel', 'hollow');
  link('ember', 'hollow');
  link('hollow', 'gate');
  link('ember', 'gate');
  return { systems, byId };
}

// ---- per-system content tables (positions relative to system centre) ----
// Bodies: kind 'planet' | 'site' | 'anomaly' | 'derelict' | 'artifact'.
// offset = [x, y] in local flight space; orbit = slow drift radius for flavour.

const BODY_TABLE = {
  solara: [
    { kind: 'planet', name: 'Meridian', color: '#6fb7ff', radius: 46, offset: [-620, -380], orbit: 90,
      desc: 'A tidally locked world of rust-red deserts and a thin, whispering atmosphere.' },
    { kind: 'planet', name: 'Caldera', color: '#ffb36b', radius: 34, offset: [540, -620], orbit: 60,
      desc: 'A volcanic moon-cradle; its fissures glow like embers through the night side.' },
    { kind: 'site', name: 'Solara Dock', color: '#9adfff', radius: 26, offset: [80, 120], orbit: 0,
      desc: 'The home station: fuel, credits, upgrades, and the smell of ozone and coffee.' },
    { kind: 'anomaly', name: 'The Quiet Ring', color: '#b48cff', radius: 18, offset: [-240, 560], orbit: 70,
      desc: 'A ring of dust that hums at a frequency that makes teeth ache.' },
  ],
  vey: [
    { kind: 'planet', name: 'Ishkara', color: '#7dd8c0', radius: 52, offset: [-700, -240], orbit: 110,
      desc: 'An ocean world under a permanent aurora storm; sonar ghosts its depths.' },
    { kind: 'planet', name: 'Tarragon Verge', color: '#d8e08a', radius: 30, offset: [620, 480], orbit: 75,
      desc: 'A gas giant\'s moon with forests that never stop growing sideways.' },
    { kind: 'derelict', name: 'Hull of the Marrow', color: '#8a93a8', radius: 24, offset: [-180, -700], orbit: 50,
      desc: 'A freighter torn in half by an unlogged gravity shear two centuries ago.' },
    { kind: 'anomaly', name: 'Mirror Drift', color: '#9adfff', radius: 16, offset: [760, -160], orbit: 65,
      desc: 'A pocket where starlight arrives before it leaves. Sensors disagree about it.' },
  ],
  kestrel: [
    { kind: 'planet', name: 'Ashfall', color: '#b8b0a4', radius: 40, offset: [300, -640], orbit: 80,
      desc: 'A cinder world wrapped in grey ash; the salvage crews call it "the sieve".' },
    { kind: 'site', name: 'Kestrel Salvage Yard', color: '#ffb27a', radius: 24, offset: [-560, 220], orbit: 0,
      desc: 'A licensed scrapyard the size of a small moon, ruled by the loudest broker alive.' },
    { kind: 'derelict', name: 'Wreck of the Pale Kestrel', color: '#77808f', radius: 28, offset: [760, 300], orbit: 60,
      desc: 'The ship this system is named for — or what is left of it after the deep dark.' },
    { kind: 'anomaly', name: 'Falling Star', color: '#ffd98a', radius: 15, offset: [-820, -420], orbit: 90,
      desc: 'A star that fell out of the sky and never landed. Still falling.' },
  ],
  ember: [
    { kind: 'planet', name: 'Cinderholme', color: '#ff8a5c', radius: 44, offset: [-640, 420], orbit: 95,
      desc: 'A lava world whose night side rains warm glass.' },
    { kind: 'planet', name: 'Ashen Veil', color: '#e8d8b8', radius: 26, offset: [480, -540], orbit: 65,
      desc: 'A ringed planetoid wrapped in the Veil\'s dust; shadows fall sideways here.' },
    { kind: 'site', name: 'Ember Research Outpost', color: '#ffb27a', radius: 22, offset: [120, 640], orbit: 0,
      desc: 'Scientists measuring the nebula from behind three layers of lead and prayer.' },
    { kind: 'anomaly', name: 'The Ember Wound', color: '#ff6a5c', radius: 20, offset: [-200, -720], orbit: 80,
      desc: 'A tear in the nebula where the radiation comes from nowhere and everywhere.' },
  ],
  hollow: [
    { kind: 'planet', name: 'Gravemind', color: '#9a8ad8', radius: 38, offset: [500, -420], orbit: 85,
      desc: 'A dead world whose gravity points politely in six directions at once.' },
    { kind: 'planet', name: 'Pale Choir', color: '#d8d8e8', radius: 30, offset: [-540, -480], orbit: 70,
      desc: 'An ice moon that rings like a struck bell when the Hollow sings through it.' },
    { kind: 'derelict', name: 'The Long Silence', color: '#7a8296', radius: 26, offset: [-140, 620], orbit: 75,
      desc: 'A colony ship that arrived, docked, and was never seen leaving.' },
    { kind: 'anomaly', name: 'Hollow Chime', color: '#c9a7ff', radius: 18, offset: [820, 380], orbit: 60,
      desc: 'Where the neutron star\'s song is loudest — and where time slips sideways.' },
  ],
  gate: [
    { kind: 'planet', name: 'Threshold', color: '#7affd4', radius: 48, offset: [-460, -380], orbit: 100,
      desc: 'A world built around a door. The door was built around nothing.' },
    { kind: 'site', name: 'The Watcher\'s Array', color: '#7affd4', radius: 24, offset: [540, 460], orbit: 0,
      desc: 'A listening post older than the star it orbits, still patiently recording.' },
    { kind: 'anomaly', name: 'Precursor Vault', color: '#b8ffe8', radius: 22, offset: [-120, 680], orbit: 70,
      desc: 'A sealed sphere of black glass. Whatever it holds, it holds it well.' },
    { kind: 'artifact', name: 'The Precursor Artifact', color: '#e8fff8', radius: 16, offset: [-900, 120], orbit: 55,
      desc: 'A sliver of impossible metal humming with a melody older than the galaxy.' },
  ],
};

// Hazards per system: asteroid fields and radiation zones (local coords).
const HAZARD_TABLE = {
  solara: [
    { kind: 'asteroid', x: -1000, y: -200, radius: 260, count: 14 },
    { kind: 'asteroid', x: 900, y: 700, radius: 220, count: 10 },
  ],
  vey: [
    { kind: 'asteroid', x: 200, y: -800, radius: 280, count: 12 },
    { kind: 'radiation', x: -900, y: 500, radius: 320 },
  ],
  kestrel: [
    { kind: 'asteroid', x: -700, y: -600, radius: 300, count: 16 },
    { kind: 'radiation', x: 900, y: -700, radius: 280 },
    { kind: 'asteroid', x: 100, y: 900, radius: 200, count: 8 },
  ],
  ember: [
    { kind: 'radiation', x: -300, y: -500, radius: 380 },
    { kind: 'asteroid', x: 800, y: 200, radius: 260, count: 12 },
    { kind: 'radiation', x: 300, y: 800, radius: 260 },
  ],
  hollow: [
    { kind: 'radiation', x: 0, y: 0, radius: 420 },   // the Hollow's song zone around the star
    { kind: 'asteroid', x: -900, y: -300, radius: 280, count: 14 },
    { kind: 'radiation', x: -1000, y: 700, radius: 300 },
  ],
  gate: [
    { kind: 'asteroid', x: 600, y: -700, radius: 300, count: 16 },
    { kind: 'radiation', x: -800, y: -600, radius: 320 },
    { kind: 'asteroid', x: -1000, y: 600, radius: 240, count: 10 },
  ],
};

// Drone patrols per system: waypoints in local coords the drones loop through.
const DRONE_TABLE = {
  solara: [
    { points: [[-400, -200], [400, -200], [400, 300], [-400, 300]], count: 1 },
  ],
  vey: [
    { points: [[-600, 0], [600, 0]], count: 2 },
  ],
  kestrel: [
    { points: [[-300, -500], [500, -500], [500, 500], [-300, 500]], count: 3 },
  ],
  ember: [
    { points: [[-500, -400], [500, -400], [500, 500], [-500, 500]], count: 2 },
  ],
  hollow: [
    { points: [[-800, 0], [800, 0]], count: 2 },
    { points: [[0, -800], [0, 800]], count: 1 },
  ],
  gate: [
    { points: [[-700, -300], [700, -300], [700, 600], [-700, 600]], count: 3 },
  ],
};

const STATION_TABLE = {
  solara: { name: 'Solara Dock', offset: [80, 120], color: '#9adfff' },
  vey: { name: 'Ishkara Exchange', offset: [-200, -260], color: '#7dd8c0' },
  kestrel: { name: 'Kestrel Salvage Yard', offset: [-560, 220], color: '#ffb27a' },
  ember: { name: 'Ember Research Outpost', offset: [120, 640], color: '#ffb27a' },
  hollow: { name: 'Hollow Listening Post', offset: [200, -200], color: '#c9a7ff' },
  gate: { name: "Watcher's Array", offset: [540, 460], color: '#7affd4' },
};

/** Distance between two systems on the star map. */
export function mapDistance(a, b) {
  const dx = a.mapX - b.mapX;
  const dy = a.mapY - b.mapY;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Fuel needed for a jump between two systems. */
export function jumpFuelCost(fromSystem, toSystem) {
  return Math.round((JUMP.baseCost + JUMP.perUnitCost * mapDistance(fromSystem, toSystem)) * 10) / 10;
}

/**
 * Build a seeded galaxy: the six systems with routes, generated bodies,
 * hazards, drone patrols and stations.
 * @param {number} seed
 */
export function buildGalaxy(seed = 20261204) {
  const { systems, byId } = buildSkeleton();
  const rng = makeRng(seed);

  for (const sys of systems) {
    // Bodies: table order plus small seeded jitter so layouts feel handmade.
    const table = BODY_TABLE[sys.id] ?? [];
    for (const row of table) {
      sys.bodies.push({
        id: `${sys.id}:${row.kind}:${row.name}`,
        systemId: sys.id,
        kind: row.kind,
        name: row.name,
        color: row.color,
        radius: row.radius,
        x: row.offset[0] + rng.range(-30, 30),
        y: row.offset[1] + rng.range(-30, 30),
        orbit: row.orbit,
        orbitPhase: rng.range(0, Math.PI * 2),
        desc: row.desc,
        scanned: false,
        scanProgress: 0,
      });
    }

    // Hazards.
    for (const hz of HAZARD_TABLE[sys.id] ?? []) {
      if (hz.kind === 'asteroid') {
        const rocks = [];
        for (let i = 0; i < hz.count; i++) {
          const ang = rng.range(0, Math.PI * 2);
          const rad = rng.range(0.15, 0.95) * hz.radius;
          rocks.push({
            x: hz.x + Math.cos(ang) * rad,
            y: hz.y + Math.sin(ang) * rad * 0.7,
            radius: rng.range(10, 26),
            spin: rng.range(-1, 1),
            verts: Array.from({ length: 7 }, () => rng.range(0.75, 1.25)),
          });
        }
        sys.hazards.push({ kind: 'asteroid', x: hz.x, y: hz.y, radius: hz.radius, rocks });
      } else {
        sys.hazards.push({ kind: 'radiation', x: hz.x, y: hz.y, radius: hz.radius });
      }
    }

    // Drone patrols: `count` drones spaced along each patrol loop.
    for (const patrol of DRONE_TABLE[sys.id] ?? []) {
      for (let i = 0; i < patrol.count; i++) {
        const phase = patrol.count > 1 ? i / patrol.count : 0;
        sys.drones.push({
          id: `${sys.id}:drone:${sys.drones.length}`,
          systemId: sys.id,
          points: patrol.points,
          segIndex: Math.floor(phase * patrol.points.length) % patrol.points.length,
          t: (phase * patrol.points.length) % 1,
          x: patrol.points[0][0],
          y: patrol.points[0][1],
          hull: 40,
          alive: true,
          fireCooldown: rng.range(0, 2),
        });
      }
    }

    // Station.
    const st = STATION_TABLE[sys.id];
    sys.station = {
      id: `${sys.id}:station`,
      systemId: sys.id,
      name: st.name,
      color: st.color,
      x: st.offset[0],
      y: st.offset[1],
      radius: 30,
      dockRange: 90,
    };
  }

  return { systems, byId, map: MAP, span: SYSTEM_SPAN };
}

/** Fetch a system by id. */
export function getSystem(galaxy, id) {
  return galaxy.byId[id] ?? null;
}

/** Systems reachable in one jump from `system` (route neighbours). */
export function systemsWithinJumpRange(galaxy, system) {
  return system.routes.map((id) => galaxy.byId[id]);
}

/** Whether `target` can be jumped to given the player's discovery count. */
export function isSystemUnlocked(target, discoveryCount) {
  return discoveryCount >= target.unlockDiscoveries;
}

/** All bodies in a system (for scanning / rendering), including the station. */
export function systemBodies(sys) {
  return sys.bodies;
}

/** The unique artifact body, wherever it lives. */
export function findArtifact(galaxy) {
  for (const sys of galaxy.systems) {
    const found = sys.bodies.find((b) => b.kind === 'artifact');
    if (found) return found;
  }
  return null;
}

export { SYSTEM_SPAN };
