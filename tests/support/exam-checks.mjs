import assert from 'node:assert/strict';
import { checkExamCoverage, createCoverageScope, ExamCoverageError, verifyCoverageScope } from '../../data/ic/coverage.mjs';
import { volumes as registeredVolumes } from '../../data/ic/exams/registry.mjs';
import { tuneSqlite } from './sqlite-tuning.mjs';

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

const SQL_NAME_RE = new RegExp(SQL_NAME, 'iy');
const SQL_WORD_RE = /[A-Za-z_][A-Za-z0-9_$]*/y;

function skipSqlSpaceAndComments(sql, index) {
  let i = index;
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i + 2);
      i = j < 0 ? sql.length : j + 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2);
      if (j < 0) return -1;
      i = j + 2;
      continue;
    }
    break;
  }
  return i;
}

function readSqlNameAt(sql, index) {
  SQL_NAME_RE.lastIndex = index;
  const match = SQL_NAME_RE.exec(sql);
  if (!match || match.index !== index) return null;
  return { raw: match[0], value: unquoteSqlName(match[0]), end: index + match[0].length };
}

function readSqlWordAt(sql, index) {
  SQL_WORD_RE.lastIndex = index;
  const match = SQL_WORD_RE.exec(sql);
  if (!match || match.index !== index) return null;
  return { value: match[0], end: index + match[0].length };
}

// 解析纯单语句 UPDATE 的 SET 列名；遇到保留字、引号、括号或任何形态不确定处返回
// null，由调用方退回表级裁剪。注释与字符串字面量内部内容不参与判定。
function parseUpdateSetColumns(statement, targetMatch) {
  if (!/^UPDATE\b/i.test(targetMatch[1])) return null;
  let i = skipSqlSpaceAndComments(statement, targetMatch[0].length);
  if (i < 0) return null;
  let word = readSqlWordAt(statement, i);
  if (word && word.value.toUpperCase() === 'AS') {
    i = skipSqlSpaceAndComments(statement, word.end);
    if (i < 0) return null;
    const alias = readSqlNameAt(statement, i);
    if (!alias) return null;
    i = skipSqlSpaceAndComments(statement, alias.end);
    if (i < 0) return null;
    word = readSqlWordAt(statement, i);
  } else if (word && word.value.toUpperCase() !== 'SET') {
    // 兼容无 AS 的表别名
    const alias = readSqlNameAt(statement, i);
    if (!alias) return null;
    i = skipSqlSpaceAndComments(statement, alias.end);
    if (i < 0) return null;
    word = readSqlWordAt(statement, i);
  }
  if (!word || word.value.toUpperCase() !== 'SET') return null;
  i = skipSqlSpaceAndComments(statement, word.end);
  if (i < 0) return null;
  const columns = [];
  while (true) {
    if (i >= statement.length) return null;
    const lhs = readSqlNameAt(statement, i);
    if (!lhs) return null;
    i = skipSqlSpaceAndComments(statement, lhs.end);
    if (i < 0 || statement[i] !== '=' || statement[i + 1] === '=') return null;
    i = skipSqlSpaceAndComments(statement, i + 1);
    if (i < 0 || i >= statement.length || statement[i] === ',') return null;
    let depth = 0;
    let sawValue = false;
    while (i < statement.length) {
      const ch = statement[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        let j = i + 1;
        let closed = false;
        while (j < statement.length) {
          if (statement[j] === ch) {
            if (statement[j + 1] === ch) { j += 2; continue; }
            closed = true;
            break;
          }
          j += 1;
        }
        if (!closed) return null;
        i = j + 1;
        sawValue = true;
        continue;
      }
      if (ch === '[') {
        const j = statement.indexOf(']', i + 1);
        if (j < 0) return null;
        i = j + 1;
        sawValue = true;
        continue;
      }
      if (ch === '-' && statement[i + 1] === '-') {
        const j = statement.indexOf('\n', i + 2);
        i = j < 0 ? statement.length : j + 1;
        continue;
      }
      if (ch === '/' && statement[i + 1] === '*') {
        const j = statement.indexOf('*/', i + 2);
        if (j < 0) return null;
        i = j + 2;
        continue;
      }
      if (ch === '(') { depth += 1; i += 1; sawValue = true; continue; }
      if (ch === ')') {
        if (depth === 0) return null;
        depth -= 1;
        i += 1;
        continue;
      }
      if (ch === ',' && depth === 0) break;
      if (!/\s/.test(ch)) sawValue = true;
      i += 1;
    }
    if (depth !== 0 || !sawValue) return null;
    columns.push(lhs.value);
    if (i >= statement.length) break;
    i = skipSqlSpaceAndComments(statement, i + 1);
    if (i < 0 || i >= statement.length) return null;
  }
  return columns.length ? columns : null;
}

