import assert from 'node:assert/strict';
import { checkExamCoverage, ExamCoverageError } from '../../data/ic/coverage.mjs';
import { volumes as registeredVolumes } from '../../data/ic/exams/registry.mjs';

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

export function assertCounterexamples(db, questions, anchor, activeVolumes, requestedVolumes) {
  let totalCounterexamples = 0;
  for (const volume of activeVolumes) {
    for (const ce of volume.counterexamples ?? []) {
      totalCounterexamples++;
      // 共享反例只约定目标题失效，专属反例还须验证其他启用卷未受影响。
      const volumesToCheck = ce.sharedFixture ? [volume.id] : requestedVolumes;
      const sql = typeof ce.sql === 'function' ? ce.sql(anchor) : ce.sql;
      db.exec('SAVEPOINT coverage_counterexample');
      try {
        db.exec(sql);
        assert.throws(
          () => checkExamCoverage(db, questions, { anchor, volumes: volumesToCheck }),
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
