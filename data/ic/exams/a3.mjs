import { STO } from '../engine/device-domains.mjs';
export default {
  id: 'A3',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { metric, network, flash, window, recent, end } = sql;
    const month = new Date(end);
    month.setUTCDate(1);
    month.setUTCHours(0, 0, 0, 0);
    w.add('A3-001', metric('NetworkDeviceKPI', network, "d.name='10.137.171.74'", window(+month, end)));
    w.add('A3-002', `SELECT DISTINCT substr(k.ts,1,13) FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='10.137.171.74' AND ${recent(3)}`, 24);
    w.add('A3-003', metric('StorageDeviceKPI', STO, flash, recent(3)), 3);
    w.add('A3-004', `SELECT DISTINCT s.SITE_ID FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE s.NAME LIKE '江州智造园区%' AND d.classification IN ('AR','ne.category.router') AND ${window(Date.UTC(new Date(end).getUTCFullYear(), 0, 1), end)}`, 2);
  },

  counterexamples: [],
};
