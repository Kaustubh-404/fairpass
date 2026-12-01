// Tiny crash-safe JSON persistence: write to a temp file, then rename over the old one.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

export function loadJson<T>(file: string, fallback: () => T): T {
  if (!existsSync(file)) return fallback();
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (e) {
    console.warn(`[store] ${file} is unreadable (${e instanceof Error ? e.message : e}); starting fresh`);
    return fallback();
  }
}

export function saveJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file);
}
