import { alarmDeviceMatch } from '../engine/sql-helpers.mjs';
import { PON } from '../engine/device-domains.mjs';
export default {
  id: 'B1',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { metric, recent } = sql;
    w.add('B1-001', metric('PonDeviceKPI', PON, "d.classification='ne.category.olt' AND d.unifiedStatus='0' AND d.productName='MA5800'", recent(3)), 5);
    w.add('B1-002', `SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN ${PON} d ON d.id=k.resId WHERE d.classification='ne.category.olt' AND k.memUsage>30 AND ${recent(3)} AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE ${alarmDeviceMatch(PON)} AND a.CLEARED=0 AND a.SEVERITY=1)`);
    w.add('B1-003', metric('PonDeviceOnuKPI', PON, "d.classification='ne.category.pon.onu' AND d.unifiedStatus IN ('1','3') AND d.productName='HG8245H'", recent(3)), 5);
    w.add('B1-004', 'SELECT SEVERITY FROM T_CURRENT_ALARM GROUP BY SEVERITY HAVING count(*)>2', 4);
  },

  counterexamples: [],
};
