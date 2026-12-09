import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { checkExamCoverage } from '../data/ic/coverage.mjs';
import { generate, loadModel, validate } from '../data/ic/generate.mjs';
import { hasValidationFailures } from '../data/ic/validate.mjs';
import { assertCounterexamples, assertExamReport } from './support/exam-checks.mjs';
import { makeTempDir } from './support/temp-dir.mjs';

const questionsDir = fileURLToPath(new URL('../questions/', import.meta.url));
const model = loadModel();
const base = {
  seed: 20260926, resources: 120, tenants: 30, days: 31, intervalMinutes: 60,
  examProfile: true, examQuestions: questionsDir,
  integrity: 'quick',
};
const midnight = { seed: 20260926, anchor: '2026-11-25T00:00:00Z' };
const shanghaiMidnight = { seed: 20261201, anchor: '2026-11-24T16:00:00Z', timeZone: 'Asia/Shanghai' };

// 跨用例复用的夹具按参数只生成一次，进程结束时释放
const sharedFixtures = new Map();
after(() => {
  for (const shared of sharedFixtures.values()) rmSync(shared.output, { recursive: true, force: true });
  sharedFixtures.clear();
});

function fixture(t, name, overrides = {}, { reuse = false } = {}) {
  const key = reuse ? JSON.stringify(overrides) : null;
  const shared = reuse ? sharedFixtures.get(key) : undefined;
  if (shared) return shared.sample;
  const output = makeTempDir('ic-matrix-' + name + '-');
  if (!reuse) t.after(() => rmSync(output, { recursive: true, force: true }));
  const directory = join(output, 'data');
  const manifest = generate({ ...base, ...overrides, output: directory }, model);
  assert.equal(hasValidationFailures(manifest.checks), false, name + ': manifest validation');
  const volumes = assertExamReport(manifest.examCoverage, overrides.volumes);
  const sample = { path: join(directory, manifest.database.file), manifest, volumes };
  if (reuse) sharedFixtures.set(key, { output, sample });
  return sample;
}

function assertConsistencyGuards(db, manifest) {
  db.exec('SAVEPOINT inconsistent_rows');
  try {
    const link = db.prepare("UPDATE EnterprisePhysicalLink SET aNeName='WRONG_NAME' WHERE rowid=1 RETURNING id").get();
    const port = db.prepare("UPDATE EnterpriseNetworkLTP SET tenantId='wrong-tenant' WHERE rowid=1 RETURNING id").get();
    const device = db.prepare("UPDATE EntNetworkElementView SET tenantId='wrong-tenant' WHERE name='Core-SW-01' RETURNING id").get();
    const alarm = db.prepare(`UPDATE T_CURRENT_ALARM SET CLEARTIME=CLEARUTC+1
      WHERE rowid=(SELECT rowid FROM T_CURRENT_ALARM WHERE CLEARED=1 LIMIT 1) RETURNING CSN`).get();
    const ups = db.prepare("SELECT id FROM EntNetworkElementView WHERE classification='ne.category.ups' LIMIT 1").get();
    assert.ok(ups, 'Expected UPS device in exam DB');
    db.prepare('UPDATE EnterpriseNetworkLTP SET refParentNE=? WHERE rowid=2').run(ups.id);

    const checks = validate(db, model, manifest.tables, {
      anchor: manifest.window.endExclusive,
      start: manifest.window.start,
      examProfile: true,
      integrity: 'quick',
      anomalies: [{ code: 'tenant-site-mismatch', table: 'EntNetworkElementView', rowKey: 'EntNetworkElementView-C7-conflict-01' }],
    });
    assert.ok(checks.invalidLinkRedundancy.includes(link.id), 'Link endpoint name');
    assert.ok(checks.invalidChildOwnership.some(x => x.table === 'EnterpriseNetworkLTP'
      && x.id === port.id && x.reason === 'child-parent-mismatch'), 'Port tenant');
    assert.ok(checks.invalidChildOwnership.some(x => x.table === 'EntNetworkElementView'
      && x.id === device.id && x.reason === 'tenant-site-mismatch'), 'Device site tenant');
    assert.ok(!checks.invalidChildOwnership.some(x => x.id === 'EntNetworkElementView-C7-conflict-01'
      && x.reason === 'tenant-site-mismatch'), 'Registered C7 anomaly');
    assert.ok(checks.invalidAlarmClearTimes.includes(alarm.CSN), 'Alarm clear time');
    assert.ok(checks.invalidNonEthernetPorts.some(x => x.id === ups.id), 'UPS Ethernet port');
  } finally {
    db.exec('ROLLBACK TO inconsistent_rows; RELEASE inconsistent_rows');
  }
}

function assertCoverageAndCounterexamples(db, anchor, timeZones) {
  for (const timeZone of timeZones) {
    const report = checkExamCoverage(db, questionsDir, { anchor, timeZone });
    const activeVolumes = assertExamReport(report);
    assertCounterexamples(db, questionsDir, anchor, activeVolumes, undefined, timeZone);
  }
}

// 十月 06:30：D4-018 反例与跨日场景；时区环保留 UTC / 上海 / 一个冬令时区。
test('十月全卷基准库的跨表守卫和逐题反例', t => {
  const { path, manifest } = fixture(t, 'full', { seed: 424242, anchor: '2026-10-15T06:30:00Z' });
  const db = new DatabaseSync(path);
  try {
    assertConsistencyGuards(db, manifest);
    assertCoverageAndCounterexamples(db, manifest.options.anchor,
      ['UTC', 'Asia/Shanghai', 'Europe/London']);
  } finally {
    db.close();
  }
});

// UTC 零点：D2/D3/D4 的 end === todayStart 边界。
test('全卷参数覆盖 · UTC 零点', t => {
  const { path, manifest } = fixture(t, 'midnight', midnight, { reuse: true });
  const db = new DatabaseSync(path);
  try {
    assertCoverageAndCounterexamples(db, manifest.options.anchor, ['UTC']);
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
    assertCoverageAndCounterexamples(db, manifest.options.anchor, ['UTC']);
  } finally {
    db.close();
  }
});

// 客户端当地零点：非 UTC 日界；16:05/16:30 与此重叠，不再单独造库。
test('全卷参数覆盖 · 客户端当地零点', t => {
  const { path, manifest } = fixture(t, 'shanghai-midnight', shanghaiMidnight);
  const db = new DatabaseSync(path);
  try {
    assertCoverageAndCounterexamples(db, manifest.options.anchor, ['Asia/Shanghai']);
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
