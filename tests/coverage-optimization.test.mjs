import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { checkExamCoverage, createCoverageScope, ExamCoverageError, verifyCoverageScope } from '../data/ic/coverage.mjs';
import { createSqlHelpers } from '../data/ic/engine/sql-helpers.mjs';
import {
  assertCounterexamples,
  createWitnessResultCache,
  mutationTargetDetails,
} from './support/exam-checks.mjs';
import { makeTempDir } from './support/temp-dir.mjs';

const anchor = '2026-11-25T00:00:00Z';

function makeQuestionsDir(t, volumes) {
  const root = makeTempDir('ic-cov-opt-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const { id, count } of volumes) {
    mkdirSync(join(root, id), { recursive: true });
    for (let index = 1; index <= count; index += 1) {
      writeFileSync(join(root, id, `${id}-${String(index).padStart(3, '0')}.md`), '## 任务\n检查项\n');
    }
  }
  return root;
}

function instrumentDb(db) {
  const stats = { prepares: [], executions: 0, witnessExecutions: 0 };
  const wrapped = {
    stats,
    prepare(sql) {
      stats.prepares.push(sql);
      const statement = db.prepare(sql);
      return {
        get: (...args) => {
          stats.executions += 1;
          if (/^SELECT count\(\*\) n FROM \(/.test(sql)) stats.witnessExecutions += 1;
          return statement.get(...args);
        },
        all: (...args) => statement.all(...args),
        run: (...args) => statement.run(...args),
      };
    },
    exec(sql) {
      return db.exec(sql);
    },
    location() {
      return db.location();
    },
  };
  return wrapped;
}

test('mutationTargetDetails parses single UPDATE SET columns and falls back conservatively', () => {
  const details = sql => {
    const parsed = mutationTargetDetails(sql);
    return {
      tables: [...parsed.tables],
      columns: parsed.columns ? [...parsed.columns].map(([table, cols]) => [table, [...cols]]) : null,
    };
  };

  assert.deepEqual(details("UPDATE items SET name='x' WHERE id='a'"), {
    tables: ['items'],
    columns: [['items', ['name']]],
  });
  assert.deepEqual(details('UPDATE OR FAIL main.items SET a=1, b=2'), {
    tables: ['items'],
    columns: [['items', ['a', 'b']]],
  });
  assert.deepEqual(details(
    `UPDATE items SET name = coalesce(name, 'a,b'), "Quoted Col" = 1, [bracket] = 2, \`tick\` = 3 /* , fake = 4 */, note = 'SET x=1 -- no'`,
  ), {
    tables: ['items'],
    columns: [['items', ['name', 'Quoted Col', 'bracket', 'tick', 'note']]],
  });
  assert.deepEqual(details('UPDATE "My Table" SET "We""ird" = 1;'), {
    tables: ['My Table'],
    columns: [['My Table', ['We"ird']]],
  });
  assert.deepEqual(details('UPDATE items AS i SET a=(SELECT x FROM other WHERE x IN (1,2)) WHERE b=3'), {
    tables: ['items'],
    columns: [['items', ['a']]],
  });
  assert.deepEqual(details('UPDATE items i SET a = json_object(\'x\', 1), b = CASE WHEN x THEN 1 ELSE 2 END'), {
    tables: ['items'],
    columns: [['items', ['a', 'b']]],
  });
  // 注释、字符串里的 SET/逗号/列名不参与解析
  assert.deepEqual(details("UPDATE items SET a = 'b=2, c=3' -- d=4\n, e = '--'"), {
    tables: ['items'],
    columns: [['items', ['a', 'e']]],
  });

  // 多语句、DELETE/INSERT 只有表级目标
  assert.deepEqual(details('UPDATE items SET a=1; UPDATE other SET b=2'), {
    tables: ['items', 'other'],
    columns: null,
  });
  for (const sql of [
    'DELETE FROM items WHERE a=1',
    "INSERT INTO items (a) VALUES ('b=1')",
    'REPLACE INTO items (a) VALUES (1)',
    "UPDATE OR REPLACE main.items SET name='beta' WHERE id='a'",
  ]) {
    assert.deepEqual(details(sql), { tables: ['items'], columns: null });
  }

  // 解析不出 SET 列形态时退回表级；未识别语句（含 CTE/DDL）放弃所有裁剪
  for (const sql of [
    'UPDATE items SET',
    'UPDATE items SET (a,b) = (1,2)',
    'UPDATE items SET a=',
  ]) {
    assert.deepEqual(details(sql), { tables: ['items'], columns: null });
  }
  for (const sql of [
    'WITH c AS (SELECT 1) UPDATE items SET a=1',
    "UPDATE OR /* conflict policy */ REPLACE items SET name='beta' WHERE id='a'",
    'ALTER TABLE items ADD COLUMN c',
    "UPDATE items SET a='未闭合",
    'UPDATE /* 未闭合',
  ]) {
    assert.deepEqual(details(sql), { tables: [], columns: null });
  }
});

test('checkExamCoverage column pruning skips unaffected witnesses and never skips forced checks', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT, qty INTEGER);
    INSERT INTO items VALUES ('a', 'alpha', 1), ('b', 'beta', 2);
    CREATE TABLE other (id TEXT PRIMARY KEY);
    INSERT INTO other VALUES ('x');
  `);
  const checks = [
    ['SELECT id FROM items WHERE name = \'alpha\'', 1, false], // 0: 直接引用被改列
    ['SELECT id FROM items WHERE qty > 0', 1, true], // 1: 不引用 name，应跳过
    ['SELECT count(*) FROM items', 1, false], // 2: 通配符保守执行
    ['SELECT i.id FROM items i NATURAL JOIN items j', 1, false], // 3: NATURAL JOIN 保守执行
    ['SELECT id FROM other', 1, true], // 4: 不引用 items，表级跳过
    ['SELECT id FROM items WHERE id IN (SELECT id FROM items WHERE name = \'beta\')', 1, false], // 5: 子查询引用被改列
    ['SELECT "name" FROM items', 1, false], // 6: 引号列名
  ];
  const registry = [{
    id: 'V1',
    questionCount: 1,
    registerWitnesses(w) {
      const [first, ...rest] = checks;
      w.add('V1-001', first[0], first[1]);
      for (const [sql, minimum] of rest) w.extra('V1-001', sql, minimum);
    },
  }];
  try {
    const report = checkExamCoverage(db, questions, {
      anchor,
      registry,
      columns: { items: ['name'] },
      throwOnFailure: false,
    });
    assert.equal(report.passed, true);
    const results = report.results[0].checks;
    assert.equal(results.length, checks.length);
    for (const [index, [, , skipped]] of checks.entries()) {
      assert.equal(Boolean(results[index].skipped), skipped, `check ${index} skipped=${skipped}`);
      if (!skipped) {
        assert.equal(results[index].passed, true, `check ${index} row count`);
        assert.equal(typeof results[index].rows, 'number');
      } else {
        assert.ok(!('rows' in results[index]) && !('passed' in results[index]));
      }
    }

    // 目标检查（check 1）即使不受改列影响也强制执行
    const forced = checkExamCoverage(db, questions, {
      anchor,
      registry,
      columns: { items: ['name'] },
      keepChecks: [{ id: 'V1-001', checkIndex: 1 }],
      throwOnFailure: false,
    });
    assert.ok(!('skipped' in forced.results[0].checks[1]));
    assert.equal(forced.results[0].checks[1].rows, 2);
    assert.equal(forced.results[0].checks[1].passed, true);

    // Map 形式、仅 columns 选项、以及空列集合回退表级
    const mapForm = checkExamCoverage(db, questions, {
      anchor,
      registry,
      columns: new Map([['items', new Set(['name'])]]),
      throwOnFailure: false,
    });
    assert.equal(Boolean(mapForm.results[0].checks[1].skipped), true);
    assert.equal(Boolean(mapForm.results[0].checks[0].skipped), false);

    const emptyColumns = checkExamCoverage(db, questions, {
      anchor,
      registry,
      columns: { items: [] },
      throwOnFailure: false,
    });
    assert.equal(Boolean(emptyColumns.results[0].checks[1].skipped), false,
      'empty column set must fall back to table-level pruning');

    // 目标检查在表级裁剪下也可强制保留
    const forcedTable = checkExamCoverage(db, questions, {
      anchor,
      registry,
      tables: ['items'],
      keepChecks: [{ id: 'V1-001', checkIndex: 4 }],
      throwOnFailure: false,
    });
    assert.ok(!('skipped' in forcedTable.results[0].checks[4]));
    assert.equal(forcedTable.results[0].checks[4].rows, 1);

    // 失败仍按实际执行结果上报：改列后目标最小值为 3 时失败
    const failingRegistry = [{
      id: 'V1',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V1-001', 'SELECT id FROM items WHERE name = \'alpha\'', 3);
      },
    }];
    assert.throws(
      () => checkExamCoverage(db, questions, {
        anchor,
        registry: failingRegistry,
        columns: { items: ['name'] },
      }),
      err => err instanceof ExamCoverageError
        && err.failures.length === 1
        && err.failures[0].rows === 1
        && err.failures[0].minimum === 3,
    );
  } finally {
    db.close();
  }
});

test('prepared statements and per-call duplicate SQL results are cached safely per connection', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id TEXT PRIMARY KEY); INSERT INTO items VALUES (\'a\'), (\'b\');');
  const wrapped = instrumentDb(db);
  const registry = [{
    id: 'V1',
    questionCount: 1,
    registerWitnesses(w) {
      w.add('V1-001', 'SELECT id FROM items', 2);
      w.extra('V1-001', 'SELECT id FROM items', 2); // 同调用重复 SQL
      w.extra('V1-001', "SELECT id FROM items WHERE id='a'", 1);
    },
  }];
  try {
    const first = checkExamCoverage(wrapped, questions, { anchor, registry });
    assert.equal(first.passed, true);
    assert.equal(wrapped.stats.prepares.length, 2, 'unique SQL prepared once within call');
    assert.equal(wrapped.stats.executions, 2, 'duplicate SQL result reused within call');

    // 第二次调用复用已编译语句，但每个调用仍重新执行 SQL 读取当前数据
    const second = checkExamCoverage(wrapped, questions, { anchor, registry });
    assert.equal(second.passed, true);
    assert.equal(wrapped.stats.prepares.length, 2, 'prepared statements reused across calls');
    assert.equal(wrapped.stats.executions, 4, 'per-call result cache resets between calls');

    // 跨 SAVEPOINT / ROLLBACK 复用缓存语句，且回滚后结果恢复
    wrapped.exec('SAVEPOINT sp');
    wrapped.exec("DELETE FROM items WHERE id='b'");
    const mutated = checkExamCoverage(wrapped, questions, { anchor, registry, throwOnFailure: false });
    assert.equal(mutated.passed, false);
    assert.equal(mutated.failures[0].rows, 1);
    wrapped.exec('ROLLBACK TO sp; RELEASE sp');
    const restored = checkExamCoverage(wrapped, questions, { anchor, registry });
    assert.equal(restored.passed, true);
    assert.equal(wrapped.stats.prepares.length, 2, 'statements stay reusable after rollback');

    // 直接写入后结果缓存不跨调用陈旧
    wrapped.exec("INSERT INTO items VALUES ('c')");
    const afterInsert = checkExamCoverage(wrapped, questions, { anchor, registry });
    assert.equal(afterInsert.results[0].checks[0].rows, 3);
    assert.equal(wrapped.stats.prepares.length, 2);

    // 不同连接不共享 prepared statement 缓存与结果
    const otherDb = new DatabaseSync(':memory:');
    otherDb.exec("CREATE TABLE items (id TEXT PRIMARY KEY); INSERT INTO items VALUES ('only');");
    const otherWrapped = instrumentDb(otherDb);
    try {
      const otherReport = checkExamCoverage(otherWrapped, questions, {
        anchor,
        registry: [{
          id: 'V1',
          questionCount: 1,
          registerWitnesses(w) {
            w.add('V1-001', 'SELECT id FROM items', 1);
          },
        }],
      });
      assert.equal(otherReport.results[0].checks[0].rows, 1);
      assert.equal(otherWrapped.stats.prepares.length, 1);
    } finally {
      otherDb.close();
    }
  } finally {
    db.close();
  }
});

test('checkExamCoverage witness result cache keys mutation SQL, witness SQL and minimum', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id TEXT PRIMARY KEY, qty INTEGER); INSERT INTO items VALUES (\'a\', 1);');
  const wrapped = instrumentDb(db);
  const registryFor = (minimum = 1) => [{
    id: 'V1',
    questionCount: 1,
    registerWitnesses(w) {
      w.add('V1-001', 'SELECT id FROM items WHERE qty > 0', minimum);
    },
  }];
  try {
    const entries = new Map();
    const cache = { db: wrapped, mutationKey: 'UPDATE items SET qty=0', entries };
    const fresh = checkExamCoverage(wrapped, questions, { anchor, registry: registryFor(1) });
    assert.equal(fresh.passed, true);
    const preparesAfterFresh = wrapped.stats.prepares.length;
    const executionsAfterFresh = wrapped.stats.executions;

    const hit = checkExamCoverage(wrapped, questions, {
      anchor,
      registry: registryFor(1),
      witnessCache: cache,
      throwOnFailure: false,
    });
    assert.equal(hit.passed, true);
    assert.equal(wrapped.stats.executions, executionsAfterFresh + 1, 'miss warms cache');
    const afterWarm = wrapped.stats.executions;
    const preparesAfterWarm = wrapped.stats.prepares.length;

    const cached = checkExamCoverage(wrapped, questions, {
      anchor,
      registry: registryFor(1),
      witnessCache: cache,
    });
    assert.equal(cached.passed, true);
    assert.equal(wrapped.stats.executions, afterWarm, 'identical mutation/witness/minimum reuses result');
    assert.equal(wrapped.stats.prepares.length, preparesAfterWarm);

    checkExamCoverage(wrapped, questions, { anchor, registry: registryFor(1), witnessCache: cache });
    assert.equal(wrapped.stats.executions, afterWarm);

    // 不同 minimum 不命中
    const differentMinimum = checkExamCoverage(wrapped, questions, {
      anchor,
      registry: registryFor(2),
      witnessCache: cache,
      throwOnFailure: false,
    });
    assert.equal(differentMinimum.passed, false);
    assert.equal(wrapped.stats.executions, afterWarm + 1);

    // 不同 mutation SQL 不命中
    const differentMutation = checkExamCoverage(wrapped, questions, {
      anchor,
      registry: registryFor(1),
      witnessCache: { db: wrapped, mutationKey: 'UPDATE items SET qty=1', entries },
    });
    assert.equal(differentMutation.passed, true);
    assert.equal(wrapped.stats.executions, afterWarm + 2);

    // 不同连接即使传入同一缓存对象也不复用
    const otherDb = new DatabaseSync(':memory:');
    otherDb.exec('CREATE TABLE items (id TEXT PRIMARY KEY, qty INTEGER); INSERT INTO items VALUES (\'b\', 1);');
    const otherWrapped = instrumentDb(otherDb);
    try {
      const other = checkExamCoverage(otherWrapped, questions, {
        anchor,
        registry: registryFor(1),
        witnessCache: cache,
      });
      assert.equal(other.passed, true);
      assert.equal(otherWrapped.stats.executions, 1);
    } finally {
      otherDb.close();
    }
    assert.ok(preparesAfterFresh > 0);
  } finally {
    db.close();
  }
});

test('assertCounterexamples reuses results across calls only for unchanged base state and compiled SQL', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 2 }]);
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE items (id TEXT PRIMARY KEY, qty INTEGER);
    INSERT INTO items VALUES ('a', 1), ('b', 2);
  `);
  const wrapped = instrumentDb(db);
  const makeVolumes = timeZone => {
    const sql = createSqlHelpers(anchor, timeZone);
    return [{
      id: 'V1',
      questionCount: 2,
      registerWitnesses(w) {
        w.add('V1-001', `SELECT id FROM items WHERE qty > 0 AND '${sql.calendar.timeZone}' <> ''`, 1);
        w.add('V1-002', 'SELECT id FROM items WHERE qty > 0', 1);
      },
      counterexamples: [
        { questionId: 'V1-001', checkIndex: 0, sql: 'UPDATE items SET qty=0', sharedFixture: false },
        { questionId: 'V1-002', checkIndex: 0, sql: 'UPDATE items SET qty=0', sharedFixture: true },
      ],
    }];
  };
  try {
    const shared = createWitnessResultCache(wrapped);
    const volumesUtc = makeVolumes('UTC');
    const first = assertCounterexamples(
      wrapped, questions, anchor, volumesUtc, undefined, 'UTC', { witnessCache: shared, registry: volumesUtc });
    assert.equal(first, 2);
    const executionsAfterFirst = wrapped.stats.witnessExecutions;
    // 第一条反例执行两个不同见证 SQL；第二个反例共享相同 mutation + witness SQL + minimum 后命中缓存
    assert.equal(executionsAfterFirst, 2);

    const second = assertCounterexamples(
      wrapped, questions, anchor, volumesUtc, undefined, 'UTC', { witnessCache: shared, registry: volumesUtc });
    assert.equal(second, 2);
    assert.equal(wrapped.stats.witnessExecutions, executionsAfterFirst,
      'same base state and compiled SQL reuses cached witness results');

    // 时区改变导致编译 SQL 变化时不错误复用
    const volumesShanghai = makeVolumes('Asia/Shanghai');
    const third = assertCounterexamples(
      wrapped, questions, anchor, volumesShanghai, undefined, 'Asia/Shanghai', { witnessCache: shared, registry: volumesShanghai });
    assert.equal(third, 2);
    assert.equal(wrapped.stats.witnessExecutions, executionsAfterFirst + 1,
      'timezone-sensitive witness SQL executes for new compiled SQL');

    // 外部改动数据库基态后，共享缓存必须失效
    db.prepare("INSERT INTO items VALUES ('c', 3)").run();
    const fourth = assertCounterexamples(
      wrapped, questions, anchor, volumesUtc, undefined, 'UTC', { witnessCache: shared, registry: volumesUtc });
    assert.equal(fourth, 2);
    assert.equal(wrapped.stats.witnessExecutions, executionsAfterFirst + 3,
      'external database change invalidates shared witness cache');

    // 独立调用默认不复用上一次调用缓存
    const separate = assertCounterexamples(
      wrapped, questions, anchor, volumesUtc, undefined, 'UTC', { registry: volumesUtc });
    assert.equal(separate, 2);
    assert.equal(wrapped.stats.witnessExecutions, executionsAfterFirst + 5);
  } finally {
    db.close();
  }
});

