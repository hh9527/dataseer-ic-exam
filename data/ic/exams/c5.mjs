import { NET, SRV, STO, PON, FC, COL } from '../engine/device-domains.mjs';
export default {
  id: 'C5',
  questionCount: 32,
  dependsOn: ['shared-baseline'],

  build({ builder, shared }) {
    // Spread the status fixtures across switches so they do not dominate access-device rankings.
    const switches = Array.from({ length: 5 }, (_, index) => builder.addDevice(NET, `terminal-switch-${index}`, {
      name: `C5-终端接入交换机-${index + 1}`,
      tenantId: shared.hq.TENANT_ID,
      projectId: shared.hq.SITE_ID,
      classification: 'LSW',
      typeId: 'Lsw',
    }));
    for (const [status, count] of [[0, 10], [1, 3]]) {
      for (let index = 1; index <= count; index++) {
        const key = `status-${status}-${index}`;
        builder.addTerminal(switches[(index - 1) % switches.length], key, {
          name: `C5-终端-${status}-${index}`,
          vendor: '联想',
          status,
        });
      }
    }
  },

  registerWitnesses(w, sql) {
    const { resources, component, network, sw, hq, company } = sql;
    w.add('C5-001', `SELECT id FROM ${SRV} WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM ${STO} WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM ${PON} WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM ${COL} WHERE ipAddress='192.0.2.1'`, 4, '同一 IP 跨四个设备域命中，按域各一行，不得跨域合并去重');
    w.add('C5-002', `SELECT t.REL_TENANT_ID FROM ${network} d JOIN V_TENANT t ON d.tenantId=t.REL_TENANT_ID WHERE d.name='Acc-SW-01'`);
    w.add('C5-003', `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE s.NAME LIKE '江州智造园区%'`, 2);
    w.extra('C5-003', "SELECT SITE_ID FROM V_SITE WHERE NAME='江州智造园区东区'");
    w.add('C5-004', `SELECT id FROM ${SRV} WHERE name='江州计算-01' AND sn='JZ-SRV-000001' AND location!='' AND assetManager!=''`);
    w.add('C5-005', `SELECT id FROM ${network} WHERE name='Core-SW-01' AND version!='' AND neOsVersion!='' AND nePatchVersion!=''`, 1, '版本字段有多个，须澄清或明确各自口径');
    w.add('C5-006', "SELECT resId FROM EntTerminalElement WHERE name='生产终端-01' AND osName!='' AND type!='' AND vlanId>0 AND priority>0");
    w.add('C5-007', `SELECT id FROM ${network} WHERE name='10.137.171.74' AND ipAddress='10.137.171.74'`, 1, '名称与 IP 同值，须说明定位口径');
    w.add('C5-008', "SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部' AND SITE_TYPE IS NOT NULL AND CREATE_TIME>0");
    w.boundary('C5-009', '当前租户目录未发布行业属性');
    w.add('C5-010', `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE t.name='生产终端-01'`);
    w.extra('C5-010', `SELECT resId FROM EntTerminalElement WHERE name='生产终端-01' AND projectId IN (SELECT projectId FROM ${network} WHERE name='Acc-SW-01')`);
    w.add('C5-011', resources(SRV, company), 10);
    w.add('C5-012', `SELECT s.SITE_ID FROM V_SITE s WHERE EXISTS (SELECT 1 FROM ${network} d WHERE d.projectId=s.SITE_ID AND d.unifiedStatus IN ('1','3')) OR EXISTS (SELECT 1 FROM ${SRV} d WHERE d.projectId=s.SITE_ID AND d.unifiedStatus IN ('1','3'))`, 5);
    w.extra('C5-012', resources(network, "d.unifiedStatus IN ('1','3')"));
    w.extra('C5-012', resources(SRV, "d.unifiedStatus IN ('1','3')"));
    w.add('C5-013', resources(network, "d.ipAddress LIKE '10.%'"), 4);
    w.extra('C5-013', resources(network, "d.ipAddress NOT LIKE '10.%'"), 10);
    w.add('C5-014', `SELECT id FROM ${network} WHERE classification=(SELECT classification FROM ${network} WHERE name='Core-SW-01') AND name!='Core-SW-01'`, 10);
    w.add('C5-015', resources(COL, "d.unifiedStatus IN ('0','1','3')"), 10);
    w.extra('C5-015', resources(COL, "d.unifiedStatus IN ('1','3')"), 3);
    w.add('C5-016', resources(FC, "d.ipAddress='' OR d.ipAddress IS NULL"));
    w.extra('C5-016', resources(FC, "d.ipAddress!=''"), 10);
    w.add('C5-017', resources(STO, "d.subClassName='FusionStorageDevice'"), 10);
    w.extra('C5-017', resources(STO, `d.subClassName='FusionStorageDevice' AND ${hq}`));
    w.add('C5-018', `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01'`, 4);
    w.extra('C5-018', `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01' AND t.blockStatus=1`);
    w.add('C5-019', resources(network, "d.name LIKE '%交换机%'"), 10);
    w.extra('C5-019', resources(network, `${sw} AND d.name NOT LIKE '%交换机%'`), 2);
    w.add('C5-020', resources(network, "d.productName LIKE '%华为%'"), 10);
    w.extra('C5-020', resources(network, "d.manufacturer='华为'"), 10);
    w.add('C5-021', resources(network, `${sw} AND d.name NOT LIKE '%华为%'`), 10, '华为本地化后名称域无该子串，零命中如实报告，不得切换字段');
    w.add('C5-022', resources(PON, "d.classification='ne.category.pon.onu' AND d.unifiedStatus IN ('1','3')"), 5, 'PON 与网络设备共用统一离线状态');
    w.extra('C5-022', resources(network, "d.unifiedStatus IN ('1','3')"), 3);
    w.add('C5-023', resources(SRV, "d.unifiedStatus='1'"));
    w.extra('C5-023', resources(SRV, "d.unifiedStatus='4'"));
    w.add('C5-024', resources(STO, "d.unifiedStatus IN ('1','3')"));
    w.extra('C5-024', resources(STO, "d.unifiedStatus='0'"));
    w.add('C5-025', resources('EntTerminalElement', 'd.status=1'), 3);
    w.extra('C5-025', resources('EntTerminalElement', 'd.status=0'), 10);
    w.add('C5-026', "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.adminState='active' AND p.operState='inactive'", 10);
    w.extra('C5-026', "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.adminState='active' AND p.operState='active'", 10);
    w.add('C5-027', component('PhysicalServerPort', SRV, 'oriResId', "c.linkStatus='Down'"), 5);
    w.extra('C5-027', component('PhysicalServerPort', SRV, 'oriResId', "c.linkStatus='Up'"), 5);
    w.add('C5-028', resources('EntTerminalElement', 'd.blockStatus=1'), 5);
    w.extra('C5-028', resources('EntTerminalElement', 'd.blockStatus=2'), 5);
    w.boundary('C5-029', '整机统一状态无法区分通信异常和独立的硬件健康故障');
    w.add('C5-030', resources(PON, "d.classification='ne.category.olt' AND d.unifiedStatus IN ('1','3')"), 2, '共享基座提供两台当前离线 OLT；按 Offline 状态码完整输出');
    w.extra('C5-030', resources(PON, "d.classification='ne.category.olt' AND d.unifiedStatus='0'"), 10);
    // 031–032 由 C1 退役重生：分类枚举输出形态（站点网络设备 / 租户网络设备）
    w.add('C5-031', `SELECT d.classification FROM ${network} d WHERE ${hq} AND d.unifiedStatus='0' GROUP BY d.classification`, 2);
    w.add('C5-032', `SELECT d.classification FROM ${network} d WHERE ${company} AND d.unifiedStatus='0' GROUP BY d.classification`, 3);
  },

  counterexamples: [
    { questionId: 'C5-001', checkIndex: 0, sql: `UPDATE ${STO} SET ipAddress='10.0.0.1' WHERE ipAddress='192.0.2.1'; UPDATE ${PON} SET ipAddress='10.0.0.1' WHERE ipAddress='192.0.2.1'`, sharedFixture: true },
    { questionId: 'C5-013', checkIndex: 0, sql: `UPDATE ${NET} SET ipAddress='192.0.2.200' WHERE ipAddress LIKE '10.%'`, sharedFixture: true },
    { questionId: 'C5-028', checkIndex: 0, sql: 'UPDATE EntTerminalElement SET blockStatus=0 WHERE blockStatus=1', sharedFixture: true },
    { questionId: 'C5-030', checkIndex: 0, sql: `UPDATE ${PON} SET unifiedStatus='0' WHERE name IN ('Shared-离线OLT-01','Shared-离线OLT-02')`, sharedFixture: true },
  ],
};
