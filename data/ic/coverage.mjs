import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSqlHelpers } from './engine/sql-helpers.mjs';
import { volumes as defaultVolumes } from './exams/registry.mjs';

/** 结构化覆盖检查失败错误，携带失败项明细数组与完整报告。 */
export class ExamCoverageError extends Error {
  constructor(message, { failures = [], report = null } = {}) {
    super(message);
    this.name = 'ExamCoverageError';
    this.failures = failures;
    this.report = report;
  }
}

function listQuestionFiles(dir) {
  return readdirSync(dir)
    .filter(f => /\.md$/i.test(f) && f.toUpperCase() !== 'README.MD')
    .sort()
    .map(f => join(dir, f));
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function identifierPattern(name) {
  return new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(name)}([^A-Za-z0-9_]|$)`, 'i');
}

// 每个数据库连接按 SQL 文本缓存已编译的 count 见证语句。SQLite 的 prepared
// statement 不携带绑定参数，可跨 SAVEPOINT / ROLLBACK 复用；缓存挂在 db 对象上，
// 连接关闭或不可达后随 WeakMap 释放，最多保留固定条数并按最近使用淘汰。
const PREPARED_STATEMENT_CACHE_LIMIT = 4096;
const preparedStatementCaches = new WeakMap();

function preparedStatement(db, sqlText) {
  let cache = preparedStatementCaches.get(db);
  if (!cache) {
    cache = new Map();
    preparedStatementCaches.set(db, cache);
  }
  const cached = cache.get(sqlText);
  if (cached) {
    cache.delete(sqlText);
    cache.set(sqlText, cached);
    return cached;
  }
  const statement = db.prepare(sqlText);
  cache.set(sqlText, statement);
  if (cache.size > PREPARED_STATEMENT_CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
  return statement;
}

// 显式覆盖作用域：同一同步调用内批量执行 checkExamCoverage 时，复用题面目录快照、
// 未登记目录扫描结果和按 (anchor, timeZone, 卷集合, registry) 的见证注册结果。
// 作用域不跨调用共享；结束前必须调用 verifyCoverageScope 重新校验题面文件签名，
// 期间只要文件增删改或改名就会报错，保留题面变化检测的 TOCTOU 语义。
export function createCoverageScope() {
  return {
    questionSnapshots: new Map(),
    extraDirectories: new Map(),
    registrations: new Map(),
    closed: false,
  };
}

function assertScopeOpen(scope) {
  if (scope?.closed) throw new Error('Coverage scope is already closed');
}

function computeUnregisteredDirs(directory, registeredIds) {
  const registered = new Set(registeredIds);
  const dirEntries = readdirSync(directory, { withFileTypes: true }).filter(x => x.isDirectory());
  return dirEntries
    // R/ 为周回归清单，不是考题卷
    .filter(x => x.name !== 'R' && !registered.has(x.name) && listQuestionFiles(join(directory, x.name)).length > 0)
    .map(x => x.name);
}

export function verifyCoverageScope(scope) {
  if (!scope) return;
  if (scope.closed) throw new Error('Coverage scope is already closed');
  scope.closed = true;
  for (const [dir, snapshot] of scope.questionSnapshots) {
    let files;
    try {
      files = listQuestionFiles(dir);
    } catch (err) {
      throw new Error(`Exam question directory changed during coverage scope: ${dir} (${err.message})`);
    }
    if (snapshotSignature(files) !== snapshot.signature) {
      throw new Error(`Exam question files changed during coverage scope: ${dir}`);
    }
  }
  for (const record of scope.extraDirectories.values()) {
    let current;
    try {
      current = computeUnregisteredDirs(record.directory, record.registeredIds);
    } catch (err) {
      throw new Error(`Exam question directory changed during coverage scope: ${record.directory} (${err.message})`);
    }
    const before = [...record.extraDirs].sort().join('\0');
    const after = [...current].sort().join('\0');
    if (before !== after) {
      throw new Error(`Unregistered exam question directories changed during coverage scope: ${record.directory}`);
    }
  }
}

const registryTokens = new WeakMap();
let nextRegistryToken = 1;
function registryToken(registry) {
  if (!registry || (typeof registry !== 'object' && typeof registry !== 'function')) return 0;
  let token = registryTokens.get(registry);
  if (token === undefined) {
    token = nextRegistryToken++;
    registryTokens.set(registry, token);
  }
  return token;
}

function normalizePruningMatchers(mutatedTables, mutatedColumns) {
  const entries = new Map();
  const addTable = raw => {
    if (raw === undefined || raw === null) return;
    const name = String(raw);
    const key = name.toLowerCase();
    if (!entries.has(key)) entries.set(key, { name, columns: null });
  };
  if (mutatedTables) for (const table of mutatedTables) addTable(table);
  if (mutatedColumns) {
    const pairs = mutatedColumns instanceof Map
      ? mutatedColumns.entries()
      : (typeof mutatedColumns === 'object' ? Object.entries(mutatedColumns) : []);
    for (const [rawTable, rawColumns] of pairs) {
      if (rawTable === undefined || rawTable === null) continue;
      const table = String(rawTable);
      const key = table.toLowerCase();
      let names = [];
      if (typeof rawColumns === 'string') names = [rawColumns];
      else if (rawColumns != null) names = [...rawColumns].filter(c => c !== undefined && c !== null).map(String);
      const existing = entries.get(key);
      if (existing) {
        if (names.length) {
          if (!existing.columns) existing.columns = new Set(names);
          else for (const name of names) existing.columns.add(name);
        }
      } else {
        entries.set(key, { name: table, columns: names.length ? new Set(names) : null });
      }
    }
  }
  const matchers = [];
  for (const entry of entries.values()) {
    const columnPatterns = [];
    if (entry.columns) {
      for (const column of entry.columns) {
        columnPatterns.push(identifierPattern(column));
        // 见证 SQL 可能用引号与转义形式引用含引号的列名；补上带引号形态以保守命中
        if (column.includes('"')) columnPatterns.push(identifierPattern(`"${column.replaceAll('"', '""')}"`));
        if (column.includes('`')) columnPatterns.push(identifierPattern('`' + column.replaceAll('`', '``') + '`'));
        if (column.includes(']')) columnPatterns.push(identifierPattern(`[${column.replaceAll(']', ']]')}]`));
      }
    }
    matchers.push({
      tablePattern: identifierPattern(entry.name),
      columnPatterns: entry.columns ? columnPatterns : null,
    });
  }
  return matchers;
}