test('coverage scope caches question snapshots and registration but verifies TOCTOU changes', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id TEXT); INSERT INTO items VALUES (\'a\');');
  let registrations = 0;
  const registry = [{
    id: 'V1',
    questionCount: 1,
    registerWitnesses(w) {
      registrations += 1;
      w.add('V1-001', 'SELECT id FROM items', 1);
    },
  }];
  try {
    // 默认不传作用域：每次检查都重新登记
    checkExamCoverage(db, questions, { anchor, registry });
    checkExamCoverage(db, questions, { anchor, registry });
    assert.equal(registrations, 2);

    // 作用域内复用题面快照与注册结果；不同 anchor/timeZone 分别登记
    const scope = createCoverageScope();
    checkExamCoverage(db, questions, { anchor, registry, scope });
    checkExamCoverage(db, questions, { anchor, registry, scope });
    assert.equal(registrations, 3, 'same anchor/timeZone/volumes reuses registration in scope');
    checkExamCoverage(db, questions, {
      anchor: '2026-11-25T01:00:00Z',
      registry,
      scope,
    });
    assert.equal(registrations, 4, 'different anchor registers separately');
    verifyCoverageScope(scope);
    assert.throws(() => checkExamCoverage(db, questions, { anchor, registry, scope }), /scope is already closed/);

    // 默认模式仍能检测题面内容变化（文件缓存签名）
    const reportBefore = checkExamCoverage(db, questions, { anchor, registry });
    assert.equal(reportBefore.results[0].task, '检查项');
    writeFileSync(join(questions, 'V1', 'V1-001.md'), '## 任务\n题面已变化\n');
    const reportAfter = checkExamCoverage(db, questions, { anchor, registry });
    assert.equal(reportAfter.results[0].task, '题面已变化');

    // 作用域内题面变化在 verifyCoverageScope 时显式失败
    const staleScope = createCoverageScope();
    checkExamCoverage(db, questions, { anchor, registry, scope: staleScope });
    writeFileSync(join(questions, 'V1', 'V1-001.md'), '## 任务\n再次变化\n');
    assert.throws(() => verifyCoverageScope(staleScope), /changed during coverage scope/);
    assert.throws(() => checkExamCoverage(db, questions, { anchor, registry, scope: staleScope }), /scope is already closed/);

    // 作用域内出现未登记目录也会在验证时失败
    const dirScope = createCoverageScope();
    checkExamCoverage(db, questions, { anchor, registry, scope: dirScope });
    mkdirSync(join(questions, 'V2'), { recursive: true });
    writeFileSync(join(questions, 'V2', 'V2-001.md'), '## 任务\n新卷\n');
    assert.throws(() => verifyCoverageScope(dirScope), /Unregistered exam question directories changed/);
  } finally {
    db.close();
  }
});

