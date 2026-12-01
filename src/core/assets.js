// Asset loading helpers (GLTF + meshopt, textures, JSON) with caching.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ASSET } from './config.js';

const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const texLoader = new THREE.TextureLoader();
const cache = new Map();

export function loadGLTF(path) {
  const url = path.startsWith('/') ? path : ASSET + path;
  if (!cache.has(url)) cache.set(url, gltfLoader.loadAsync(url));
  return cache.get(url);
}

export function loadJSON(path) {
  const url = path.startsWith('/') ? path : ASSET + path;
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => r.json()));
  return cache.get(url);
}

export function loadTex(path, { srgb = true, repeat = true } = {}) {
  const url = path.startsWith('/') ? path : ASSET + path;
  const key = url + (srgb ? ':s' : ':l');
  if (!cache.has(key)) {
    const t = texLoader.load(url);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    cache.set(key, t);
  }
  return cache.get(key);
}

export function loadAudioBuffer(ctx, path) {
  const url = path.startsWith('/') ? path : ASSET + path;
  const key = 'audio:' + url;
  if (!cache.has(key)) cache.set(key, fetch(url).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).catch(() => null));
  return cache.get(key);
}
