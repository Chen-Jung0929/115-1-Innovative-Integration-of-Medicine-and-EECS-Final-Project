import { cp, mkdir } from 'node:fs/promises';
await mkdir('public/mediapipe', { recursive: true });
await cp('node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe/wasm', { recursive: true });
await mkdir('public/licenses', { recursive: true });
await cp('node_modules/mediabunny/LICENSE', 'public/licenses/mediabunny-MPL-2.0.txt');
console.log('Local MediaPipe WASM assets ready (from lockfile dependency)');
