const c7 = n => `C7-${String(n).padStart(3, '0')}`;

export default {
  id: 'C7',
  questionCount: 32,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;
    const companyId = shared.company.REL_TENANT_ID;

    // 1. 在非公司租户下增量新增层级嵌套站点（不扰动公司站点分布）
    const parentSite = builder.addSite('parent', { TENANT_ID: otherTenantId, NAME: 'C7-父站点', ALIAS: 'C7-父站点' });
    builder.addSite('child', {
      TENANT_ID: otherTenantId,
      NAME: 'C7-子站点',
      ALIAS: 'C7-子站点',
      REF_PARENT_SUBNET: parentSite.SITE_ID,
    });

    // 2. 同名跨域（C7-015）与跨族链路端点（C7-023）
    const edgeRouter = builder.addDevice('EntNetworkElementView', 'edge-gw-net', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-边缘网关-01',
      classification: 'ne.category.router',
      typeId: 'Router',
      unifiedStatus: '0',
    });
    builder.addDevice('PhysicalServerView', 'edge-gw-srv', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-边缘网关-01',
      unifiedStatus: '0',
    });

    // 3. 非唯一键终端（C7-016）
    builder.addTerminal(shared.core, 'backup-term-01', {
      name: 'C7-备用终端-01',
      mac: '9E-CB-73-34-64-25',
    });

    // 4. PON sn/esn 析取定位（C7-011）
    const olt = builder.addDevice('EntPonElement', 'olt-02', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-光接入-02',
      alias: 'C7-光接入-02',
      classification: 'ne.category.olt',
      sn: 'C7-OLT-0001',
      esn: 'C7-OLT-ESN-0001',
      productName: 'MA5600',
      unifiedStatus: '0',
    });
    builder.addDevice('EntPonElement', 'onu-01', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-ONU-01',
      alias: 'C7-ONU-01',
      classification: 'ne.category.pon.onu',
      parentOltResId: olt.id,
      sn: 'C7-ONU-0001',
      esn: 'C7-ONU-ESN-0001',
      productName: 'HG8145V5',
      unifiedStatus: '0',
    });

    // 5. 宿主状态下推（C7-001/002）：离线服务器 + 电源 + 硬盘
    const offSrv = builder.addDevice('PhysicalServerView', 'offline-srv-01', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-离线计算-01',
      unifiedStatus: '1',
    });
    builder.addComponent('PhysicalServerPSU', offSrv, 'offline-psu-01', { name: 'C7-离线电源-01' });
    builder.addComponent('PhysicalServerDisk', offSrv, 'offline-disk-01', { name: 'C7-离线盘-01' });

    // 6. 部件→宿主反向（C7-002/003）与跨族链路（C7-023）
    const fanStore1 = builder.addDevice('HuaweiStorageDevice', 'fan-store-01', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-风扇存储-01',
      unifiedStatus: '1',
    });
    builder.addComponent('SYS_Fan', fanStore1, 'fan-01', { name: 'C7-停转风扇-01', runningStatus: '3' });
    builder.addComponent('SYS_StorageDisk', fanStore1, 'disk-01', { name: 'C7-存储盘-01' });

    const fanStore2 = builder.addDevice('HuaweiStorageDevice', 'fan-store-02', {
      tenantId: otherTenantId,
      projectId: parentSite.SITE_ID,
      name: 'C7-风扇存储-02',
      unifiedStatus: '0',
    });
    builder.addComponent('SYS_Fan', fanStore2, 'fan-02', { name: 'C7-停转风扇-02', runningStatus: '3' });

    builder.addLink(fanStore2, edgeRouter, 'storage-net-01', {
      name: 'C7-存储互联链路-01',
      alias: 'C7-存储互联链路-01',
      linkStatus: 0,
    });

    // 7. 刻意构造多归属冲突（C7-031）并显式登记允许异常白名单
    const conflict = builder.addDevice('EntNetworkElementView', 'conflict-01', {
      tenantId: companyId,
      projectId: parentSite.SITE_ID,
      refParentSubnet: parentSite.SITE_ID,
      name: 'C7-归属冲突-01',
      unifiedStatus: '0',
    });
    builder.allowAnomaly('tenant-site-mismatch', conflict, {
      table: 'EntNetworkElementView',
      pinnedFields: ['tenantId', 'projectId', 'refParentSubnet'],
      reason: 'C7-031 intentional direct-tenant vs site-tenant conflict',
    });
  },

  registerWitnesses(w, sql) {
    const { resources, component, network, hq, company } = sql;
    const swB = "b.classification IN ('LSW','ne.category.switch')";

    // A 状态沿关系传播（001–008）
    w.add(c7(1), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', 'd.unifiedStatus IN (1,3)'), 2);
    w.add(c7(2), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', 'd.unifiedStatus IN (1,3)'), 2);
    w.extra(c7(2), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', "d.unifiedStatus IN ('1','3')"), 2);
    w.add(c7(3), "SELECT DISTINCT d.id FROM SYS_Fan c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE c.runningStatus='3'", 2);
    w.add(c7(4), `SELECT c.id FROM SYS_Fan c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE ${hq} AND d.unifiedStatus IN ('1','3')`);
    w.add(c7(5), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', "d.unifiedStatus='0' AND c.unifiedHealthStatus NOT IN (0,1)"));
    w.add(c7(6), "SELECT DISTINCT o.id FROM EntPonElement u JOIN EntPonElement o ON u.parentOltResId=o.id WHERE u.classification='ne.category.pon.onu' AND u.unifiedStatus IN ('1','3') AND o.classification='ne.category.olt'", 5);
    w.add(c7(7), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', `${hq} AND d.unifiedStatus='0' AND c.ratedPower>800`));
    w.add(c7(8), `SELECT d.id FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE t.name='生产终端-01' AND d.unifiedStatus IN ('1','3')`);

    // B 多身份与析取定位（009–016）
    w.add(c7(9), resources('EntPonElement', "(d.classification='ne.category.olt' AND d.productName='MA5800') OR (d.classification='ne.category.pon.onu' AND d.productName='HG8245H')"), 10);
    w.add(c7(10), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM EnterprisePhysicalLink l JOIN ${network} x ON l.aNeResId=x.id OR l.zNeResId=x.id WHERE x.name='Core-SW-01' AND (l.aNeResId=d.id OR l.zNeResId=d.id) AND d.id<>x.id) OR EXISTS (SELECT 1 FROM EnterpriseOpticalModule m WHERE m.neResId=d.id AND m.vendorName='华为')`, 3);
    w.extra(c7(10), `SELECT DISTINCT d.id FROM EnterpriseOpticalModule m JOIN ${network} d ON m.neResId=d.id WHERE m.vendorName='华为'`, 2);
    w.add(c7(11), resources('EntPonElement', "d.sn='C7-OLT-0001' OR d.esn='C7-ONU-ESN-0001'"), 2);
    w.extra(c7(11), resources('EntPonElement', "d.sn='C7-OLT-0001'"));
    w.extra(c7(11), resources('EntPonElement', "d.esn='C7-ONU-ESN-0001'"));
    w.add(c7(12), "SELECT c.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE d.name='江州计算-01'");
    w.extra(c7(12), "SELECT id FROM PhysicalServerView WHERE name='江州计算-01' AND sn<>id AND sn<>name");
    w.add(c7(13), `SELECT d.id FROM EnterpriseOpticalModule m JOIN ${network} d ON m.neResId=d.id WHERE m.vendorName='华为' UNION SELECT d.id FROM PhysicalServerOpticalModule m JOIN PhysicalServerView d ON m.neResId=d.oriResId WHERE m.vendorName='华为'`, 3);
    w.add(c7(14), resources(network, "d.ipAddress='10.136.253.11' OR d.mac='9E-CB-73-34-64-26'"), 2);
    w.extra(c7(14), `SELECT a.id FROM ${network} a JOIN ${network} b ON a.ipAddress='10.136.253.11' AND b.mac='9E-CB-73-34-64-26' WHERE a.id<>b.id`);
    w.add(c7(15), `SELECT id FROM ${network} WHERE name='C7-边缘网关-01' UNION ALL SELECT id FROM PhysicalServerView WHERE name='C7-边缘网关-01'`, 2);
    w.add(c7(16), resources('EntTerminalElement', "d.mac='9E-CB-73-34-64-25'"), 2);

    // C 关系方向与多跳（017–024）
    w.add(c7(17), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON l.aNeResId=d.id WHERE d.name='Core-SW-01'`, 2);
    w.extra(c7(17), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON l.zNeResId=d.id WHERE d.name='Core-SW-01'`);
    w.add(c7(18), `SELECT DISTINCT s.SITE_ID FROM EnterprisePhysicalLink l JOIN ${network} a ON l.aNeResId=a.id JOIN PhysicalServerView d ON l.zNeResId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE a.name='Core-SW-01'`);
    w.add(c7(19), `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id UNION ALL SELECT t.resId FROM EntTerminalElement t JOIN EntPonElement p ON t.accessDeviceId=p.id`, 10);
    w.extra(c7(19), `SELECT t.resId FROM EntTerminalElement t JOIN EntPonElement p ON t.accessDeviceId=p.id`);
    w.add(c7(20), "SELECT o.id FROM EntPonElement o JOIN EntPonElement u ON u.parentOltResId=o.id WHERE o.classification='ne.category.olt' AND u.classification='ne.category.pon.onu' GROUP BY o.id HAVING count(*)>1", 5);
    w.add(c7(21), `SELECT b.id FROM ${network} a JOIN ${network} b ON a.projectId=b.projectId WHERE a.name='Core-SW-01' AND b.id<>a.id AND ${swB}`);
    w.add(c7(22), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM EnterpriseNetworkLTP p WHERE p.refParentNE=d.id AND p.operState='inactive')`, 5);
    w.extra(c7(22), `SELECT d.id FROM ${network} d JOIN EnterpriseNetworkLTP p ON p.refParentNE=d.id WHERE p.operState='inactive' GROUP BY d.id HAVING count(*)>1`);
    w.add(c7(23), `SELECT l.id FROM EnterprisePhysicalLink l JOIN HuaweiStorageDevice d ON l.aNeResId=d.id OR l.zNeResId=d.id`);
    w.add(c7(24), "SELECT u.id FROM EntPonElement u JOIN EntPonElement o ON u.parentOltResId=o.id WHERE u.classification='ne.category.pon.onu' AND o.classification='ne.category.olt'", 50);
    w.extra(c7(24), resources('EntPonElement', "d.classification='ne.category.pon.onu'"), 50);

    // D 归属与层级推理（025–032）
    w.add(c7(25), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司'`, 5);
    w.extra(c7(25), resources(network, company), 5);
    w.extra(c7(25), "SELECT s.SITE_ID FROM V_SITE s JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司'", 2);
    w.add(c7(26), "SELECT t.REL_TENANT_ID FROM HuaweiStorageDevice d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE d.name='存储阵列-01'");
    w.extra(c7(26), "SELECT s.SITE_ID FROM HuaweiStorageDevice d JOIN V_SITE s ON d.parentResId=s.SITE_ID WHERE d.name='存储阵列-01'");
    w.add(c7(27), `SELECT projectId FROM (SELECT d.projectId FROM PhysicalServerView d WHERE ${company} UNION SELECT d.projectId FROM HuaweiStorageDevice d WHERE ${company})`, 2);
    w.add(c7(28), "SELECT a.SITE_ID FROM V_SITE a JOIN V_SITE b ON a.REF_PARENT_SUBNET=b.SITE_ID WHERE a.NAME='C7-子站点' AND b.NAME='C7-父站点'");
    w.extra(c7(28), "SELECT a.SITE_ID FROM V_SITE a JOIN V_SITE b ON a.TENANT_ID=b.TENANT_ID WHERE a.NAME='江州智造园区东区' AND b.NAME='江州智造园区' AND a.SITE_ID<>b.SITE_ID");
    w.add(c7(29), `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id JOIN V_SITE s ON t.projectId=s.SITE_ID JOIN V_SITE s2 ON d.projectId=s2.SITE_ID WHERE t.name='生产终端-01' AND s.SITE_ID=s2.SITE_ID`);
    w.add(c7(30), 'SELECT SITE_ID FROM V_SITE WHERE REF_PARENT_SUBNET NOT IN (SELECT SITE_ID FROM V_SITE)', 10);
    w.add(c7(31), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE d.name='C7-归属冲突-01' AND d.tenantId<>s.TENANT_ID`, 1, '归属冲突须如实报告两条归属路径不一致，允许澄清采用哪条口径');
    w.add(c7(32), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司' AND s.NAME='江州总部' AND d.ipAddress LIKE '10.136.253.%'`, 2);
  },

  counterexamples: [
    { questionId: c7(1), checkIndex: 0, sql: "UPDATE PhysicalServerPSU SET parentResId='x' WHERE parentResId IN (SELECT oriResId FROM PhysicalServerView WHERE unifiedStatus IN (1,3))", sharedFixture: false },
    { questionId: c7(11), checkIndex: 2, sql: "UPDATE EntPonElement SET esn='moved' WHERE esn='C7-ONU-ESN-0001'", sharedFixture: false },
    { questionId: c7(16), checkIndex: 0, sql: "UPDATE EntTerminalElement SET mac='02:00:00:00:99:99' WHERE name='C7-备用终端-01'", sharedFixture: false },
    { questionId: c7(23), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET aNeResId='x', zNeResId='y' WHERE name='C7-存储互联链路-01'", sharedFixture: false },
    { questionId: c7(28), checkIndex: 0, sql: "UPDATE V_SITE SET REF_PARENT_SUBNET='dangling' WHERE NAME='C7-子站点'", sharedFixture: false },
    { questionId: c7(31), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET tenantId=(SELECT TENANT_ID FROM V_SITE WHERE SITE_ID=projectId) WHERE name='C7-归属冲突-01'", sharedFixture: false },
  ],
};