test('column-level counterexample pruning matches full execution failures and leak assertions', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }, { id: 'V2', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT, qty INTEGER);
    INSERT INTO items VALUES ('a', 'alpha', 1), ('b', 'beta', 2);
  `);
  const registry = [
    {
      id: 'V1',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V1-001', "SELECT id FROM items WHERE name='alpha'", 1);
      },
    },
    {
      id: 'V2',
      questionCount: 1,
      registerWitnesses(w) {
        w.add('V2-001', 'SELECT id FROM items WHERE qty > 0', 2);
      },
    },
  ];
  const runVariant = pruning => {
    db.exec('SAVEPOINT variant');
    try {
      db.exec("UPDATE items SET name='beta' WHERE id='a'");
      try {
        checkExamCoverage(db, questions, {
          anchor,
          registry,
          ...(pruning ? { columns: { items: ['name'] } } : {}),
          keepChecks: [{ id: 'V1-001', checkIndex: 0 }],
        });
        assert.fail('expected target witness to fail');
      } catch (err) {
        assert.ok(err instanceof ExamCoverageError);
        return err.failures.map(({ id, volume, checkIndex, rows, minimum }) => ({
          id, volume, checkIndex, rows, minimum,
        }));
      }
    } finally {
      db.exec('ROLLBACK TO variant; RELEASE variant');
    }
  };
  try {
    const fullFailures = runVariant(false);
    const prunedFailures = runVariant(true);
    assert.deepEqual(prunedFailures, fullFailures);
    assert.deepEqual(prunedFailures, [{
      id: 'V1-001', volume: 'V1', checkIndex: 0, rows: 0, minimum: 1,
    }]);

    // 会跨卷泄漏的变异在两种模式下都能被发现
    db.exec('SAVEPOINT leak');
    try {
      db.exec('UPDATE items SET qty=0');
      const capture = pruning => {
        try {
          checkExamCoverage(db, questions, {
            anchor,
            registry,
            ...(pruning ? { columns: { items: ['qty'] } } : {}),
            keepChecks: [{ id: 'V2-001', checkIndex: 0 }],
          });
          return null;
        } catch (err) {
          return err.failures;
        }
      };
      const fullLeak = capture(false);
      const prunedLeak = capture(true);
      assert.deepEqual(prunedLeak, fullLeak);
      assert.ok(prunedLeak.some(failure => failure.id === 'V2-001' && failure.volume === 'V2'));
    } finally {
      db.exec('ROLLBACK TO leak; RELEASE leak');
    }
  } finally {
    db.close();
  }
});

test('UPDATE OR REPLACE detects leaked row deletion in witnesses that omit the SET column', t => {
  const questions = makeQuestionsDir(t, [{ id: 'V1', count: 1 }, { id: 'V2', count: 1 }]);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT UNIQUE);
    INSERT INTO items VALUES ('a', 'alpha'), ('b', 'beta');
  `);
  const registry = [{
    id: 'V1',
    questionCount: 1,
    registerWitnesses(w) {
      w.add('V1-001', "SELECT id FROM items WHERE name='alpha'", 1);
    },
    counterexamples: [{
      questionId: 'V1-001',
      checkIndex: 0,
      sql: "UPDATE OR REPLACE items SET name='beta' WHERE id='a'",
      sharedFixture: false,
    }],
  }, {
    id: 'V2',
    questionCount: 1,
    registerWitnesses(w) {
      w.add('V2-001', 'SELECT id FROM items', 2);
    },
  }];
  const baselineReport = checkExamCoverage(db, questions, { anchor, registry });
  assert.throws(
    () => assertCounterexamples(db, questions, anchor, registry, undefined, 'UTC', { baselineReport, registry }),
    /volume-exclusive counterexample leaked into other volumes.*V2-001/,
  );
  assert.equal(checkExamCoverage(db, questions, { anchor, registry }).passed, true);
});
