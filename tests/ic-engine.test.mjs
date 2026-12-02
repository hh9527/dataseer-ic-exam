import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { checkExamCoverage, ExamCoverageError } from '../data/ic/coverage.mjs';
import { OwnershipConflictError, OwnershipLedger, ScenarioBuilder } from '../data/ic/engine/scenario-builder.mjs';
import { keyedRandom } from '../data/ic/engine/schema.mjs';
import { resolveVolumes, validateRegistry } from '../data/ic/exams/registry.mjs';

function makeMockSchemaCtx() {
  return {
    anchorMs: 1700000000000,
    tables: new Map([
      ['EntNetworkElementView', { fields: [{ column: 'id', is_key: true }, { column: 'name' }] }],
      ['V_SITE', { fields: [{ column: 'SITE_ID', is_key: true }, { column: 'NAME' }] }],
    ]),
    primaryKey(table) {
      return table === 'V_SITE' ? 'SITE_ID' : 'id';
    },
    createDefaultRow(table, _index, overrides) {
      return { ...overrides };
    },
    validateRow(_table, row) {
      return row;
    },
  };
}

test('keyedRandom is stateless, deterministic and bounded in [0, 1)', () => {
  const a = keyedRandom(20260926, 'NetworkDeviceKPI', 'dev-1', 1700000000000, 'cpuUsage');
  const b = keyedRandom(20260926, 'NetworkDeviceKPI', 'dev-1', 1700000000000, 'cpuUsage');
  const c = keyedRandom(20260926, 'NetworkDeviceKPI', 'dev-2', 1700000000000, 'cpuUsage');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(a >= 0 && a < 1);
  assert.ok(c >= 0 && c < 1);
});

test('OwnershipLedger blocks cross-volume claims and unauthorized mutations', () => {
  const ledger = new OwnershipLedger();
  const schemaCtx = makeMockSchemaCtx();
  const rows = new Map([
    ['EntNetworkElementView', [{ id: 'dev-t0', name: 'Tier0' }, { id: 'dev-shared', name: 'Shared' }]],
    ['V_SITE', [{ SITE_ID: 'site-1', NAME: 'HQ' }]],
  ]);
  const hooks = { explicitComponents: new Map(), devicePorts: new Map(), pinnedStatus: new Set(), addedLinks: [], addedAlarms: [], metricOverrides: [], customMetrics: [], extraTimes: [] };

  const sharedBuilder = new ScenarioBuilder({ owner: 'shared-baseline', schemaCtx, rows, ledger, hooks });
  const claimed = sharedBuilder.claim('EntNetworkElementView', r => r.id === 'dev-shared', 'shared');
  assert.equal(claimed.id, 'dev-shared');
  ledger.freezeOwner('shared-baseline');

  const c6Builder = new ScenarioBuilder({ owner: 'C6', schemaCtx, rows, ledger, hooks });
  assert.throws(
    () => c6Builder.claim('EntNetworkElementView', r => r.id === 'dev-shared', 'steal'),
    err => err instanceof OwnershipConflictError && err.existingOwner === 'shared-baseline' && err.volume === 'C6',
  );

  // 绕过 builder 直接修改 shared-baseline 行应被快照守卫拦截
  const before = ledger.snapshotNonOwned(rows, 'C6', schemaCtx.primaryKey);
  rows.get('EntNetworkElementView')[1].name = 'Tampered';
  assert.throws(
    () => ledger.assertNoUnauthorizedMutations(rows, 'C6', before, schemaCtx.primaryKey),
    err => err instanceof OwnershipConflictError && err.existingOwner === 'shared-baseline',
  );
  rows.get('EntNetworkElementView')[1].name = 'Shared';

  // 绕过 builder 直接修改未认领 Tier-0 行应被拦截
  const beforeT0 = ledger.snapshotNonOwned(rows, 'C6', schemaCtx.primaryKey);
  rows.get('EntNetworkElementView')[0].name = 'TamperedTier0';
  assert.throws(
    () => ledger.assertNoUnauthorizedMutations(rows, 'C6', beforeT0, schemaCtx.primaryKey),
    err => err instanceof OwnershipConflictError && err.existingOwner === 'unclaimed-tier0',
  );
  rows.get('EntNetworkElementView')[0].name = 'Tier0';

  // 绕过 builder 直接向 rows.push 新行应被拦截
  const beforePush = ledger.snapshotNonOwned(rows, 'C6', schemaCtx.primaryKey);
  rows.get('EntNetworkElementView').push({ id: 'rogue', name: 'Rogue' });
  assert.throws(
    () => ledger.assertNoUnauthorizedMutations(rows, 'C6', beforePush, schemaCtx.primaryKey),
    OwnershipConflictError,
  );
});

