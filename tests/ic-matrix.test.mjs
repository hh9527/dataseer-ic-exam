import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { tuneSqlite } from './support/sqlite-tuning.mjs';
import {
  assertConsistencyGuards,
  assertCoverageAndCounterexamples,
  createFixtureStore,
  describeCoverageSummary,
  describeSensitiveCounterexamples,
  model,
} from './support/matrix-fixtures.mjs';

// 跨用例复用的夹具按参数只生成一次，进程结束时释放
const fixtures = createFixtureStore();
after(() => fixtures.cleanup());
const { fixture } = fixtures;

const midnight = { seed: 20260926, anchor: '2026-11-25T00:00:00Z' };
const shanghaiMidnight = { seed: 20261201, anchor: '2026-11-24T16:00:00Z', timeZone: 'Asia/Shanghai' };

// 十月 06:30：D4-018 反例与跨日场景；时区环保留 UTC / 上海 / 一个冬令时区。
test('十月全卷基准库的跨表守卫和逐题反例', t => {
  const { path, manifest } = fixture(t, 'full', { seed: 424242, anchor: '2026-10-15T06:30:00Z' });
  const db = new DatabaseSync(path);
  try {
    tuneSqlite(db);
    assertConsistencyGuards(db, manifest);
    const summary = assertCoverageAndCounterexamples(db, manifest.options.anchor,
      ['UTC', 'Asia/Shanghai', 'Europe/London'], { manifest, databasePath: path });
    t.diagnostic('时区覆盖: ' + describeCoverageSummary(summary));
    t.diagnostic('时区敏感反例: ' + describeSensitiveCounterexamples(summary));
    // 静态 SQL 的反例也可能因目标见证的当地日窗口随时区变化；推导不能只看 SQL 类型。
    assert.ok(summary.sensitive.some(entry => entry.questionId === 'D4-018'),
      'D4-018 must stay timezone-sensitive through its target witness in extra timezones');
  } finally {
    db.close();
  }
});

// UTC 零点：D2/D3/D4 的 end === todayStart 边界。
test('全卷参数覆盖 · UTC 零点', t => {
  const { path, manifest } = fixture(t, 'midnight', midnight, { reuse: true });
  const db = new DatabaseSync(path);
  try {
    tuneSqlite(db);
    const summary = assertCoverageAndCounterexamples(db, manifest.options.anchor, ['UTC'], { manifest, databasePath: path });
    t.diagnostic('UTC 零点覆盖: ' + describeCoverageSummary(summary));
  } finally {
    db.close();
  }
});

// UTC 00:30：C8-037 在零点 minimum 为 0，需要半小时窗口仍要求 1 行。
test('全卷参数覆盖 · UTC 零点后', t => {
  const { path, manifest } = fixture(t, 'after-midnight', {
    seed: 20261111, anchor: '2026-11-25T00:30:00Z',
  });
  const db = new DatabaseSync(path);
  try {
    tuneSqlite(db);
    const summary = assertCoverageAndCounterexamples(db, manifest.options.anchor, ['UTC'], { manifest, databasePath: path });
    t.diagnostic('UTC 零点后覆盖: ' + describeCoverageSummary(summary));
  } finally {
    db.close();
  }
});

// 客户端当地零点：非 UTC 日界；16:05/16:30 与此重叠，不再单独造库。
test('全卷参数覆盖 · 客户端当地零点', t => {
  const { path, manifest } = fixture(t, 'shanghai-midnight', shanghaiMidnight);
  const db = new DatabaseSync(path);
  try {
    tuneSqlite(db);
    const summary = assertCoverageAndCounterexamples(db, manifest.options.anchor, ['Asia/Shanghai'], { manifest, databasePath: path });
    t.diagnostic('上海零点覆盖: ' + describeCoverageSummary(summary));
  } finally {
    db.close();
  }
});

// C6 子集相对全卷零扰动。timeZone 不改库字节由 generate 契约与非考卷路径保证，不再为时区重放造库。
test('C6 跨卷零扰动', t => {
  const subset = { ...midnight, volumes: ['C6'] };
  const baseline = fixture(t, 'c6', subset);
  const full = fixture(t, 'full-midnight', midnight, { reuse: true });
  const db = new DatabaseSync(baseline.path, { readOnly: true });
  try {
    tuneSqlite(db);
    db.exec(`ATTACH DATABASE '${full.path.replaceAll("'", "''")}' AS full`);
    for (const { table } of model.datasets.filter(dataset => dataset.fields.some(field => field.column === 'ts'))) {
      const drifted = db.prepare(`SELECT count(*) n FROM (SELECT * FROM main.${table} EXCEPT SELECT * FROM full.${table})`).get().n;
      assert.equal(drifted, 0, `${table}: rows of the C6-only build are missing or changed in the full build`);
    }
    const columns = 'OCCURUTC, MEDN, MENAME, ALARMNAME, SEVERITY, ACKED, CLEARED, CLEARUTC, CLEARTIME';
    const alarms = `SELECT ${columns} FROM`;
    assert.ok(db.prepare('SELECT count(*) n FROM main.T_CURRENT_ALARM').get().n > 0, 'Baseline must contain alarms');
    assert.equal(db.prepare(`SELECT count(*) n FROM (${alarms} main.T_CURRENT_ALARM EXCEPT ${alarms} full.T_CURRENT_ALARM)`).get().n, 0,
      'Alarms of the C6-only build are missing or changed in the full build');
  } finally {
    db.close();
  }
});