/**
 * 解析反例变异 SQL 的写入目标（纯函数，供反例裁剪使用）。
 * tables 为被写入的表名集合，支持 UPDATE [OR …]、DELETE FROM、INSERT [OR …] INTO、
 * REPLACE INTO，一条 SQL 可含多条语句，支持引号表名、转义与 schema 限定名；
 * 字符串字面量与注释中的内容不参与解析。出现 ALTER、CREATE、DROP、PRAGMA、ATTACH、
 * SELECT、BEGIN 等未识别语句或任何一条语句解析不出写入目标时 tables 为空集合，
 * 表示放弃裁剪、退回全量检查。
 * columns 仅在整段 SQL 恰好是一条可解析 SET 列名的 UPDATE 时为 Map<table, Set<column>>。
 * UPDATE OR REPLACE 可能删除冲突行，和 DELETE、INSERT、多语句一样走表级裁剪。
 */
export function mutationTargetDetails(mutationSql) {
  const statements = splitSqlStatements(mutationSql);
  if (!statements) return { tables: new Set(), columns: null };
  const nonEmpty = [];
  for (const statement of statements) {
    const trimmed = statement.trim();
    if (trimmed) nonEmpty.push(trimmed);
  }
  if (!nonEmpty.length) return { tables: new Set(), columns: null };
  const targets = new Set();
  let onlyMatch = null;
  for (const trimmed of nonEmpty) {
    const match = WRITE_TARGET_RE.exec(trimmed);
    if (!match) return { tables: new Set(), columns: null };
    // A comment in UPDATE OR /* ... */ REPLACE can prevent the regex from
    // recognizing the conflict clause. The unquoted OR is a keyword, not a table.
    if (/^UPDATE$/i.test(match[1]) && /^OR$/i.test(match[2])) return { tables: new Set(), columns: null };
    targets.add(unquoteSqlName(match[2]));
    if (nonEmpty.length === 1) onlyMatch = match;
  }
  let columns = null;
  if (nonEmpty.length === 1 && onlyMatch && /^UPDATE\b/i.test(onlyMatch[1])
    && !/^UPDATE\s+OR\s+REPLACE$/i.test(onlyMatch[1])) {
    const parsed = parseUpdateSetColumns(nonEmpty[0], onlyMatch);
    if (parsed?.length) {
      columns = new Map([[unquoteSqlName(onlyMatch[2]), new Set(parsed)]]);
    }
  }
  return { tables: targets, columns };
}

