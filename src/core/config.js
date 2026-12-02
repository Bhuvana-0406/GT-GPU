// Central palette and tuning constants for Grand Theft GPU.
export const TEST_MODE = new URLSearchParams(location.search).get('test') === '1';
export const ASSET = '/assets/gt-gpu/';

export const PAL = {
  // Victorian pastels
  butter: 0xF2D9A0, sage: 0xB8C9A3, rose: 0xE3A9A0, powder: 0xA9C4D9, lilac: 0xC4B2D6,
  // Downtown
  stone: 0xD8CBB8, sand: 0xC9B79C, glass: 0x7F97AD,
  // Landmarks only
  intlOrange: 0xC0362C,
  fog: 0xC9C3D6, bay: 0x4F7C86,
  gold: 0xC9A85C, cypress: 0x3F5E4A, eucalyptus: 0x7E9C8A,
  shadow: 0x4A4370, deepViolet: 0x2A2638,
  sun: 0xFFB36B, skyPeach: 0xF7B98A, skyRose: 0xD9A0B5, skyDusk: 0x8FA8CC,
  nightSky: 0x1D1B3A, sodium: 0xFFB04A, window: 0xFFD9A0, coral: 0xFF5A5F,
  cyan: 0x3EE6FF, violet: 0x9B6BFF,
  // Founder signature colour (hoodie)
  founder: 0xB6F03C,
  asphalt: 0x7A738C, sidewalk: 0xCFC3B4, curb: 0xB9AEA2, lane: 0xF4ECDD, laneYellow: 0xF2C14E,
};

export const VICTORIAN = [PAL.butter, PAL.sage, PAL.rose, PAL.powder, PAL.lilac];
export const DOWNTOWN = [PAL.stone, PAL.sand, 0xE2D6C4, 0xCDBFA8];
export const TOWER = [PAL.glass, 0x8DA3B8, 0x748BA2, 0x9AAFC2];

export const TUNE = {
  physicsDt: 1 / 60,
  walkSpeed: 1.4, runSpeed: 3.6, sprintSpeed: 7.0,
  accelTime: 0.15, stopTime: 0.1, turnRate: (630 * Math.PI) / 180,
  mouseSens: 0.0025,
  camDist: 4.4, camHeight: 2.05, camMinDist: 2.0, camProbe: 0.3,
  walkClipSpeed: 1.4, runClipSpeed: 3.8,
  // vehicle
  engineForce: 8600, brakeForce: 140, maxSteer: 0.55, maxSteerHighSpeed: 0.22,
  boostForce: 1.45, boostTop: 1.3, // Shift boost (player-driven only): engine force x / top speed x
  suspStiffness: 30, suspCompression: 2.6, suspRelax: 3.2, suspRest: 0.32, suspTravel: 0.25,
  frictionSlip: 2.0, sideStiff: 1.0, driftRearSide: 0.33, gripRestore: 0.3,
  carMass: 1250,
  pedRing: 90, trafficRing: 175,
};
