import { copyFile, mkdir } from 'node:fs/promises';
import { deviceName } from '../max/device.mjs';

const downloads = new URL('../dist/downloads/', import.meta.url);
await mkdir(downloads, { recursive: true });
await copyFile(new URL('../dist-max/' + deviceName, import.meta.url), new URL(deviceName, downloads));
console.log('Added the Max for Live device to dist/downloads');
