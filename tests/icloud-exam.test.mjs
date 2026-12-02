import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {checkExamCoverage} from '../data/ic/coverage.mjs';
import * as examC6 from '../data/ic/exam-c6.mjs';
import * as examC7 from '../data/ic/exam-c7.mjs';
import * as examC8 from '../data/ic/exam-c8.mjs';

const [database,questions,anchor]=process.argv.slice(2);
assert(database && questions && anchor,'Usage: node scripts/tests/icloud-exam.test.mjs <database> <questions> <anchor>');
// Savepoints make these destructive counterexamples reversible. Each mutation
// removes a different witness that a table-count-only check would miss.
const db=new DatabaseSync(database);
const expected=282+examC6.count+examC7.count+examC8.count;
const baseCounterexamples=[
  ['A1-001',"UPDATE HuaweiStorageDevice SET version='nonmatching' WHERE subClassName='EnterpriseStorage'"],
  ['B3-004',"UPDATE EntNetworkElementView SET sn='different' WHERE sn='121516516546'"],
  ['B3-002',"DELETE FROM ServerDeviceKPI WHERE ts<'2026-01-01'"],
  ['C1-052',"UPDATE EnterprisePhysicalLink SET linkStatus=0 WHERE (aNeName='Core-SW-01' AND zNeName='Acc-SW-01') OR (zNeName='Core-SW-01' AND aNeName='Acc-SW-01')"],
  ['C1-013',`UPDATE NetworkDeviceKPI SET memUsage=30 WHERE ts>='${new Date(Date.parse(anchor)-86400000).toISOString()}' AND ts<'${new Date(anchor).toISOString()}'`],
  ['A2-004',"UPDATE T_CURRENT_ALARM SET CLEARED=1 WHERE SEVERITY=3 AND MEDN IN (SELECT id FROM HuaweiStorageDevice)"],
  ['C2-004',"UPDATE T_CURRENT_ALARM SET CLEARED=0 WHERE CLEARED=1"],
  ['C2-020',"UPDATE T_CURRENT_ALARM SET EVENTTYPE=2 WHERE ALARMNAME='Route Change'"],
  ['C2-011',"UPDATE T_CURRENT_ALARM SET OCCURUTC=0 WHERE ALARMNAME='SNMP 采集超时' AND MEDN IN (SELECT id FROM EntNetworkElementView WHERE name='Acc-SW-01' UNION SELECT sn FROM EntNetworkElementView WHERE name='Acc-SW-01')"],
  ['C3-002',"UPDATE SYS_StorageDisk SET parentResId='x' WHERE parentResId IN (SELECT id FROM HuaweiStorageDevice WHERE projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部'))"],
  ['C3-017',"UPDATE PonDeviceOnuKPI SET onuHwOpticsRxPower=0"],
  ['C3-021',"UPDATE EnterprisePhysicalLink SET linkStatus=0 WHERE linkStatus IN (2,3,4)"],
  ['C3-027',"UPDATE SYS_StorageDisk SET totalCapacity='placeholder'"],
  ['C3-030',`UPDATE T_CURRENT_ALARM SET SEVERITY=3 WHERE SEVERITY=1 AND MEDN IN (SELECT id FROM HuaweiStorageDevice) AND OCCURUTC>=${Date.parse(anchor)-86400000} AND OCCURUTC<${Date.parse(anchor)}`],
  ['C3-015',"UPDATE NetworkDeviceInterfaceKPI SET ifInBandRate=0"],
  ['C4-001',`DELETE FROM NetworkDeviceKPI WHERE resId=(SELECT id FROM EntNetworkElementView WHERE name='Core-SW-01') AND ts>='${new Date(Date.parse(anchor)-90*60000).toISOString()}'`],
  ['C4-019',"UPDATE PhysicalServerDisk SET mediaType='HDD'"],
  ['C4-004',"UPDATE PonDeviceOnuKPI SET onuHwOpticsRxPower=-10"],
  ['C4-022',"UPDATE EntPonElement SET parentOltResId='' WHERE parentOltResId=(SELECT id FROM EntPonElement WHERE name='光接入设备-01')"],
  ['C5-001',"UPDATE HuaweiStorageDevice SET ipAddress='10.0.0.1' WHERE ipAddress='192.0.2.1'; UPDATE EntPonElement SET ipAddress='10.0.0.1' WHERE ipAddress='192.0.2.1'"],
  ['C5-013',"UPDATE EntNetworkElementView SET ipAddress='192.0.2.200' WHERE ipAddress LIKE '10.%'"],
  ['C5-028',"UPDATE EntTerminalElement SET blockStatus=0 WHERE blockStatus=1"],
];
const counterexamples=[...baseCounterexamples,...examC6.counterexamples,...examC7.counterexamples,...examC8.counterexamples];
try {
  const report=checkExamCoverage(db,questions,{anchor});
  assert.equal(report.questions,expected);
  assert.equal(report.results.find(q=>q.id==='A2-004').status,'requires-interpretation');
  assert.match(report.results.find(q=>q.id==='A2-004').task,/30MB/);
  assert.equal(report.results.find(q=>q.id==='C4-028').status,'requires-interpretation');
  for(const [question,sql]of counterexamples) {
    db.exec('SAVEPOINT coverage_counterexample');
    try {
      db.exec(sql);
      assert.throws(()=>checkExamCoverage(db,questions,{anchor}),e=>e.message.includes(question),question);
    } finally {db.exec('ROLLBACK TO coverage_counterexample; RELEASE coverage_counterexample');}
  }
  console.log(`Passed: ${expected} question contracts, preserved ambiguous task, ${counterexamples.length} missing-scenario counterexamples`);
} finally {db.close();}