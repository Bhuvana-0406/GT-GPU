// Toon ramp patch for built-in Lambert materials (keeps skinning, instancing, shadows intact).
import * as THREE from 'three';

// Shared uniforms: updating .value here updates every toon material.
export const TOON = {
  uToonSun: { value: new THREE.Color(1, 0.8, 0.6) },
  uToonRimCol: { value: new THREE.Color(0.6, 0.7, 1.0) },
  uToonRim: { value: 0.0 },
  uNight: { value: 0.0 },
  uTime: { value: 0.0 },
  uWind: { value: 1.0 },
  uCamPos: { value: new THREE.Vector3() },
  uFocus: { value: new THREE.Vector3() },
};

// Screen-door fade for narrow occluders between the camera and the player (trees, poles, cars): ~25% opacity look.
export const OCCLUDER_FADE = {
  vertPars: 'varying vec3 vOccW;',
  vertWorld: `
    #ifdef USE_INSTANCING
      vOccW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
    #else
      vOccW = (modelMatrix * vec4(transformed, 1.0)).xyz;
    #endif`,
  fragPars: 'uniform vec3 uCamPos; uniform vec3 uFocus; varying vec3 vOccW; float occFaded = 0.0;',
  afterColor: `{
    vec3 cf = uFocus + vec3(0.0, 1.2, 0.0) - uCamPos; float L = length(cf); vec3 dir = cf / max(L, 1e-3);
    vec3 rel = vOccW - uCamPos; float t = dot(rel, dir);
    float perp = length(rel - dir * t);
    if (t > 0.0 && t < L - 0.8 && perp < 2.2) {
      vec2 q = floor(gl_FragCoord.xy);
      float m = mod(q.x + q.y * 2.0, 4.0);
      if (m > 0.5) discard;
      occFaded = 1.0;
    }
  }`,
  tail: 'if (occFaded > 0.5) gl_FragColor.a = 0.0;',
};

const DIRECT = /* glsl */ `
uniform vec3 uToonSun;
float toonBand(float t) {
  float w = 0.02;
  float b = 0.0;
  b += 0.42 * smoothstep(0.03 - w, 0.03 + w, t);
  b += 0.30 * smoothstep(0.30 - w, 0.30 + w, t);
  b += 0.28 * smoothstep(0.62 - w, 0.62 + w, t);
  return b;
}
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  float dotNL = dot( geometryNormal, directLight.direction );
  float sunL = max(dot(uToonSun, vec3(0.3333)), 1e-4);
  float sh = clamp(dot(directLight.color, vec3(0.3333)) / sunL, 0.0, 1.0);
  sh = smoothstep(0.35, 0.65, sh);
  float t = max(dotNL, 0.0) * sh;
  vec3 irradiance = toonBand(t) * uToonSun;
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
`;

/**
 * Patch a Lambert material with the toon ramp.
 * opts.key: cache key suffix; opts.rim: rim light; opts.hooks: {uniforms, fragPars, afterColor, beforeOutput, vertPars, vertBegin, emissive}
 */
export function toonify(mat, opts = {}) {
  const key = 'toon:' + (opts.key || 'base') + (opts.rim ? ':rim' : '');
  const h = opts.hooks || {};
  mat.userData.toon = true;
  if (h.uniforms) mat.userData.hookUniforms = h.uniforms;
  mat.onBeforeCompile = (shader) => {
    for (const k in TOON) shader.uniforms[k] = TOON[k];
    if (h.uniforms) Object.assign(shader.uniforms, h.uniforms);
    shader.uniforms.uCamPos = TOON.uCamPos; shader.uniforms.uFocus = TOON.uFocus;
    let fs = shader.fragmentShader;
    fs = fs.replace('#include <lights_lambert_pars_fragment>', `
varying vec3 vViewPosition;
struct LambertMaterial { vec3 diffuseColor; float specularStrength; };
${DIRECT}
#define RE_Direct RE_Direct_Lambert
#define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
`);
    fs = fs.replace('void main() {', `uniform float uNight; uniform float uTime; uniform vec3 uToonRimCol; uniform float uToonRim;\n${h.fragPars || ''}\nvoid main() {`);
    fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${h.afterColor || ''}\n diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.88));`);
    if (h.emissive) fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${h.emissive}`);
    let tail = h.beforeOutput || '';
    if (opts.rim) {
      tail += `
  { float rim = 1.0 - saturate(dot(normalize(normal), normalize(vViewPosition)));
    outgoingLight += uToonRimCol * uToonRim * smoothstep(0.68, 0.86, rim) * diffuseColor.rgb * 1.6; }`;
    }
    fs = fs.replace('#include <opaque_fragment>', tail + '\n#include <opaque_fragment>');
    if (h.tail) fs = fs.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + h.tail);
    shader.fragmentShader = fs;
    let vs = shader.vertexShader;
    if (h.vertPars) vs = vs.replace('void main() {', h.vertPars + '\nvoid main() {');
    if (h.vertBegin) vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + h.vertBegin);
    if (h.vertWorld) vs = vs.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + h.vertWorld);
    vs = vs.replace('void main() {', 'uniform float uTime; uniform float uWind;\nvoid main() {');
    shader.vertexShader = vs;
    if (opts.onShader) opts.onShader(shader);
  };
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}

export function toonMat(params = {}, opts = {}) {
  return toonify(new THREE.MeshLambertMaterial(params), opts);
}

// Convert any GLTF material (Standard/Physical/Basic) to a toon Lambert.
export function convertMaterial(m, opts = {}) {
  if (m.userData && m.userData.toon) return m;
  const n = new THREE.MeshLambertMaterial({
    name: m.name,
    color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
    map: m.map || null,
    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0, 0, 0),
    emissiveMap: m.emissiveMap || null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    alphaMap: m.alphaMap || null,
    alphaTest: m.alphaTest || 0,
    transparent: m.transparent,
    opacity: m.opacity ?? 1,
    side: m.side,
    vertexColors: m.vertexColors,
  });
  if (opts.color) n.color.set(opts.color);
  toonify(n, opts);
  m.dispose && m.dispose();
  return n;
}

export function toonifyObject(root, opts = {}) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (Array.isArray(o.material)) o.material = o.material.map((m) => convertMaterial(m, opts));
    else o.material = convertMaterial(o.material, opts);
  });
}
