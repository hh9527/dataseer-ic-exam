import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from './schema.mjs';

// 基座的模块与输入共同决定缓存身份。卷模块只在应用增量时执行。
const modules = [
  '../generate.mjs', '../exams/shared-baseline.mjs', '../icloud-alarm-profiles.mjs',
  '../icloud-availability.mjs', '../icloud-category-profiles.mjs', '../kpi-waveforms.mjs',
  '../pon-optics.mjs', '../utc-milliseconds.mjs', './background.mjs', './base-snapshot.mjs',
  './device-domains.mjs', './scenario-builder.mjs', './schema.mjs', './time-zone.mjs',
];

export function openBaseSnapshot(directory, inputs, build) {
  const key = hash(JSON.stringify([inputs, process.versions.node, process.versions.sqlite,
    modules.map(path => hash(readFileSync(new URL(path, import.meta.url))))]));
  mkdirSync(directory, { recursive: true });
  const path = join(directory, key);
  const hit = existsSync(path);
  if (!hit) {
    const staging = mkdtempSync(join(directory, '.snapshot-'));
    const candidate = join(staging, 'base');
    try {
      build(candidate);
      renameSync(candidate, path);
    } catch (error) {
      // 两个构建者可同时在独立暂存目录完成；原子发布的胜者提供相同基座。
      if (!['ENOTEMPTY', 'EEXIST'].includes(error.code) || error.dest !== path || !existsSync(path)) throw error;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  const manifest = JSON.parse(readFileSync(join(path, 'manifest.json')));
  return { path, key, hit, manifest };
}
