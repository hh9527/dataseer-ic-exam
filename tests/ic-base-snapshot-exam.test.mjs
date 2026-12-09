import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { generate, loadModel } from '../data/ic/generate.mjs';
import { makeTempDir } from './support/temp-dir.mjs';

const questions = fileURLToPath(new URL('../questions/', import.meta.url));
const model = loadModel();
const directory = makeTempDir('ic-base-snapshot-exam-');
after(() => rmSync(directory, { recursive: true, force: true }));

const common = {
  seed: 1,
  resources: 120,
  tenants: 30,
  days: 31,
  intervalMinutes: 60,
  anchor: '2026-11-25T02:44:00Z',
  timeZone: 'Asia/Shanghai',
  examProfile: true,
  examQuestions: questions,
  integrity: 'quick',
  volumes: ['D6'],
};

function assertUserTablesMatch(leftDbPath, rightDbPath, tables) {
  const db = new DatabaseSync(leftDbPath, { readOnly: true });
  try {
    db.prepare('ATTACH DATABASE ? AS other').run(rightDbPath);
    for (const table of Object.keys(tables)) {
      const name = '"' + table.replaceAll('"', '""') + '"';
      const onlyLeft = db.prepare(`SELECT * FROM main.${name} EXCEPT SELECT * FROM other.${name} LIMIT 1`).get();
      const onlyRight = db.prepare(`SELECT * FROM other.${name} EXCEPT SELECT * FROM main.${name} LIMIT 1`).get();
      assert.equal(onlyLeft, undefined, `${table}: left-only row`);
      assert.equal(onlyRight, undefined, `${table}: right-only row`);
    }
  } finally {
    db.close();
  }
}

test('考卷暖路径复用基座：跨卷同键、冷热用户表一致、examProfile 变化未命中', () => {
  const baseSnapshot = join(directory, 'snapshots');
  const cold = generate({ ...common, output: join(directory, 'cold') }, model);
  const miss = generate({ ...common, baseSnapshot, output: join(directory, 'miss') }, model);
  const warm = generate({ ...common, baseSnapshot, output: join(directory, 'warm') }, model);
  const otherVolume = generate({
    ...common, volumes: ['C6'], baseSnapshot, output: join(directory, 'c6'),
  }, model);

  assert.equal(miss.baseSnapshot.hit, false);
  assert.equal(warm.baseSnapshot.hit, true);
  assert.equal(warm.baseSnapshot.key, miss.baseSnapshot.key);
  assert.equal(otherVolume.baseSnapshot.hit, true);
  assert.equal(otherVolume.baseSnapshot.key, miss.baseSnapshot.key);
  assert.notEqual(otherVolume.database.sha256, warm.database.sha256);

  assertUserTablesMatch(
    join(directory, 'cold/icloud.sqlite'),
    join(directory, 'warm/icloud.sqlite'),
    cold.tables,
  );
  assert.deepEqual(warm.examCoverage?.failures ?? [], []);
  assert.equal(warm.examCoverage?.passed, true);

  const withoutExam = generate({
    seed: 1,
    resources: 120,
    days: 31,
    intervalMinutes: 60,
    anchor: '2026-11-25T02:44:00Z',
    integrity: 'quick',
    baseSnapshot,
    output: join(directory, 'no-exam'),
  }, model);
  assert.equal(withoutExam.baseSnapshot.hit, false);
  assert.notEqual(withoutExam.baseSnapshot.key, miss.baseSnapshot.key);
});
