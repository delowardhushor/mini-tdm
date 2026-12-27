/* Packs the current three.js (npm "three", a dev dependency) and the add-ons the game uses into ONE classic script: vendor/three.bundle.js (global `THREE`).
   The game's scripts are plain <script> files, and three stopped shipping those, so we make our own.      Run:  node tools/build-three.mjs */
import { build } from 'esbuild';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = `
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
window.THREE = Object.assign({}, T, { GLTFLoader, HDRLoader, MeshoptDecoder, SkeletonUtils, mergeGeometries, RoundedBoxGeometry, EffectComposer, RenderPass, ShaderPass, UnrealBloomPass });
`;
const out = path.join(root, 'vendor', 'three.bundle.js');
await build({ stdin: { contents: entry, resolveDir: root, loader: 'js' }, bundle: true, minify: true, format: 'iife', target: 'es2020', legalComments: 'inline', outfile: out });
console.log('vendor/three.bundle.js', (fs.statSync(out).size / 1024 | 0) + ' KB, three r' + JSON.parse(fs.readFileSync(path.join(root, 'node_modules/three/package.json'))).version);
