import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {checkExamCoverage} from '../data/ic/coverage.mjs';

const [database,questions,anchor]=process.argv.slice(2);
assert(database && questions && anchor,'Usage: node scripts/tests/icloud-exam.test.mjs <database> <questions> <anchor>');
// Savepoints make these destructive counterexamples reversible. Each mutation
// removes a different witness that a table-count-only check would miss.
const db=new DatabaseSync(database);
try {
  const report=checkExamCoverage(db,questions,{anchor});
  assert.equal(report.questions,172);
  assert.equal(report.results.find(q=>q.id==='A2-004').status,'requires-interpretation');
  assert.match(report.results.find(q=>q.id==='A2-004').task,/30MB/);
  for(const [question,sql]of [
    ['A1-001',"UPDATE HuaweiStorageDevice SET version='nonmatching' WHERE subClassName='EnterpriseStorage'"],
    ['B3-004',"UPDATE EntNetworkElement SET sn='different' WHERE sn='121516516546'"],
    ['B3-002',"DELETE FROM ServerDeviceKPI WHERE ts<'2026-01-01'"],
    ['C1-052',"UPDATE EnterprisePhysicalLink SET linkStatus=0 WHERE (aNeName='Core-SW-01' AND zNeName='Acc-SW-01') OR (zNeName='Core-SW-01' AND aNeName='Acc-SW-01')"],
    ['C1-013',`UPDATE NetworkDeviceKPI SET memUsage=30 WHERE ts>='${new Date(Date.parse(anchor)-86400000).toISOString()}' AND ts<'${new Date(anchor).toISOString()}'`],
    ['A2-004',"UPDATE T_CURRENT_ALARM SET CLEARED=1 WHERE SEVERITY=3 AND MEDN IN (SELECT id FROM HuaweiStorageDevice)"],
    ['C2-004',"UPDATE T_CURRENT_ALARM SET CLEARED=0 WHERE CLEARED=1"],
    ['C2-020',"UPDATE T_CURRENT_ALARM SET EVENTTYPE=2 WHERE ALARMNAME='Route Change'"],
    ['C2-011',"UPDATE T_CURRENT_ALARM SET OCCURUTC=0 WHERE ALARMNAME='SNMP 采集超时' AND MEDN IN (SELECT id FROM EntNetworkElement WHERE name='Acc-SW-01')"],
  ]) {
    db.exec('SAVEPOINT coverage_counterexample');
    try {
      db.exec(sql);
      assert.throws(()=>checkExamCoverage(db,questions,{anchor}),e=>e.message.includes(question),question);
    } finally {db.exec('ROLLBACK TO coverage_counterexample; RELEASE coverage_counterexample');}
  }
  console.log('Passed: 172 question contracts, preserved ambiguous task, nine missing-scenario counterexamples');
} finally {db.close();}
