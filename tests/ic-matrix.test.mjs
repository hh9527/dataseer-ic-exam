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
  seed: 20260926, resources: 120, tenants: 30, days: 93, intervalMinutes: 60,
  anchor: '2026-11-25T02:44:00Z', examProfile: true, examQuestions: questionsDir,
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
    // 记录被破坏的行，使一轮校验能逐项核对五种守卫。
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

test('十月全卷基准库的跨表守卫和逐题反例', t => {
  const { path, manifest } = fixture(t, 'full', { seed: 424242, anchor: '2026-10-15T06:30:00Z' });
  const db = new DatabaseSync(path);
  try {
    assertConsistencyGuards(db, manifest);
    for (const timeZone of ['UTC', 'Asia/Shanghai', 'America/New_York', 'Europe/London', 'America/Havana']) {
      const report = checkExamCoverage(db, questionsDir, { anchor: manifest.options.anchor, timeZone });
      const activeVolumes = assertExamReport(report);
      assertCounterexamples(db, questionsDir, manifest.options.anchor, activeVolumes, undefined, timeZone);
    }
  } finally {
    db.close();
  }
});

for (const [name, sample, checkZones, reuse] of [
  ['UTC 零点与冬令时 Europe/London', midnight, ['UTC', 'Europe/London'], true],
  ['UTC 零点后', { seed: 20261111, anchor: '2026-11-25T00:30:00Z' }, ['UTC', 'Europe/London'], false],
  ['客户端当地零点', shanghaiMidnight, ['Asia/Shanghai'], false],
  ['客户端当地刚过零点', { ...shanghaiMidnight, anchor: '2026-11-24T16:05:00Z' }, ['Asia/Shanghai'], false],
  ['客户端当地零点后', { ...shanghaiMidnight, anchor: '2026-11-24T16:30:00Z' }, ['Asia/Shanghai'], false],
]) {
  test(`全卷参数覆盖 · ${name}`, t => {
    const current = fixture(t, String(sample.seed), sample, { reuse });
    const db = new DatabaseSync(current.path);
    try {
      for (const timeZone of checkZones) {
        const report = checkExamCoverage(db, questionsDir, { anchor: current.manifest.options.anchor, timeZone });
        const activeVolumes = assertExamReport(report);
        assertCounterexamples(db, questionsDir, current.manifest.options.anchor, activeVolumes, undefined, timeZone);
      }
    } finally {
      db.close();
    }
  });
}

test('C6 重放与跨卷零扰动', async t => {
  const subset = { ...midnight, volumes: ['C6'] };
  const baseline = fixture(t, 'c6', subset);
  await t.test('未传时区、显式 UTC 与显式 Asia/Shanghai 的 SQLite 文件摘要完全一致', t => {
    for (const timeZone of ['UTC', 'Asia/Shanghai']) {
      const replay = fixture(t, `replay-${timeZone.replaceAll('/', '-')}`, { ...subset, timeZone });
      assert.equal(replay.manifest.database.sha256, baseline.manifest.database.sha256);
      assert.equal(replay.manifest.options.timeZone, timeZone);
    }
  });
  // 全卷零点参数样本与 C6 子集库同种子同锚点，直接充当对照库
  const full = fixture(t, 'full-midnight', midnight, { reuse: true });
  const db = new DatabaseSync(baseline.path, { readOnly: true });
  try {
    db.exec(`ATTACH DATABASE '${full.path.replaceAll("'", "''")}' AS full`);
    // 启用其他卷不改变 C6 子集库的任何一行 KPI
    for (const { table } of model.datasets.filter(dataset => dataset.fields.some(field => field.column === 'ts'))) {
      const drifted = db.prepare(`SELECT count(*) n FROM (SELECT * FROM main.${table} EXCEPT SELECT * FROM full.${table})`).get().n;
      assert.equal(drifted, 0, `${table}: rows of the C6-only build are missing or changed in the full build`);
    }
    // 告警的身份、时间与状态逐行比对：CSN 随告警总数后移，反规范化的设备属性列（如 PRODUCTNAME）
    // 随新增设备的默认属性走，两者都不参与比对
    const columns = 'OCCURUTC, MEDN, MENAME, ALARMNAME, SEVERITY, ACKED, CLEARED, CLEARUTC, CLEARTIME';
    const alarms = `SELECT ${columns} FROM`;
    assert.ok(db.prepare('SELECT count(*) n FROM main.T_CURRENT_ALARM').get().n > 0, 'Baseline must contain alarms');
    assert.equal(db.prepare(`SELECT count(*) n FROM (${alarms} main.T_CURRENT_ALARM EXCEPT ${alarms} full.T_CURRENT_ALARM)`).get().n, 0,
      'Alarms of the C6-only build are missing or changed in the full build');
  } finally {
    db.close();
  }
});