function shouldPruneCheck(sqlText, matchers) {
  if (!matchers.length) return false;
  const referenced = [];
  for (const matcher of matchers) {
    if (matcher.tablePattern.test(sqlText)) referenced.push(matcher);
  }
  // 只改动了未被引用的表：沿用表级裁剪
  if (!referenced.length) return true;
  // 任一命中的被改表只有表级信息（DELETE/INSERT/多语句/解析失败）时回退表级
  if (referenced.some(matcher => !matcher.columnPatterns)) return false;
  // 通配符或 NATURAL JOIN 会隐式读取所有列，保守回退表级
  if (sqlText.includes('*') || /\bNATURAL\b/i.test(sqlText)) return false;
  for (const matcher of referenced) {
    if (matcher.columnPatterns.some(pattern => pattern.test(sqlText))) return false;
  }
  return true;
}

// 题目文件读取 / SHA-256 / 任务段解析缓存。反例矩阵会在同一进程内反复调用
// checkExamCoverage（一次全量 + 每条反例一次），每次都读同一批题面。缓存按卷目录保存
// 题目文件快照，并以目录内文件清单与每个文件的 (mtimeNs, ctimeNs, size, ino) 签名判定
// 命中：题面内容变化、文件新增/删除/改名都会改变签名并触发重新读取；读取前后签名不一致
// 时不写入缓存，避免旧签名配上读取期间的新内容。缓存只保存题面原文、SHA-256 与任务文本，
// 不保存见证登记或检查结果，因此 registry 与见证变化会在每次调用时重新登记，不受影响。
// 默认启用，可用 fileCache: false 关闭；缓存最多保留 64 个目录（大于全部考卷的 21 个
// 卷目录，避免逐卷轮转时 LRU 容量不足导致整轮 miss），按最近使用淘汰。
const QUESTION_CACHE_LIMIT = 64;
const questionFileCache = new Map();