test('ScenarioBuilder.addAlarm enforces relative negative offsets', () => {
  const ledger = new OwnershipLedger();
  const schemaCtx = makeMockSchemaCtx();
  const rows = new Map([['EntNetworkElementView', []], ['V_SITE', []]]);
  const hooks = { explicitComponents: new Map(), devicePorts: new Map(), pinnedStatus: new Set(), addedLinks: [], addedAlarms: [], metricOverrides: [], customMetrics: [], extraTimes: [] };
  const builder = new ScenarioBuilder({ owner: 'C8', schemaCtx, rows, ledger, hooks });
  const owner = { id: 'dev-1' };

  assert.throws(() => builder.addAlarm(owner, { name: 'Route Change', occurOffsetMs: 1000 }), /occurOffsetMs/);
  assert.throws(() => builder.addAlarm(owner, { name: 'Route Change', occurOffsetMs: Date.UTC(2026, 10, 24) }), /occurOffsetMs/);
  assert.throws(() => builder.addAlarm(owner, { name: 'Route Change', occurOffsetMs: -5000, cleared: 1, clearOffsetMs: 100 }), /clearOffsetMs/);
  builder.addAlarm(owner, { name: 'Route Change', occurOffsetMs: -5000, cleared: 1, clearOffsetMs: -1000 });
  assert.equal(hooks.addedAlarms.length, 1);
});

test('registry validates dependencies, cycles, duplicates and topological resolution', () => {
  const baseline = { id: 'shared-baseline' };
  const vA = { id: 'A1', questionCount: 1, dependsOn: ['shared-baseline'] };
  const vB = { id: 'B1', questionCount: 1, dependsOn: ['A1'] };

  assert.equal(validateRegistry([vA, vB], baseline), true);
  assert.throws(() => validateRegistry([vA, vA], baseline), /Duplicate/);
  assert.throws(() => validateRegistry([{ id: 'X', questionCount: 1, dependsOn: ['MISSING'] }], baseline), /unknown module/);
  assert.throws(() => validateRegistry([
    { id: 'X', questionCount: 1, dependsOn: ['Y'] },
    { id: 'Y', questionCount: 1, dependsOn: ['X'] },
  ], baseline), /Cyclic dependency/);

  const resolved = resolveVolumes(['C6']);
  assert.equal(resolved.includeSharedBaseline, true);
  assert.deepEqual(resolved.volumes.map(v => v.id), ['C6']);
  assert.throws(() => resolveVolumes(['NONEXISTENT']), /Unknown exam volume/);
});

test('coverage.mjs enforces three-way inventory guard, prefix isolation and structured errors', () => {
  const tmpDir = mkdtempSync(join(process.env.TMPDIR || join(homedir(), '.cache/tmp'), 'ic-cov-unit-'));
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE items (id TEXT PRIMARY KEY)');
    db.exec("INSERT INTO items VALUES ('a')");

    mkdirSync(join(tmpDir, 'V1'), { recursive: true });
    writeFileSync(join(tmpDir, 'V1', 'V1-001.md'), '## 任务\n检查项 1\n');

    const v1 = {
      id: 'V1',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V1-001', 'SELECT id FROM items');
      },
    };
    const ok = checkExamCoverage(db, tmpDir, { anchor: '2026-11-25T00:00:00Z', registry: [v1] });
    assert.equal(ok.passed, true);
    assert.equal(ok.questions, 1);

    // 1. 新增未登记 .md 文件触发三方题量守卫失败
    writeFileSync(join(tmpDir, 'V1', 'V1-002.md'), '## 任务\n多余题\n');
    assert.throws(
      () => checkExamCoverage(db, tmpDir, { anchor: '2026-11-25T00:00:00Z', registry: [v1] }),
      err => err instanceof ExamCoverageError && /inventory mismatch/i.test(err.message),
    );
    rmSync(join(tmpDir, 'V1', 'V1-002.md'));

    // 2. 题库下存在未登记在 registry 的目录触发失败
    mkdirSync(join(tmpDir, 'V2'), { recursive: true });
    writeFileSync(join(tmpDir, 'V2', 'V2-001.md'), '## 任务\n未登记卷\n');
    assert.throws(
      () => checkExamCoverage(db, tmpDir, { anchor: '2026-11-25T00:00:00Z', registry: [v1] }),
      err => err instanceof ExamCoverageError && /Unregistered/.test(err.message),
    );
    rmSync(join(tmpDir, 'V2'), { recursive: true, force: true });

    // 3. 跨卷前缀注册被拦截
    const badPrefix = {
      id: 'V1',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V2-001', 'SELECT id FROM items');
      },
    };
    assert.throws(
      () => checkExamCoverage(db, tmpDir, { anchor: '2026-11-25T00:00:00Z', registry: [badPrefix] }),
      /cannot register witness V2-001 outside prefix V1-/,
    );

    // 4. 结构化失败数组携带精确 id / checkIndex / rows / minimum
    const failing = {
      id: 'V1',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V1-001', 'SELECT id FROM items', 5);
      },
    };
    assert.throws(
      () => checkExamCoverage(db, tmpDir, { anchor: '2026-11-25T00:00:00Z', registry: [failing] }),
      err => err instanceof ExamCoverageError
        && err.failures.length === 1
        && err.failures[0].id === 'V1-001'
        && err.failures[0].checkIndex === 0
        && err.failures[0].rows === 1
        && err.failures[0].minimum === 5,
    );
  } finally {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
