import { STO } from '../engine/device-domains.mjs';
export default {
  id: 'A2',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { alarm, alarmFrom, network, sw, recent } = sql;
    w.add('A2-001', `SELECT s.* FROM ${STO} d JOIN V_SITE s ON d.parentResId=s.SITE_ID WHERE d.subClassName='FusionStorageDevice' AND d.usedCapacity=0`);
    w.add('A2-002', `SELECT a.CSN ${alarmFrom(network)} JOIN EnterpriseSlot c ON c.refParentNE=d.id WHERE ${sw} AND c.hardVersion='CEM48S4QP01 VER C' AND a.SEVERITY=3`);
    w.add('A2-003', alarm(network, `${sw} AND d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州智造园区')`));
    w.add('A2-004', `SELECT DISTINCT d.id FROM ${STO} d JOIN StorageDeviceKPI k ON k.resId=d.id WHERE k.memoryusage>30 AND ${recent(3)} AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE a.MEDN IN (d.id, d.sn) AND a.CLEARED=0 AND a.SEVERITY=3)`, 1, '保留 30MB 瑕疵题：允许澄清，或明确解释为内存使用率超过 30%');
  },

  counterexamples: [
    { questionId: 'A2-004', checkIndex: 0, sql: `UPDATE T_CURRENT_ALARM SET CLEARED=1 WHERE SEVERITY=3 AND MEDN IN (SELECT id FROM ${STO} UNION ALL SELECT sn FROM ${STO})`, sharedFixture: true },
  ],
};