function fileSignature(file) {
  const st = statSync(file, { bigint: true });
  return `${st.mtimeNs}:${st.ctimeNs}:${st.size}:${st.ino}`;
}

function snapshotSignature(files) {
  return files.map(file => `${file}\0${fileSignature(file)}`).join('\n');
}

function readQuestionEntries(files) {
  return files.map(file => {
    const source = readFileSync(file, 'utf8');
    return {
      id: file.split('/').at(-1).replace(/\.md$/i, ''),
      source,
      sha256: createHash('sha256').update(source).digest('hex'),
      task: source.split('## 任务')[1]?.split('## ')[0]?.trim(),
    };
  });
}

function loadQuestionEntries(volDir, fileCache, scope) {
  const dir = resolve(volDir);
  if (scope && fileCache) {
    assertScopeOpen(scope);
    const snapshot = scope.questionSnapshots.get(dir);
    if (snapshot) return snapshot;
    const files = listQuestionFiles(dir);
    const signature = snapshotSignature(files);
    const entries = readQuestionEntries(files);
    if (snapshotSignature(files) !== signature) {
      throw new Error(`Exam question files changed while reading during coverage scope: ${dir}`);
    }
    const created = { files, entries, signature };
    scope.questionSnapshots.set(dir, created);
    return created;
  }
  const files = listQuestionFiles(dir);
  if (!fileCache) return { files, entries: readQuestionEntries(files) };
  const signature = snapshotSignature(files);
  const cached = questionFileCache.get(dir);
  if (cached?.signature === signature) {
    // 命中时刷新 LRU 次序
    questionFileCache.delete(dir);
    questionFileCache.set(dir, cached);
    return { files, entries: cached.entries };
  }
  const entries = readQuestionEntries(files);
  if (snapshotSignature(files) === signature) {
    questionFileCache.set(dir, { signature, entries });
    if (questionFileCache.size > QUESTION_CACHE_LIMIT) {
      questionFileCache.delete(questionFileCache.keys().next().value);
    }
  } else {
    questionFileCache.delete(dir);
  }
  return { files, entries };
}

