// 快速入口（不是全量矩阵）：只生成一个全卷数据集（十月 06:30），只跑 UTC 一个时区，
// 执行完整 coverage 与全部反例，并保留跨表一致性守卫。它不覆盖 Asia/Shanghai、
// Europe/London 的额外时区反例，也不覆盖 UTC 零点/零点后/上海零点/C6 等场景；
// 这些场景仍由 npm run test:matrix 覆盖。
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { tuneSqlite } from './support/sqlite-tuning.mjs';
import {
  assertConsistencyGuards,
  assertCoverageAndCounterexamples,
  createFixtureStore,
  describeCoverageSummary,
} from './support/matrix-fixtures.mjs';

const fixtures = createFixtureStore();
after(() => fixtures.cleanup());

test('快速矩阵 · 十月全卷单一 UTC 时区的完整 coverage 与全部反例', t => {
  const { path, manifest } = fixtures.fixture(t, 'fast-full', { seed: 424242, anchor: '2026-10-15T06:30:00Z' });
  const db = new DatabaseSync(path);
  try {
    tuneSqlite(db);
    assertConsistencyGuards(db, manifest);
    const summary = assertCoverageAndCounterexamples(db, manifest.options.anchor, ['UTC'], { manifest, databasePath: path });
    assert.equal(summary.canonical.evaluated, summary.declaredCounterexamples,
      'fast matrix must evaluate every declared counterexample in its single UTC timezone');
    t.diagnostic('快速矩阵覆盖: ' + describeCoverageSummary(summary));
  } finally {
    db.close();
  }
});
