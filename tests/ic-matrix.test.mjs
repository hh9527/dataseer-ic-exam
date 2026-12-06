import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { generate, loadModel, validate } from '../data/ic/generate.mjs';
import { hasValidationFailures } from '../data/ic/validate.mjs';
import { assertCounterexamples, assertExamReport } from './support/exam-checks.mjs';
import { makeTempDir } from './support/temp-dir.mjs';

const questionsDir = fileURLToPath(new URL('../questions/', import.meta.url));
const model = loadModel();
const base = {
  seed: 20260926, resources: 120, tenants: 30, days: 93, intervalMinutes: 60,
  anchor: '2026-11-25T02:44:00Z', examProfile: true, examQuestions: questionsDir,
};

function fixture(t, name, overrides = {}) {
  const output = makeTempDir('ic-matrix-' + name + '-');
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const directory = join(output, 'data');
  const manifest = generate({ ...base, ...overrides, output: directory }, model);
  assert.equal(hasValidationFailures(manifest.checks), false, name + ': manifest validation');
  const volumes = assertExamReport(manifest.examCoverage, overrides.volumes);
  return { path: join(directory, manifest.database.file), manifest, volumes };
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
  const { path, manifest, volumes } = fixture(t, 'full', { seed: 424242, anchor: '2026-10-15T06:30:00Z' });
  const db = new DatabaseSync(path);
  try {
    assertConsistencyGuards(db, manifest);
    assertCounterexamples(db, questionsDir, manifest.options.anchor, volumes);
  } finally {
    db.close();
  }
});

for (const [name, seed, anchor] of [
  ['UTC 零点', 20260926, '2026-11-25T00:00:00Z'],
  ['UTC 零点后', 20261111, '2026-11-25T00:30:00Z'],
]) {
  test(`全卷参数覆盖 · ${name}`, t => fixture(t, String(seed), { seed, anchor }));
}

test('C6 重放与跨卷零扰动', async t => {
  const baselineVolumes = ['C6'];
  const addedVolumes = ['C8', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6'];
  const baseline = fixture(t, 'c6', { volumes: baselineVolumes });
  await t.test('相同输入的 SQLite 文件摘要一致', t => {
    const replay = fixture(t, 'replay', { volumes: baselineVolumes });
    assert.equal(replay.manifest.database.sha256, baseline.manifest.database.sha256);
  });
  const expanded = fixture(t, 'expanded', { volumes: [...baselineVolumes, ...addedVolumes] });
  const dbA = new DatabaseSync(baseline.path, { readOnly: true });
  const dbB = new DatabaseSync(expanded.path, { readOnly: true });
  try {
    const sharedDevices = [
      ['NetworkDeviceKPI', "SELECT id FROM EntNetworkElementView WHERE name IN ('Core-SW-01','Acc-SW-01') OR id='EntNetworkElementView-0001'"],
      ['ServerDeviceKPI', "SELECT id FROM PhysicalServerView WHERE name='江州计算-01' OR id='PhysicalServerView-0001'"],
      ['StorageDeviceKPI', "SELECT id FROM HuaweiStorageDevice WHERE name='存储阵列-01' UNION ALL SELECT id FROM FCSwitchDevice WHERE id='FCSwitchDevice-0001'"],
      ['PonDeviceKPI', "SELECT id FROM EntPonElement WHERE name='光接入设备-01'"],
      ['DeviceOnlineKPI', "SELECT id FROM EntNetworkElementView WHERE name IN ('Core-SW-01','Acc-SW-01')"],
    ];
    for (const [kpiTable, idSql] of sharedDevices) {
      const ids = dbA.prepare(idSql).all().map(r => r.id);
      assert(ids.length > 0, `Missing shared ids for ${kpiTable}`);
      for (const id of ids) {
        const rowsA = dbA.prepare(`SELECT * FROM ${kpiTable} WHERE resId=? ORDER BY ts`).all(id);
        const rowsB = dbB.prepare(`SELECT * FROM ${kpiTable} WHERE resId=? ORDER BY ts`).all(id);
        assert.ok(rowsA.length, `Missing baseline ${kpiTable} samples for ${id}`);
        assert.deepEqual(rowsA, rowsB, `${kpiTable} for ${id} drifted when adding ${addedVolumes.join(',')}`);
      }
    }

    const columns = 'OCCURUTC, MEDN, MENAME, ALARMNAME, SEVERITY, ACKED, CLEARED, CLEARUTC, CLEARTIME';
    const alarms = `SELECT ${columns} FROM T_CURRENT_ALARM`;
    const order = `ORDER BY ${columns}`;
    const filter = addedVolumes.map(() => 'MENAME NOT GLOB ?').join(' AND ');
    const expected = dbA.prepare(`${alarms} ${order}`).all();
    assert.ok(expected.length, 'Baseline must contain alarms');
    assert.deepEqual(dbB.prepare(`${alarms} WHERE MENAME IS NULL OR (${filter}) ${order}`).all(...addedVolumes.map(id => id + '-*')), expected);
  } finally {
    dbB.close();
    dbA.close();
  }
});
