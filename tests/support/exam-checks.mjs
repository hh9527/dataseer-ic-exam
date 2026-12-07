import assert from 'node:assert/strict';
import { checkExamCoverage, ExamCoverageError } from '../../data/ic/coverage.mjs';
import { volumes as registeredVolumes } from '../../data/ic/exams/registry.mjs';

const CONFLICT_RESOLUTION = '(?:ROLLBACK|ABORT|REPLACE|FAIL|IGNORE)';
const SQL_NAME = '(?:"(?:[^"]|"")*"|\\[[^\\]]*\\]|`(?:[^`]|``)*`|[A-Za-z_][A-Za-z0-9_$]*)';
// 写入目标：UPDATE [OR …] / DELETE FROM / INSERT [OR …] INTO / REPLACE INTO，后接可选
// schema 限定名；捕获组 1 为写操作关键字，捕获组 2 恒为被写入的表名。
const WRITE_TARGET_RE = new RegExp(
  `^(UPDATE(?:\\s+OR\\s+${CONFLICT_RESOLUTION})?|DELETE\\s+FROM|INSERT(?:\\s+OR\\s+${CONFLICT_RESOLUTION})?\\s+INTO|REPLACE\\s+INTO)`
  + `\\s+(?:(?:${SQL_NAME})\\s*\\.\\s*)?(${SQL_NAME})`,
  'i',
);

function unquoteSqlName(name) {
  if (name.startsWith('"')) return name.slice(1, -1).replaceAll('""', '"');
  if (name.startsWith('`')) return name.slice(1, -1).replaceAll('``', '`');
  if (name.startsWith('[')) return name.slice(1, -1);
  return name;
}

// 按字符扫描切分语句：字符串字面量、引号标识符与注释内部的 ';' 不参与切分；
// 未闭合的字面量或注释返回 null，表示形态没有把握。
function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      let closed = false;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) { j += 2; continue; }
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) return null;
      i = j + 1;
    } else if (ch === '[') {
      const j = sql.indexOf(']', i + 1);
      if (j < 0) return null;
      i = j + 1;
    } else if (ch === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i + 2);
      i = j < 0 ? sql.length : j + 1;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2);
      if (j < 0) return null;
      i = j + 2;
    } else if (ch === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements;
}

/**
 * 从反例的变异 SQL 中解析被写入的表名集合（纯函数，供反例裁剪使用）。
 * 支持 UPDATE [OR …]、DELETE FROM、INSERT [OR …] INTO、REPLACE INTO，一条 SQL 可含
 * 多条语句，支持 "…"/`…`/[…] 引号表名、引号转义与 schema 限定名；字符串字面量与
 * 注释中的内容不参与解析。只要出现 ALTER、CREATE、DROP、PRAGMA、ATTACH、SELECT、
 * BEGIN 等未识别语句导致任何一条语句解析不出写入目标，就返回空集合，表示放弃
 * 裁剪、退回全量检查。
 */
export function mutationTargetTables(mutationSql) {
  const statements = splitSqlStatements(mutationSql);
  if (!statements) return new Set();
  const targets = new Set();
  for (const statement of statements) {
    const trimmed = statement.trim();
    if (!trimmed) continue;
    const match = WRITE_TARGET_RE.exec(trimmed);
    if (!match) return new Set();
    targets.add(unquoteSqlName(match[2]));
  }
  return targets;
}

export function assertExamReport(report, requestedVolumes) {
  const activeVolumes = requestedVolumes?.length
    ? requestedVolumes.map(id => {
      const vol = registeredVolumes.find(v => v.id === id);
      assert(vol, `Unknown exam volume: ${id}`);
      return vol;
    })
    : [...registeredVolumes];

  const expected = activeVolumes.reduce((sum, v) => sum + v.questionCount, 0);
  assert.equal(report.questions, expected);
  assert.deepEqual(report.volumes, activeVolumes.map(volume => volume.id));
  assert.equal(report.passed, true);

  if (activeVolumes.some(v => v.id === 'A2')) {
    const a2004 = report.results.find(q => q.id === 'A2-004');
    assert.equal(a2004.status, 'requires-interpretation');
    assert.match(a2004.task, /30MB/);
  }
  if (activeVolumes.some(v => v.id === 'C4')) {
    assert.equal(report.results.find(q => q.id === 'C4-028').status, 'requires-interpretation');
  }

  return activeVolumes;
}

export function assertCounterexamples(db, questions, anchor, activeVolumes, requestedVolumes, timeZone = 'UTC') {
  // 只登记覆盖关系、不执行见证查询，用于识别空窗和允许零命中的题目；这些题没有可被反例打破的正向下限。
  const baseline = checkExamCoverage(db, questions, {
    anchor,
    timeZone,
    volumes: activeVolumes.map(volume => volume.id),
    tables: ['__counterexample_pruning_noop__'],
  });
  const targets = new Map(baseline.results.map(result => [result.id, result]));
  let totalCounterexamples = 0;
  for (const volume of activeVolumes) {
    for (const ce of volume.counterexamples ?? []) {
      const target = targets.get(ce.questionId);
      assert(target, `${ce.questionId}: missing coverage result for counterexample`);
      if (target.status === 'capability-boundary' && target.checks.length === 0) continue;
      const targetCheck = target.checks[ce.checkIndex];
      assert(targetCheck, `${ce.questionId}[#${ce.checkIndex}]: missing witness check for counterexample`);
      if (targetCheck.minimum === 0) continue;
      totalCounterexamples++;
      // 共享反例只约定目标题失效，专属反例还须验证其他启用卷未受影响。
      const volumesToCheck = ce.sharedFixture ? [volume.id] : requestedVolumes;
      const sql = typeof ce.sql === 'function' ? ce.sql(anchor, timeZone) : ce.sql;
      // 反例裁剪的前提：调用方此前已在同一个库上跑过一轮全量检查并通过（generate()
      // 内部那次，或 tests/icloud-exam.test.mjs 开头那次），且数据库无视图、触发器、
      // 自定义函数，见证结果只取决于其 SQL 文本引用到的表。因此变异只改显式解析出的
      // 表时，未引用这些表的见证可沿用基线结论，无需重跑；解析不出写入表就放弃裁剪、
      // 退回全量检查。引用被改表的其他卷见证仍会执行，跨卷泄漏断言强度不变。
      const tables = [...mutationTargetTables(sql)];
      db.exec('SAVEPOINT coverage_counterexample');
      try {
        db.exec(sql);
        assert.throws(
          () => checkExamCoverage(db, questions, { anchor, timeZone, volumes: volumesToCheck, ...(tables.length ? { tables } : {}) }),
          err => {
            assert(err instanceof ExamCoverageError, `${ce.questionId}: expected ExamCoverageError`);
            assert(
              err.failures.some(f => f.id === ce.questionId && f.checkIndex === ce.checkIndex),
              `${ce.questionId}: expected failure at checkIndex=${ce.checkIndex}, got ${JSON.stringify(err.failures)}`,
            );
            if (!ce.sharedFixture) {
              assert(
                err.failures.every(f => f.volume === volume.id),
                `${ce.questionId}: volume-exclusive counterexample leaked into other volumes: ${JSON.stringify(err.failures)}`,
              );
            }
            return true;
          },
          ce.questionId,
        );
      } finally {
        db.exec('ROLLBACK TO coverage_counterexample; RELEASE coverage_counterexample');
      }
    }
  }

  return totalCounterexamples;
}
