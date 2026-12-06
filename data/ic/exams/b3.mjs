import { NET, SRV } from '../engine/device-domains.mjs';
export default {
  id: 'B3',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { metric, network, sw, window, end } = sql;
    const month = new Date(end);
    month.setUTCDate(1);
    month.setUTCHours(0, 0, 0, 0);
    w.add('B3-001', `SELECT a.CSN FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id JOIN T_CURRENT_ALARM a ON a.MEDN=d.id WHERE ${sw} AND c.softVersion='V200R022C00SPC100' AND a.EVENTTYPE=13`);
    w.add('B3-002', metric('ServerDeviceKPI', SRV, '1', window(+month, end)));
    w.extra('B3-002', metric('ServerDeviceKPI', SRV, '1', window(Date.UTC(month.getUTCFullYear() - 1, month.getUTCMonth(), 1), Date.UTC(month.getUTCFullYear() - 1, month.getUTCMonth() + 1, 1))));
    w.add('B3-003', `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${network} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${sw} AND d.sn='1111111111112' AND a.ACKED=0`, 20, '10 到 20 条允许澄清，或明确采用最多 20 条口径');
    w.extra('B3-003', `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${network} d ON a.MEDN=d.sn WHERE d.sn='1111111111112' AND a.ACKED=0 AND d.id<>d.sn`);
    w.add('B3-004', `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON d.id=l.aNeResId OR d.id=l.zNeResId WHERE d.sn='121516516546' AND d.classification IN ('AC','WAC','ne.category.ac')`);
  },

  counterexamples: [
    { questionId: 'B3-004', checkIndex: 0, sql: `UPDATE ${NET} SET sn='different' WHERE sn='121516516546'`, sharedFixture: true },
    { questionId: 'B3-002', checkIndex: 1, sql: "DELETE FROM ServerDeviceKPI WHERE ts<'2026-01-01'", sharedFixture: true },
  ],
};