export function mutationTargetTables(mutationSql) {
  return mutationTargetDetails(mutationSql).tables;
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

export function createWitnessResultCache(db) {
  return { db, entries: new Map(), stateToken: null };
}

// 轻量数据库基态令牌：同连接自己的回滚写入也会增加 total_changes，因此跨调用共享
// 见证缓存时据此判断两次调用之间是否有外部写入、DDL 或其他连接提交并清空缓存。
function databaseStateToken(db) {
  try {
    const dataVersion = db.prepare('PRAGMA data_version').get()?.data_version;
    const schemaVersion = db.prepare('PRAGMA schema_version').get()?.schema_version;
    const totalChanges = db.prepare('SELECT total_changes() AS n').get()?.n;
    return `${dataVersion}:${schemaVersion}:${totalChanges}`;
  } catch {
    return null;
  }
}

function reusableBaselineReport(report, activeVolumes, anchor, timeZone) {
  if (!report || report.format !== 'ic-exam-coverage/v1') return false;
  if (report.timeZone !== timeZone) return false;
  const end = Date.parse(anchor);
  if (!Number.isFinite(end) || report.anchor !== new Date(end).toISOString()) return false;
  const volumeIds = activeVolumes.map(volume => volume.id);
  if (!Array.isArray(report.volumes) || report.volumes.length !== volumeIds.length) return false;
  if (report.volumes.some((id, index) => id !== volumeIds[index])) return false;
  return true;
}

export function assertCounterexamples(db, questions, anchor, activeVolumes, requestedVolumes, timeZone = 'UTC', {
  baselineReport = null,
  scope = null,
  witnessCache = null,
  registry = null,
} = {}) {
  // 反例阶段会对同一数据库反复执行上百条见证查询；入口先放大页缓存并启用 mmap。
  tuneSqlite(db);
  const activeScope = scope ?? createCoverageScope();
  const ownsScope = !scope;
  const stateAtStart = databaseStateToken(db);
  const sharedWitnessCache = witnessCache?.db === db && witnessCache.entries instanceof Map
    ? witnessCache
    : null;
  if (sharedWitnessCache?.stateToken && sharedWitnessCache.stateToken !== stateAtStart) {
    sharedWitnessCache.entries.clear();
  }
  // 只登记覆盖关系、不执行见证查询，用于识别空窗和允许零命中的题目；这些题没有可被反例打破的正向下限。
  // 调用方已给出同一 anchor / timeZone / 卷集合的完整报告时直接复用，口径不一致则回退重算。
  const baseline = reusableBaselineReport(baselineReport, activeVolumes, anchor, timeZone)
    ? baselineReport
    : checkExamCoverage(db, questions, {
      anchor,
      timeZone,
      volumes: activeVolumes.map(volume => volume.id),
      tables: ['__counterexample_pruning_noop__'],
      scope: activeScope,
      ...(registry ? { registry } : {}),
    });
  const targets = new Map(baseline.results.map(result => [result.id, result]));
  // 见证结果缓存只在本次调用（或调用方显式共享的同一数据库基态作用域）内有效：
  // 键包含编译后 mutation SQL、编译后 witness SQL 与 minimum；作用域不跨连接，且
  // 每条反例的数据库变更都包在 SAVEPOINT / ROLLBACK 中，基态保持不变。
  const cacheEntries = sharedWitnessCache ? sharedWitnessCache.entries : new Map();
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
      // 自定义函数，见证结果只取决于其 SQL 文本引用到的表与列。因此变异只改显式解析出
      // 的表/列时，未引用这些表/列的见证可沿用基线结论，无需重跑；解析不出写入表就
      // 放弃裁剪、退回全量检查。目标检查通过 keepChecks 强制保留，引用被改表或列的其他
      // 卷见证仍会执行，跨卷泄漏断言强度不变。
      const { tables, columns } = mutationTargetDetails(sql);
      const tableList = [...tables];
      db.exec('SAVEPOINT coverage_counterexample');
      try {
        db.exec(sql);
        assert.throws(
          () => checkExamCoverage(db, questions, {
            anchor,
            timeZone,
            volumes: volumesToCheck,
            ...(tableList.length ? { tables: tableList } : {}),
            ...(columns ? { columns } : {}),
            keepChecks: [{ id: ce.questionId, checkIndex: ce.checkIndex }],
            scope: activeScope,
            witnessCache: { db, mutationKey: sql, entries: cacheEntries },
            ...(registry ? { registry } : {}),
          }),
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
  if (sharedWitnessCache) sharedWitnessCache.stateToken = databaseStateToken(db);
  if (ownsScope) verifyCoverageScope(activeScope);

  return totalCounterexamples;
}