// Witnesses check the conditions in each task, not an expected answer. Counts
// are minimum scenario coverage; ranking and presentation remain exam work.
export function checkExamCoverage(db, directory, {
  anchor,
  timeZone = 'UTC',
  volumes: requestedVolumes,
  registry = defaultVolumes,
  throwOnFailure = true,
  tables: mutatedTables,
  columns: mutatedColumns,
  keepChecks = null,
  scope = null,
  witnessCache = null,
  fileCache = true,
} = {}) {
  if (scope) assertScopeOpen(scope);
  const sql = createSqlHelpers(anchor, timeZone);

  const activeVolumes = requestedVolumes?.length
    ? requestedVolumes.map(id => {
      const vol = registry.find(v => v.id === id);
      if (!vol) throw new ExamCoverageError(`Unknown exam volume: ${id}`, { failures: [] });
      return vol;
    })
    : [...registry];

  // 全量检查时核对题库目录下不存在未登记在 registry 的考卷目录
  if (!requestedVolumes?.length) {
    let extraDirs;
    if (scope) {
      const dir = resolve(directory);
      const key = `${dir}\0${registryToken(registry)}`;
      let record = scope.extraDirectories.get(key);
      if (!record) {
        const registeredIds = registry.map(v => v.id);
        record = { directory: dir, registeredIds, extraDirs: computeUnregisteredDirs(dir, registeredIds) };
        scope.extraDirectories.set(key, record);
      }
      extraDirs = record.extraDirs;
    } else {
      extraDirs = computeUnregisteredDirs(directory, registry.map(v => v.id));
    }
    if (extraDirs.length) {
      throw new ExamCoverageError(
        `Unregistered exam question directories: ${extraDirs.join(', ')}`,
        { failures: extraDirs.map(id => ({ id, volume: id, checkIndex: -1, rows: 0, minimum: 0, sql: '' })) },
      );
    }
  }

  let catalog;
  let byVolume;
  const buildCatalog = () => {
    const builtCatalog = new Map();
    const builtByVolume = new Map();
    for (const volume of activeVolumes) {
      const prefix = `${volume.id}-`;
      const registeredIds = [];
      const assertOwnedId = id => {
        if (!id.startsWith(prefix)) {
          throw new Error(`Volume ${volume.id} cannot register witness ${id} outside prefix ${prefix}`);
        }
        if (builtCatalog.has(id)) {
          throw new Error(`Duplicate exam coverage: ${id}`);
        }
      };
      const w = {
        add(ids, witnessSql, minimum = 1, note) {
          for (const id of ids.split(' ').filter(Boolean)) {
            assertOwnedId(id);
            registeredIds.push(id);
            builtCatalog.set(id, {
              volume: volume.id,
              checks: [{ sql: witnessSql, minimum }],
              ...(note ? { interpretation: note } : {}),
            });
          }
        },
        extra(id, witnessSql, minimum = 1) {
          if (!id.startsWith(prefix)) {
            throw new Error(`Volume ${volume.id} cannot extend witness ${id} outside prefix ${prefix}`);
          }
          const entry = builtCatalog.get(id);
          if (!entry) throw new Error(`Unknown witness ${id} for volume ${volume.id}`);
          entry.checks.push({ sql: witnessSql, minimum });
        },
        boundary(id, boundary) {
          assertOwnedId(id);
          registeredIds.push(id);
          builtCatalog.set(id, { volume: volume.id, checks: [], boundary });
        },
      };
      volume.registerWitnesses(w, sql);
      builtByVolume.set(volume.id, registeredIds);
    }
    return { catalog: builtCatalog, byVolume: builtByVolume };
  };
  if (scope) {
    const key = `${registryToken(registry)}\0${activeVolumes.map(v => v.id).join(',')}\0${sql.end}\0${sql.calendar.timeZone}`;
    const cached = scope.registrations.get(key);
    if (cached) {
      ({ catalog, byVolume } = cached);
    } else {
      ({ catalog, byVolume } = buildCatalog());
      scope.registrations.set(key, { catalog, byVolume });
    }
  } else {
    ({ catalog, byVolume } = buildCatalog());
  }

  // 反例裁剪选项：传入被改表名集合（数组或 Set）时，只执行 SQL 文本引用了其中至少
  // 一张表的见证，其余如实标为 skipped（不填 rows/passed）且不进入失败清单；未传或
  // 为空时与全量检查完全一致。引用按单词边界、大小写不敏感做保守匹配，宁可多跑。
  // columns 选项（Map 或对象：表名 → 被更新列名集合）在纯单语句 UPDATE 解析出 SET
  // 列后做保守列级裁剪：仅当见证 SQL 引用了被改表、未出现任一被改列、且不含
  // `*` / NATURAL JOIN 时跳过；表级信息（DELETE/INSERT/多语句/解析失败）仍按表裁剪。
  // keepChecks 中的 { id, checkIndex } 永不跳过（反例目标检查强制保留）。
  const tableMatchers = normalizePruningMatchers(mutatedTables, mutatedColumns);
  const keptCheckKeys = keepChecks
    ? new Set([...keepChecks].map(entry => (
      typeof entry === 'string' ? entry : `${entry.id}\0${entry.checkIndex}`
    )))
    : null;
  const usableWitnessCache = witnessCache
    && witnessCache.db === db
    && witnessCache.entries instanceof Map
    && typeof witnessCache.mutationKey === 'string'
    ? witnessCache
    : null;
  const rowsBySql = new Map();

  // 按卷执行三方题量核对：目录 .md 数 === volume.questionCount === 该卷注册见证数
  const results = [];
  const failures = [];

  for (const volume of activeVolumes) {
    const volDir = join(directory, volume.id);
    const { files, entries } = loadQuestionEntries(volDir, fileCache, scope);
    const registeredIds = byVolume.get(volume.id) ?? [];
    if (files.length !== volume.questionCount || registeredIds.length !== volume.questionCount) {
      throw new ExamCoverageError(
        `Exam inventory mismatch for volume ${volume.id}: files=${files.length}, declared=${volume.questionCount}, witnesses=${registeredIds.length}`,
        {
          failures: [{
            id: `${volume.id}-INVENTORY`,
            volume: volume.id,
            checkIndex: -1,
            rows: files.length,
            minimum: volume.questionCount,
            sql: '',
          }],
        },
      );
    }

    const seenIds = new Set();
    for (const { id, source, sha256, task } of entries) {
      const spec = catalog.get(id);
      if (!spec || spec.volume !== volume.id) {
        throw new ExamCoverageError(`No data coverage contract for question ${id} in volume ${volume.id}`, {
          failures: [{ id, volume: volume.id, checkIndex: -1, rows: 0, minimum: 1, sql: '' }],
        });
      }
      if (!task) throw new Error(`Question ${id} has no task`);
      seenIds.add(id);

      const checks = spec.checks.map((check, checkIndex) => {
        const checkKey = `${id}\0${checkIndex}`;
        // 裁剪模式下不受影响的见证直接跳过，沿用调用方先前的全量检查基线结论
        if (!keptCheckKeys?.has(checkKey) && shouldPruneCheck(check.sql, tableMatchers)) {
          return { ...check, skipped: true };
        }
        const cacheKey = usableWitnessCache
          ? `${usableWitnessCache.mutationKey}\0${check.sql}\0${check.minimum}`
          : null;
        let rows;
        if (cacheKey && usableWitnessCache.entries.has(cacheKey)) {
          rows = usableWitnessCache.entries.get(cacheKey);
        } else {
          rows = rowsBySql.get(check.sql);
          if (rows === undefined) {
            rows = preparedStatement(db, `SELECT count(*) n FROM (${check.sql})`).get().n;
            rowsBySql.set(check.sql, rows);
          }
          if (cacheKey) usableWitnessCache.entries.set(cacheKey, rows);
        }
        const passed = rows >= check.minimum;
        if (!passed) {
          failures.push({ id, volume: volume.id, checkIndex, rows, minimum: check.minimum, sql: check.sql });
        }
        return { ...check, rows, passed };
      });

      results.push({
        id,
        volume: volume.id,
        task,
        sha256,
        status: spec.boundary ? 'capability-boundary' : spec.interpretation ? 'requires-interpretation' : 'data-answerable',
        checks,
        ...(spec.interpretation ? { interpretation: spec.interpretation } : {}),
        ...(spec.boundary ? { boundary: spec.boundary } : {}),
      });
    }

    const missing = registeredIds.filter(id => !seenIds.has(id));
    if (missing.length) {
      throw new ExamCoverageError(
        `Exam inventory mismatch for volume ${volume.id}: missing files for ${missing.join(', ')}`,
        { failures: missing.map(id => ({ id, volume: volume.id, checkIndex: -1, rows: 0, minimum: 1, sql: '' })) },
      );
    }
  }

  const report = {
    format: 'ic-exam-coverage/v1',
    anchor: sql.iso(sql.end),
    timeZone: sql.calendar.timeZone,
    questions: results.length,
    volumes: activeVolumes.map(v => v.id),
    passed: failures.length === 0,
    results,
    failures,
  };

  if (failures.length && throwOnFailure) {
    const summary = failures
      .map(f => `${f.id}[#${f.checkIndex}]: ${f.rows}/${f.minimum} witnesses: ${f.sql}`)
      .join('\n');
    throw new ExamCoverageError(`Exam data coverage failed:\n${summary}`, { failures, report });
  }

  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let volumes;
  let timeZone = 'UTC';
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--volumes' || arg.startsWith('--volumes=')) {
      const raw = arg === '--volumes' ? args[++i] : arg.slice('--volumes='.length);
      if (raw === undefined || raw.startsWith('--')) {
        throw new Error('Missing value for --volumes');
      }
      volumes = raw.split(',').map(s => s.trim()).filter(Boolean);
      if (!volumes.length) {
        throw new Error('--volumes must specify at least one volume');
      }
    } else if (arg === '--time-zone' || arg.startsWith('--time-zone=')) {
      const raw = arg === '--time-zone' ? args[++i] : arg.slice('--time-zone='.length);
      if (raw === undefined || !raw.trim() || raw.startsWith('--')) {
        throw new Error('Missing or empty value for --time-zone');
      }
      timeZone = raw;
    } else {
      positional.push(arg);
    }
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(positional[0], { readOnly: true });
  try {
    console.log(JSON.stringify(checkExamCoverage(db, positional[1], { anchor: positional[2], timeZone, volumes }), null, 2));
  } finally {
    db.close();
  }
}
