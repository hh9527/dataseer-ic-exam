import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { checkExamCoverage, ExamCoverageError } from '../data/ic/coverage.mjs';
import { volumes as registeredVolumes } from '../data/ic/exams/registry.mjs';

const args = process.argv.slice(2);
let requestedVolumes;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--volumes' && i + 1 < args.length) {
    requestedVolumes = args[++i].split(',').map(s => s.trim()).filter(Boolean);
  } else if (args[i].startsWith('--volumes=')) {
    requestedVolumes = args[i].slice('--volumes='.length).split(',').map(s => s.trim()).filter(Boolean);
  } else {
    positional.push(args[i]);
  }
}

const [database, questions, anchor] = positional;
assert(database && questions && anchor, 'Usage: node tests/icloud-exam.test.mjs <database> <questions> <anchor> [--volumes C6,C7]');

const activeVolumes = requestedVolumes?.length
  ? requestedVolumes.map(id => {
    const vol = registeredVolumes.find(v => v.id === id);
    assert(vol, `Unknown exam volume: ${id}`);
    return vol;
  })
  : [...registeredVolumes];

const db = new DatabaseSync(database);
const expected = activeVolumes.reduce((sum, v) => sum + v.questionCount, 0);

try {
  const report = checkExamCoverage(db, questions, { anchor, volumes: requestedVolumes });
  assert.equal(report.questions, expected);
  assert.equal(report.passed, true);

  if (activeVolumes.some(v => v.id === 'A2')) {
    const a2004 = report.results.find(q => q.id === 'A2-004');
    assert.equal(a2004.status, 'requires-interpretation');
    assert.match(a2004.task, /30MB/);
  }
  if (activeVolumes.some(v => v.id === 'C1')) {
    for (const id of ['C1-007', 'C1-021']) {
      const question = report.results.find(q => q.id === id);
      assert.equal(question.status, 'capability-boundary', id);
      assert.ok(question.checks.some(check => check.passed && check.rows > 0), id);
    }
  }
  if (activeVolumes.some(v => v.id === 'C4')) {
    assert.equal(report.results.find(q => q.id === 'C4-028').status, 'requires-interpretation');
  }

  let totalCounterexamples = 0;
  for (const volume of activeVolumes) {
    for (const ce of volume.counterexamples ?? []) {
      totalCounterexamples++;
      const sql = typeof ce.sql === 'function' ? ce.sql(anchor) : ce.sql;
      db.exec('SAVEPOINT coverage_counterexample');
      try {
        db.exec(sql);
        assert.throws(
          () => checkExamCoverage(db, questions, { anchor, volumes: requestedVolumes }),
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

  console.log(`Passed: ${expected} question contracts across ${activeVolumes.length} volumes, ${totalCounterexamples} structured counterexamples`);
} finally {
  db.close();
}
