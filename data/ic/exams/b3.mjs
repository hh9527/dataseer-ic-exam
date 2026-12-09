import { NET, SRV } from '../engine/device-domains.mjs';
export default {
  id: 'B3',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { metric, alarmFrom, network, sw, window, end, day } = sql;
    w.add('B3-001', `SELECT a.CSN ${alarmFrom(network)} JOIN EnterpriseSlot c ON c.refParentNE=d.id WHERE ${sw} AND c.softVersion='V200R022C00SPC100' AND a.EVENTTYPE=13`);
    w.add('B3-002', metric('ServerDeviceKPI', SRV, '1', window(end - 7 * day, end)));
    w.extra('B3-002', metric('ServerDeviceKPI', SRV, '1', window(end - 14 * day, end - 7 * day)));
    w.add('B3-003', `SELECT a.CSN ${alarmFrom(network)} WHERE ${sw} AND d.sn='1111111111112' AND a.ACKED=0`, 20, '10 到 20 条允许澄清，或明确采用最多 20 条口径');
    w.extra('B3-003', `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${network} d ON a.MEDN=d.sn WHERE d.sn='1111111111112' AND a.ACKED=0 AND d.id<>d.sn`);
    w.add('B3-004', `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON d.id=l.aNeResId OR d.id=l.zNeResId WHERE d.sn='121516516546' AND d.classification IN ('AC','WAC','ne.category.ac')`);
  },

  counterexamples: [
    { questionId: 'B3-004', checkIndex: 0, sql: `UPDATE ${NET} SET sn='different' WHERE sn='121516516546'`, sharedFixture: true },
    { questionId: 'B3-002', checkIndex: 1, sql: anchor => {
      const end = Date.parse(anchor);
      const day = 86400000;
      return `DELETE FROM ServerDeviceKPI WHERE ts >= '${new Date(end - 14 * day).toISOString()}' AND ts < '${new Date(end - 7 * day).toISOString()}'`;
    }, sharedFixture: true },
  ],
};
