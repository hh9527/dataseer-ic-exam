import assert from 'node:assert/strict';
import { realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkExamCoverage, createCoverageScope, verifyCoverageScope } from '../../data/ic/coverage.mjs';
import { generate, loadModel, validate } from '../../data/ic/generate.mjs';
import { volumes as registeredVolumes } from '../../data/ic/exams/registry.mjs';
import { hasValidationFailures } from '../../data/ic/validate.mjs';
import {
  assertCounterexamples,
  assertExamReport,
  createWitnessResultCache,
  mutationTargetTables,
} from './exam-checks.mjs';
import { makeTempDir } from './temp-dir.mjs';

export const questionsDir = fileURLToPath(new URL('../../questions/', import.meta.url));
export const model = loadModel();
export const matrixBase = {
  seed: 20260926, resources: 120, tenants: 30, days: 31, intervalMinutes: 60,
  examProfile: true, examQuestions: questionsDir,
  integrity: 'quick',
};
const manifestQuestionsDir = new WeakMap();

// 跨用例复用的夹具按参数只生成一次，测试结束时调用 cleanup 释放。
export function createFixtureStore() {
  const sharedFixtures = new Map();
  const temporary = new Set();
  return {
    fixture(t, name, overrides = {}, { reuse = false } = {}) {
      const key = reuse ? JSON.stringify(overrides) : null;
      const shared = reuse ? sharedFixtures.get(key) : undefined;
      if (shared) return shared.sample;
      const output = makeTempDir('ic-matrix-' + name + '-');
      if (reuse) temporary.add(output);
      else t.after(() => rmSync(output, { recursive: true, force: true }));
      const directory = join(output, 'data');
      const manifest = generate({ ...matrixBase, ...overrides, output: directory }, model);
      assert.equal(hasValidationFailures(manifest.checks), false, name + ': manifest validation');
      const volumes = assertExamReport(manifest.examCoverage, overrides.volumes);
      manifestQuestionsDir.set(manifest, overrides.examQuestions ?? matrixBase.examQuestions);
      const sample = { path: join(directory, manifest.database.file), manifest, volumes };
      if (reuse) sharedFixtures.set(key, { output, sample });
      return sample;
    },
    cleanup() {
      for (const output of temporary) rmSync(output, { recursive: true, force: true });
      temporary.clear();
      sharedFixtures.clear();
    },
  };
}

