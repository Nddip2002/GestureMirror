import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const srcDir = resolve(rootDir, 'node_modules/@mediapipe/tasks-vision/wasm');
const destDir = resolve(rootDir, 'public/wasm');

if (existsSync(srcDir)) {
  mkdirSync(destDir, { recursive: true });
  cpSync(srcDir, destDir, { recursive: true, force: true });
  console.log('[postinstall] Copied MediaPipe WASM runtime files to public/wasm');
}
