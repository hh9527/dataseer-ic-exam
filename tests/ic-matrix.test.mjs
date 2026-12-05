import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { checkExamCoverage } from '../data/ic/coverage.mjs';
import { generate, loadModel, validate } from '../data/ic/generate.mjs';
import { hasValidationFailures } from '../data/ic/validate.mjs';

const questionsDir = fileURLToPath(new URL('../questions/', import.meta.url));
const model = loadModel();
const rootTmp = mkdtempSync(join(process.env.TMPDIR || join(homedir(), '.cache/tmp'), 'ic-matrix-'));

try {
  // 1. 参数健壮性矩阵：--resources 120、3 组不同 --seed、2 组不同 --anchor-utc
  const matrixCases = [
    { name: 'min-resources-120', seed: 20260926, resources: 120, tenants: 30, days: 93, intervalMinutes: 60, anchor: '2026-11-25T02:44:00Z' },
    { name: 'seed-20261111', seed: 20261111, resources: 120, tenants: 30, days: 93, intervalMinutes: 60, anchor: '2026-11-25T02:44:00Z' },
    { name: 'anchor-2026-10-15', seed: 424242, resources: 120, tenants: 30, days: 93, intervalMinutes: 60, anchor: '2026-10-15T06:30:00Z' },
  ];
  for (const cfg of matrixCases) {
    const outDir = join(rootTmp, cfg.name);
    const manifest = generate({ ...cfg, examProfile: true, examQuestions: questionsDir, output: outDir }, model);
    assert.equal(hasValidationFailures(manifest.checks), false, `${cfg.name}: validation failed: ${JSON.stringify(manifest.checks)}`);
    assert.equal(manifest.examCoverage.questions, 436, `${cfg.name}: expected 436 questions`);
    assert.equal(manifest.examCoverage.passed, true, `${cfg.name}: exam coverage failed`);
  }

  // 2. 确定性与跨卷无扰动验收：--volumes C6 两次生成一致，且与 --volumes C6,C8,D1,D2,D3 对比 Tier-0/共享基座零扰动
  const baseOpts = { seed: 20260926, resources: 120, tenants: 30, days: 93, intervalMinutes: 60, anchor: '2026-11-25T02:44:00Z', examProfile: true, examQuestions: questionsDir };
  const c6aDir = join(rootTmp, 'vol-c6-a');
  const c6bDir = join(rootTmp, 'vol-c6-b');
  const c6c8d1Dir = join(rootTmp, 'vol-c6c8d1d2d3');

  const c6a = generate({ ...baseOpts, volumes: ['C6'], output: c6aDir }, model);
  const c6b = generate({ ...baseOpts, volumes: ['C6'], output: c6bDir }, model);
  const c6c8d1 = generate({ ...baseOpts, volumes: ['C6', 'C8', 'D1', 'D2', 'D3'], output: c6c8d1Dir }, model);

  assert.equal(c6a.database.sha256, c6b.database.sha256, 'Identical inputs must produce identical database hash');
  assert.deepEqual(readFileSync(join(c6aDir, 'icloud.sqlite')), readFileSync(join(c6bDir, 'icloud.sqlite')));
  assert.equal(c6a.examCoverage.questions, 44);
  assert.equal(c6c8d1.examCoverage.questions, 175);

  const dbA = new DatabaseSync(join(c6aDir, 'icloud.sqlite'), { readOnly: true });
  const dbB = new DatabaseSync(join(c6c8d1Dir, 'icloud.sqlite'), { readOnly: true });
  try {
    // Tier-0 与 shared-baseline 设备的 KPI 采样逐行完全一致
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
        assert.deepEqual(rowsA, rowsB, `${kpiTable} for ${id} drifted when adding C8/D1/D2/D3`);
      }
    }

    // Tier-0 与 shared-baseline 告警在增删 C8/D1/D2/D3 后保持完全一致（排除 C8/D1/D2/D3 自身设备告警）
    const alarmSql = "SELECT OCCURUTC, MEDN, ALARMNAME, SEVERITY, ACKED, CLEARED, CLEARUTC, CLEARTIME FROM T_CURRENT_ALARM WHERE MENAME NOT LIKE 'C8-%' AND MENAME NOT LIKE 'D1-%' AND MENAME NOT LIKE 'D2-%' AND MENAME NOT LIKE 'D3-%' ORDER BY OCCURUTC, MEDN, ALARMNAME";
    assert.deepEqual(dbA.prepare(alarmSql).all(), dbB.prepare(alarmSql).all(), 'Baseline/Tier-0 alarms drifted when adding C8/D1/D2/D3');
  } finally {
    dbA.close();
    dbB.close();
  }

  // 3. 跨表一致性校验负向验证（在 min-resources-120 库副本 SAVEPOINT 内测试）
  const checkDb = new DatabaseSync(join(rootTmp, 'min-resources-120', 'icloud.sqlite'));
  const minManifest = JSON.parse(readFileSync(join(rootTmp, 'min-resources-120', 'manifest.json'), 'utf8'));
  const baseValidateOpts = {
    anchor: '2026-11-25T02:44:00Z',
    start: minManifest.window.start,
    examProfile: true,
    anomalies: [{ code: 'tenant-site-mismatch', table: 'EntNetworkElementView', rowKey: 'EntNetworkElementView-C7-conflict-01' }],
  };
  try {
    assert.equal(hasValidationFailures(validate(checkDb, model, minManifest.tables, baseValidateOpts)), false);

    // 3a. 破坏链路冗余字段
    checkDb.exec('SAVEPOINT neg_check');
    checkDb.exec("UPDATE EnterprisePhysicalLink SET aNeName='WRONG_NAME' WHERE rowid=1");
    assert.ok(validate(checkDb, model, minManifest.tables, baseValidateOpts).invalidLinkRedundancy.length > 0);
    checkDb.exec('ROLLBACK TO neg_check; RELEASE neg_check');

    // 3b. 破坏子部件租户一致
    checkDb.exec('SAVEPOINT neg_check');
    checkDb.exec("UPDATE EnterpriseNetworkLTP SET tenantId='wrong-tenant' WHERE rowid=1");
    assert.ok(validate(checkDb, model, minManifest.tables, baseValidateOpts).invalidChildOwnership.some(x => x.reason === 'child-parent-mismatch'));
    checkDb.exec('ROLLBACK TO neg_check; RELEASE neg_check');

    // 3c. 未登记白名单的设备-站点租户冲突应被拦截
    checkDb.exec('SAVEPOINT neg_check');
    checkDb.exec("UPDATE EntNetworkElementView SET tenantId='wrong-tenant' WHERE name='Core-SW-01'");
    assert.ok(validate(checkDb, model, minManifest.tables, baseValidateOpts).invalidChildOwnership.some(x => x.reason === 'tenant-site-mismatch'));
    checkDb.exec('ROLLBACK TO neg_check; RELEASE neg_check');

    // 3d. 破坏已清除告警 CLEARTIME != CLEARUTC
    checkDb.exec('SAVEPOINT neg_check');
    checkDb.exec('UPDATE T_CURRENT_ALARM SET CLEARTIME=CLEARUTC+1 WHERE CLEARED=1');
    assert.ok(validate(checkDb, model, minManifest.tables, baseValidateOpts).invalidAlarmClearTimes.length > 0);
    checkDb.exec('ROLLBACK TO neg_check; RELEASE neg_check');

    // 3e. 给 UPS 设备挂载多余以太网口应被拦截
    checkDb.exec('SAVEPOINT neg_check');
    const ups = checkDb.prepare("SELECT id FROM EntNetworkElementView WHERE classification='ne.category.ups' LIMIT 1").get();
    assert(ups, 'Expected UPS device in exam DB');
    checkDb.prepare('UPDATE EnterpriseNetworkLTP SET refParentNE=? WHERE rowid=1').run(ups.id);
    assert.ok(validate(checkDb, model, minManifest.tables, baseValidateOpts).invalidNonEthernetPorts.some(x => x.id === ups.id));
    checkDb.exec('ROLLBACK TO neg_check; RELEASE neg_check');

    // 4. 全卷结构化反例验收（无 --volumes 过滤，核对全部 18 卷 436 题及共享/卷专属反例零跨卷泄漏）
    const examTestPath = fileURLToPath(new URL('./icloud-exam.test.mjs', import.meta.url));
    const examTestRes = spawnSync(
      process.execPath,
      [examTestPath, join(rootTmp, 'min-resources-120', 'icloud.sqlite'), questionsDir, '2026-11-25T02:44:00Z'],
      { encoding: 'utf8' },
    );
    assert.equal(examTestRes.status, 0, `Full-volume icloud-exam.test.mjs failed:\n${examTestRes.stderr}\n${examTestRes.stdout}`);
    assert.match(examTestRes.stdout, /Passed: 436 question contracts across 18 volumes/);

    // 5. 午夜锚点与下界窗口边界验证（2026-11-25T00:00:00Z）
    const midnightD1 = generate({ ...baseOpts, anchor: '2026-11-25T00:00:00Z', volumes: ['D1'], output: join(rootTmp, 'midnight-d1') }, model);
    assert.equal(midnightD1.examCoverage.questions, 30);
    assert.equal(midnightD1.examCoverage.passed, true);

    assert.throws(
      () => generate({ ...baseOpts, anchor: '2026-11-25T00:00:00Z', volumes: ['D2'], output: join(rootTmp, 'midnight-d2') }, model),
      /D2 today-window questions/,
    );
    assert.throws(
      () => generate({ ...baseOpts, anchor: '2026-11-25T01:30:00Z', volumes: ['D2'], output: join(rootTmp, 'early-d2') }, model),
      /D2 today-window questions/,
    );
    assert.throws(
      () => generate({ ...baseOpts, anchor: '2026-11-25T00:00:00Z', volumes: ['D3'], output: join(rootTmp, 'midnight-d3') }, model),
      /D3 today-window questions/,
    );

    assert.throws(
      () => checkExamCoverage(checkDb, questionsDir, { anchor: '2026-11-25T00:00:00Z', volumes: ['D2'] }),
      /D2 today-window questions/,
    );
    assert.throws(
      () => checkExamCoverage(checkDb, questionsDir, { anchor: '2026-11-25T00:00:00Z', volumes: ['D3'] }),
      /D3 today-window questions/,
    );

    const boundaryD2 = generate({ ...baseOpts, anchor: '2026-11-25T02:00:00Z', volumes: ['D2'], output: join(rootTmp, 'boundary-d2') }, model);
    assert.equal(boundaryD2.examCoverage.questions, 28);
    assert.equal(boundaryD2.examCoverage.passed, true);

    const boundaryD3 = generate({ ...baseOpts, anchor: '2026-11-25T01:00:00Z', volumes: ['D3'], output: join(rootTmp, 'boundary-d3') }, model);
    assert.equal(boundaryD3.examCoverage.questions, 24);
    assert.equal(boundaryD3.examCoverage.passed, true);
  } finally {
    checkDb.close();
  }

  console.log('Passed: parameter robustness matrix (resources=120, multiple seeds/anchors), determinism, zero cross-volume perturbation, negative consistency checks, full-volume counterexamples, and midnight-anchor guards');
} finally {
  rmSync(rootTmp, { recursive: true, force: true });
}
