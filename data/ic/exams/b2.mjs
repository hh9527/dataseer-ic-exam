export default {
  id: 'B2',
  questionCount: 4,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { alarm, metric, network, recent, end, day } = sql;
    w.add('B2-001', 'SELECT id FROM EntNetworkElementView');
    for (const table of ['PhysicalServerView', 'HuaweiStorageDevice', 'EntCollaborationElement']) {
      w.extra('B2-001', `SELECT id FROM ${table}`);
    }
    w.extra('B2-001', "SELECT id FROM EntPonElement WHERE classification IN ('ne.category.olt', 'ne.category.pon.onu')");
    w.add('B2-002', alarm('PhysicalServerView', "a.ALARMNAME='OS用户SSH免密指纹文件内容格式错误告警'", `a.OCCURUTC >= ${end - 93 * day} AND a.OCCURUTC < ${end}`));
    w.add('B2-003', metric('DeviceOnlineKPI', network, "d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州高新园区') AND d.ipAddress LIKE '10.%'", recent(30)), 2);
    w.add('B2-004', metric('NetworkDeviceKPI', network, '1', recent(1)), 3);
  },

  counterexamples: [],
};
