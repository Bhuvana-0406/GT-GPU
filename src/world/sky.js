// Golden-hour sky dome, sun + hemisphere light, haze fog; night mode with indigo sky and fog.
import * as THREE from 'three';
import { PAL } from '../core/config.js';
import { TOON } from '../core/toon.js';
// Fog range and haze colours live with the distant horizon band so the two always agree.
import { FOG, HAZE } from './horizon.js';

const c = (h) => new THREE.Color(h);

export function createSky(scene) {
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: c(PAL.skyDusk) }, uMid: { value: c(PAL.skyRose) }, uLow: { value: c(PAL.skyPeach) },
      uHaze: { value: c(PAL.fog) }, uSunDir: { value: new THREE.Vector3(-0.8, 0.5, 0.2).normalize() },
      uSunCol: { value: c(0xFFE0B0) }, uNight: TOON.uNight, uTime: TOON.uTime,
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uMid, uLow, uHaze, uSunDir, uSunCol; uniform float uNight; uniform float uTime; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 col = mix(uLow, uMid, smoothstep(0.0, 0.18, y));
        col = mix(col, uTop, smoothstep(0.16, 0.55, y));
        col = mix(uHaze, col, smoothstep(-0.02, 0.07, y));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunCol * (pow(sd, 8.0) * 0.35 + pow(sd, 64.0) * 0.5) * (1.0 - uNight);
        col = mix(col, uSunCol * 1.6, smoothstep(0.9993, 0.9996, sd) * (1.0 - uNight));
        // painted cloud streaks
        float cl = sin(d.x * 9.0 + d.z * 4.0) * 0.5 + 0.5;
        cl *= smoothstep(0.08, 0.2, y) * (1.0 - smoothstep(0.25, 0.45, y));
        col = mix(col, mix(vec3(1.0, 0.86, 0.8), vec3(0.3,0.28,0.45), uNight), step(0.82, cl) * 0.25);
        // stars at night
        vec2 sp = floor(d.xz / max(d.y, 0.05) * 160.0);
        float st = step(0.997, h(sp)) * smoothstep(0.15, 0.4, y) * uNight;
        col += vec3(st) * 0.8;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2000, 32, 16), skyMat);
  const NIGHT_DIR = new THREE.Vector3(0.3, 0.8, 0.4).normalize();
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);

  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  // The sun sits 30 deg above the horizon, so its ortho box's ground footprint stretches along
  // the sun azimuth (~S / sin(elev)) but is only S across it: a box centred on the player ran
  // out of shadow as close as 55 m in the worst heading, which showed as a hard pop line while
  // driving across the light. Size 72 pushes that worst edge to ~73 m, and the 34 m look-ahead
  // (see update) moves the coverage down the view, so 100 m+ is shadowed ahead of the player in
  // every heading (fog starts at 100 m). 3072 keeps the texel density slightly better than the
  // old box (0.047 m vs 0.054 m) rather than stretching a 2048 map over the bigger area.
  const SHADOW = { size: 72, mapSize: 3072, lookahead: 34, distance: 200 };
  sun.shadow.mapSize.set(SHADOW.mapSize, SHADOW.mapSize);
  Object.assign(sun.shadow.camera, {
    left: -SHADOW.size, right: SHADOW.size, top: SHADOW.size, bottom: -SHADOW.size, near: 1, far: 600,
  });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  scene.add(hemi);
  scene.fog = new THREE.Fog(HAZE.day, FOG.dayNear, FOG.dayFar);

  // Sun 30 deg above horizon, from the west-south-west.
  const elev = (30 * Math.PI) / 180, azim = (-160 * Math.PI) / 180;
  const sunDir = new THREE.Vector3(Math.cos(elev) * Math.cos(azim), Math.sin(elev), Math.cos(elev) * Math.sin(azim)).normalize();
  const state = { night: 0, target: 0 };

  function apply(n) {
    TOON.uNight.value = n;
    const day = {
      sun: c(0xffffff).lerp(c(PAL.sun), 0.5).multiplyScalar(0.85), skyAmb: c(0x8A82C0), gndAmb: c(0x8C6F7E), ambI: 0.85 * Math.PI,
      fog: c(HAZE.day), near: FOG.dayNear, far: FOG.dayFar,
    };
    const night = {
      sun: c(0x8E9BD6).multiplyScalar(0.22), skyAmb: c(0x4A4680), gndAmb: c(0x2A2638), ambI: 0.9 * Math.PI,
      fog: c(HAZE.night), near: FOG.nightNear, far: FOG.nightFar,
    };
    const L = (a, b) => a.clone().lerp(b, n);
    sun.color.copy(L(day.sun, night.sun)); sun.intensity = Math.PI;
    TOON.uToonSun.value.copy(sun.color).multiplyScalar(Math.PI);
    hemi.color.copy(L(day.skyAmb, night.skyAmb)); hemi.groundColor.copy(L(day.gndAmb, night.gndAmb));
    hemi.intensity = day.ambI + (night.ambI - day.ambI) * n;
    scene.fog.color.copy(L(day.fog, night.fog));
    scene.fog.near = day.near + (night.near - day.near) * n; scene.fog.far = day.far + (night.far - day.far) * n;
    const u = skyMat.uniforms;
    u.uTop.value.copy(L(c(PAL.skyDusk), c(PAL.nightSky)));
    u.uMid.value.copy(L(c(PAL.skyRose), c(0x2B2850)));
    u.uLow.value.copy(L(c(PAL.skyPeach), c(0x4A4466)));
    u.uHaze.value.copy(L(c(HAZE.day), c(HAZE.night)));
    TOON.uToonRim.value = n * 0.45;
    TOON.uToonRimCol.value.copy(L(c(0xFFD0A0), c(0x9FB4FF)));
  }
  apply(0);

  return {
    sunDir, state,
    toggleNight() { state.target = state.target > 0.5 ? 0 : 1; },
    update(dt, focus, camera) {
      if (state.night !== state.target) {
        state.night += Math.sign(state.target - state.night) * Math.min(Math.abs(state.target - state.night), dt * 1.5);
        apply(state.night);
      }
      dome.position.copy(focus);
      const lightDir = state.night > 0.5 ? NIGHT_DIR : sunDir;
      // Aim the box along the camera's ground-plane forward, so the shadowed region surrounds the
      // player and reaches up the street the player is facing. When the view is straight down or
      // up there is no horizontal forward: fall back to the player-centred box.
      let ax = 0, az = 0;
      if (camera) {
        const e = camera.matrixWorld.elements;
        ax = -e[8]; az = -e[10]; // camera world -Z
        const len = Math.hypot(ax, az);
        if (len > 1e-4) { ax = (ax / len) * SHADOW.lookahead; az = (az / len) * SHADOW.lookahead; } else ax = az = 0;
      }
      let cx = focus.x + ax, cy = focus.y, cz = focus.z + az;
      // Snap the box centre to whole shadow texels in the light camera's plane (three's lookAt:
      // right = up x lightDir, up = lightDir x right). Without this the box slides continuously
      // with the player and every shadow edge shimmers while driving; snapping moves it only in
      // whole texels, which is invisible.
      const rx = lightDir.z, rz = -lightDir.x; // cross((0,1,0), lightDir) on the ground plane
      const rl = Math.hypot(rx, rz) || 1, nx = rx / rl, nz = rz / rl;
      const ux = lightDir.y * nz, uy = lightDir.z * nx - lightDir.x * nz, uz = -lightDir.y * nx;
      const texel = (2 * SHADOW.size) / SHADOW.mapSize;
      const u = cx * nx + cz * nz, v = cx * ux + cy * uy + cz * uz;
      const du = Math.round(u / texel) * texel - u, dv = Math.round(v / texel) * texel - v;
      cx += nx * du + ux * dv; cy += uy * dv; cz += nz * du + uz * dv;
      sun.position.set(cx + lightDir.x * SHADOW.distance, cy + lightDir.y * SHADOW.distance, cz + lightDir.z * SHADOW.distance);
      sun.target.position.set(cx, cy, cz);
      skyMat.uniforms.uSunDir.value.copy(sunDir);
    },
  };
}