export function assertConsistencyGuards(db, manifest) {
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

    // 这里只验证本轮注入的五类异常能被对应校验项识别，生成阶段已做过完整校验；
    // 限定检查项和涉及的表，避免对 1GB 库重复跑 quick_check、全表格式和 relations 扫描。
    const checks = validate(db, model, manifest.tables, {
      anchor: manifest.window.endExclusive,
      start: manifest.window.start,
      examProfile: true,
      integrity: 'quick',
      checks: ['invalidLinkRedundancy', 'invalidChildOwnership', 'invalidAlarmClearTimes', 'invalidNonEthernetPorts'],
      tables: ['EnterprisePhysicalLink', 'EnterpriseNetworkLTP', 'EntNetworkElementView', 'T_CURRENT_ALARM'],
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

// 默认 conservative：额外时区仍保留跨卷泄漏面断言，并在 function SQL 无法判定编译差异时
// 保守全纳入（12 条目标级敏感 → 87 条）。设 IC_MATRIX_SENSITIVE_MODE=target 只跑目标级
// 12 条（更快，但非 UTC 时区的跨卷泄漏见证不再逐时区断言；canonical 仍全量 145 条）。
// 默认不启用 target，test:matrix 语义不变。
const SENSITIVE_MODE = process.env.IC_MATRIX_SENSITIVE_MODE === 'target' ? 'target' : 'conservative';

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 与 data/ic/coverage.mjs 的反例裁剪相同的表名引用判定：按单词边界、大小写不敏感，
// 宁可多算。用于判断一个变异可能影响哪些见证。
function referencesTable(sql, table) {
  return new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(table)}([^A-Za-z0-9_]|$)`, 'i').test(sql);
}

/**
 * 推导“在非 canonical 时区仍需执行”的反例集合。
 *
 * 目标级时区敏感（两种模式共同）：
 * 1. 变异 SQL 是 (anchor, timeZone) 的函数时，在各时区实际编译一次；编译后 SQL 文本
 *    不同才纳入（只依赖 anchor 的 function 不改写不同数据，不纳入）；
 * 2. 目标见证的基线检查（SQL、minimum、rows、passed、status 或检查数）在不同时区
 *    报告中不同——包含“静态 SQL 但目标见证 rows 随时区变化”的反例，也包含 SQL 文本
 *    不同而 rows 恰好相同的保守兜底；
 * 3. 任一时区报告缺失目标结果或目标检查时保守纳入。
 *
 * 默认 conservative 模式额外保留（目标级集合只省约 25s/次，但会失去这些断言）：
 * 4. 变异 SQL 为函数即纳入（即使编译结果相同，保守不丢函数类反例）；
 * 5. 非 sharedFixture 反例还断言失败不泄漏到其它卷：若被变异 SQL 写入的表命中其它卷
 *    中随时区变化的见证检查，则纳入；变异 SQL 解析不出写表时，任何其它卷的时区变化
 *    都纳入（裁剪退化为执行全部见证）。
 *
 * 设 IC_MATRIX_SENSITIVE_MODE=target 只跑目标级集合（可选 push/实验模式）；
 * canonical 时区两种模式都执行完整的全部反例。
 */
function timeZoneSensitiveCounterexamples(activeVolumes, reports, anchor) {
  const timeZones = [...reports.keys()];
  const resultsByZone = new Map(timeZones.map(timeZone => [
    timeZone,
    new Map(reports.get(timeZone).results.map(result => [result.id, result])),
  ]));

  const checkSignature = (timeZone, questionId, checkIndex) => {
    const result = resultsByZone.get(timeZone).get(questionId);
    if (!result) return null;
    return JSON.stringify([
      result.status,
      result.boundary ?? null,
      result.checks.length,
      result.checks[checkIndex] ?? null,
    ]);
  };

  const checkVaries = (questionId, checkIndex) => {
    const signatures = timeZones.map(timeZone => checkSignature(timeZone, questionId, checkIndex));
    return signatures.some(signature => signature === null) || new Set(signatures).size > 1;
  };

  const conservative = SENSITIVE_MODE !== 'target';
  // 默认模式下预先列出全部“随时区变化”的见证检查及其所有时区版本的 SQL 文本，
  // 供其它卷泄漏面判定。
  const varyingWitnesses = [];
  if (conservative) {
    for (const result of resultsByZone.get(timeZones[0]).values()) {
      let maxChecks = result.checks.length;
      for (const timeZone of timeZones) {
        maxChecks = Math.max(maxChecks, resultsByZone.get(timeZone).get(result.id)?.checks.length ?? 0);
      }
      for (let checkIndex = 0; checkIndex < maxChecks; checkIndex += 1) {
        if (!checkVaries(result.id, checkIndex)) continue;
        const sqls = new Set();
        for (const timeZone of timeZones) {
          const check = resultsByZone.get(timeZone).get(result.id)?.checks?.[checkIndex];
          if (check?.sql) sqls.add(check.sql);
        }
        varyingWitnesses.push({ volumeId: result.volume, sqls: [...sqls] });
      }
    }
  }

  const sensitive = new Map();
  for (const volume of activeVolumes) {
    for (const [index, counterexample] of (volume.counterexamples ?? []).entries()) {
      const reasons = [];
      const targetRows = timeZones.map(timeZone => {
        const result = resultsByZone.get(timeZone).get(counterexample.questionId);
        return result?.checks?.[counterexample.checkIndex]?.rows;
      });
      if (targetRows.some(rows => rows === undefined) || new Set(targetRows).size > 1) {
        reasons.push('target-rows-differ');
      }
      if (typeof counterexample.sql === 'function') {
        if (conservative) {
          reasons.push('function-sql');
        } else {
          if (checkVaries(counterexample.questionId, counterexample.checkIndex)) {
            reasons.push('target-check-varies');
          }
          const compiledSql = timeZones.map(timeZone => counterexample.sql(anchor, timeZone));
          if (new Set(compiledSql).size > 1) reasons.push('compiled-sql-varies');
        }
      } else {
        if (checkVaries(counterexample.questionId, counterexample.checkIndex)) {
          // 包含目标见证 SQL 不同但 rows 恰好相同的保守兜底。
          reasons.push('target-check-varies');
        }
        if (conservative && !counterexample.sharedFixture) {
          const tables = [...mutationTargetTables(counterexample.sql)];
          const leakSurfaceVaries = varyingWitnesses.some(witness => {
            if (witness.volumeId === volume.id) return false;
            // 解析不出写入表时无法裁剪，见证检查全部会执行，因此任何其它卷的时区变化都相关。
            if (tables.length === 0 || witness.sqls.length === 0) return true;
            return witness.sqls.some(sql => tables.some(table => referencesTable(sql, table)));
          });
          if (leakSurfaceVaries) reasons.push('other-volume-witness-varies');
        }
      }
      if (reasons.length) {
        sensitive.set(`${volume.id}:${index}`, {
          volumeId: volume.id,
          questionId: counterexample.questionId,
          checkIndex: counterexample.checkIndex,
          reasons,
        });
      }
    }
  }
  return sensitive;
}

// 与 assertCounterexamples 的跳过规则一一对应：返回该报告下实际会执行的反例条数。
function evaluableCounterexamples(volumes, report) {
  const results = new Map(report.results.map(result => [result.id, result]));
  let count = 0;
  for (const volume of volumes) {
    for (const counterexample of volume.counterexamples ?? []) {
      const result = results.get(counterexample.questionId);
      if (!result) continue;
      if (result.status === 'capability-boundary' && result.checks.length === 0) continue;
      const check = result.checks[counterexample.checkIndex];
      if (!check || check.minimum === 0) continue;
      count += 1;
    }
  }
  return count;
}

// generate() 已在同一个数据库、同一 anchor / timeZone 且无卷子集过滤时算过
// manifest.examCoverage；只有这些条件全部严格一致才复用，否则回退为重新检查。
function canReuseManifestReport(db, manifest, anchor, timeZone, databasePath) {
  if (!manifest?.examCoverage || manifest.examCoverage.format !== 'ic-exam-coverage/v1') return false;
  if (manifest.options?.anchor !== anchor) return false;
  if (manifest.options?.timeZone !== timeZone) return false;
  if (manifest.options?.volumes?.length) return false;
  if (manifestQuestionsDir.get(manifest) !== questionsDir) return false;
  const report = manifest.examCoverage;
  const end = Date.parse(anchor);
  if (!Number.isFinite(end) || report.anchor !== new Date(end).toISOString()) return false;
  if (report.timeZone !== timeZone) return false;
  const volumeIds = registeredVolumes.map(volume => volume.id);
  if (!Array.isArray(report.volumes) || report.volumes.length !== volumeIds.length) return false;
  if (report.volumes.some((id, index) => id !== volumeIds[index])) return false;
  if (!databasePath || typeof db.location !== 'function') return false;
  try {
    const actual = db.location();
    if (!actual || realpathSync(actual) !== realpathSync(databasePath)) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * 每个时区都跑完整 checkExamCoverage；只有 canonical 时区执行全部反例，其他时区
 * 只执行按上面规则推导出的时区敏感反例。返回的 summary 用于测试诊断与人工核对：
 * questions / 反例总数 / canonical 执行数 / 敏感清单 / 各额外时区执行数。
 */
export function assertCoverageAndCounterexamples(db, anchor, timeZones, { manifest = null, databasePath = null } = {}) {
  const canonicalTimeZone = timeZones[0];
  assert.ok(canonicalTimeZone, 'assertCoverageAndCounterexamples requires at least one timezone');
  const scope = createCoverageScope();
  const witnessCache = createWitnessResultCache(db);
  const reports = new Map();
  let activeVolumes;
  for (const timeZone of timeZones) {
    const report = timeZone === canonicalTimeZone
      && canReuseManifestReport(db, manifest, anchor, timeZone, databasePath)
      ? manifest.examCoverage
      : checkExamCoverage(db, questionsDir, { anchor, timeZone, scope });
    activeVolumes = assertExamReport(report);
    reports.set(timeZone, report);
  }

  const declaredCounterexamples = activeVolumes.reduce(
    (total, volume) => total + (volume.counterexamples?.length ?? 0), 0);
  const sensitive = timeZoneSensitiveCounterexamples(activeVolumes, reports, anchor);

  const canonicalEvaluated = assertCounterexamples(
    db, questionsDir, anchor, activeVolumes, undefined, canonicalTimeZone, {
      baselineReport: reports.get(canonicalTimeZone),
      scope,
      witnessCache,
    });
  const canonicalExpected = evaluableCounterexamples(activeVolumes, reports.get(canonicalTimeZone));
  assert.equal(canonicalEvaluated, canonicalExpected,
    `${canonicalTimeZone}: canonical counterexample count must match evaluable counterexamples`);

  const extra = [];
  for (const timeZone of timeZones.slice(1)) {
    const filteredVolumes = activeVolumes.map(volume => ({
      ...volume,
      counterexamples: (volume.counterexamples ?? []).filter(
        (counterexample, index) => sensitive.has(`${volume.id}:${index}`)),
    }));
    const evaluated = assertCounterexamples(
      db, questionsDir, anchor, filteredVolumes, undefined, timeZone, {
        baselineReport: reports.get(timeZone),
        scope,
        witnessCache,
      });
    const expected = evaluableCounterexamples(filteredVolumes, reports.get(timeZone));
    assert.equal(evaluated, expected,
      `${timeZone}: timezone-sensitive counterexample count must match evaluable counterexamples`);
    extra.push({ timeZone, evaluated, expected });
  }

  // 多时区用例是“全量反例 + 时区拆分”的入口：完整 145 反例必须在 canonical 时区全部执行一次。
  // 单时区用例（如零点/scenario 库）本来就会按既有规则跳过空窗题，不作这项全量断言。
  if (timeZones.length > 1) {
    assert.equal(canonicalEvaluated, declaredCounterexamples,
      `${canonicalTimeZone}: canonical timezone must run every declared counterexample (${declaredCounterexamples})`);
  }
  verifyCoverageScope(scope);

  return {
    questions: reports.get(canonicalTimeZone).questions,
    declaredCounterexamples,
    sensitiveMode: SENSITIVE_MODE,
    canonical: { timeZone: canonicalTimeZone, evaluated: canonicalEvaluated, expected: canonicalExpected },
    sensitive: [...sensitive.values()],
    extra,
  };
}

export function describeCoverageSummary(summary) {
  const parts = [
    `questions=${summary.questions}`,
    `counterexamples=${summary.canonical.evaluated}/${summary.declaredCounterexamples}@${summary.canonical.timeZone}`,
  ];
  if (summary.extra.length) {
    parts.push(`timezone-sensitive=${summary.sensitive.length}(${summary.sensitiveMode})`);
    for (const entry of summary.extra) parts.push(`${entry.timeZone}=${entry.evaluated}`);
  }
  return parts.join(' ');
}

// 详细列出时区敏感反例与推导原因，供多时区用例的诊断输出留痕。
export function describeSensitiveCounterexamples(summary) {
  return summary.sensitive
    .map(entry => `${entry.questionId}[${entry.checkIndex}]:${entry.reasons.join('+')}`)
    .join(', ');
}
