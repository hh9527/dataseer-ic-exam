const c3 = n => `C3-${String(n).padStart(3, '0')}`;

export default {
  id: 'C3',
  questionCount: 33,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { resources, component, network, ap, hq, company, recent, lastDay, end, day } = sql;

    // 子部件清单/状态（12）
    w.add(c3(1), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', company));
    w.extra(c3(1), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', company));
    w.add(c3(2), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', hq));
    w.extra(c3(2), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', hq));
    w.add(c3(3), `SELECT c.role FROM SYS_Controller c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE ${company} GROUP BY c.role`, 3);
    w.add(c3(4), component('SYS_BackupPower', 'HuaweiStorageDevice', 'id', `${company} AND c.healthStatus IN ('2','3','12')`));
    w.add(c3(5), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', `${company} AND c.mediaType IN ('HDD','SMR')`));
    w.extra(c3(5), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', `${company} AND c.diskType IN ('NL_SAS','sas_disk','sata_disk')`));
    w.extra(c3(5), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', `${company} AND c.diskType IN ('m2_disk','ssd_disk','ssd_card')`));
    const serverDisks = 'FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId';
    w.add(c3(6), `SELECT DISTINCT d.id, d.name, d.ipAddress ${serverDisks} WHERE c.unifiedHealthStatus NOT IN (0,1)`, 2);
    w.extra(c3(6), `SELECT DISTINCT d.id, d.name, d.ipAddress ${serverDisks} WHERE c.unifiedHealthStatus=0 OR c.unifiedHealthStatus IS NULL`);
    w.add(c3(7), component('PhysicalServerMemory', 'PhysicalServerView', 'oriResId', hq), 4);
    w.add(c3(8), resources('PhysicalServerProcessor', 'd.frequency=-1'));
    w.extra(c3(8), resources('PhysicalServerProcessor', 'd.frequency IS NULL'));
    w.add(c3(9), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', company));
    w.extra(c3(9), component('SYS_PowerSupply', 'HuaweiStorageDevice', 'id', company));
    w.add(c3(10), component('SYS_Fan', 'HuaweiStorageDevice', 'id', `${company} AND c.type='定速风扇'`));
    w.extra(c3(10), component('SYS_Fan', 'HuaweiStorageDevice', 'id', `${company} AND c.type='定速风扇' AND c.runningStatus='1'`));
    w.add(c3(11), `SELECT DISTINCT d.id FROM EnterpriseOpticalModule c JOIN ${network} d ON c.neResId=d.id WHERE c.vendorName='华为'`, 2);
    w.add(c3(12), `SELECT c.id FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id JOIN EnterpriseFrame f ON c.frameNativeId=f.frameDn WHERE d.name='Core-SW-01'`);

    // 子部件指标（8）
    w.add(c3(13), `SELECT DISTINCT substr(k.ts,1,10) FROM NetworkDeviceBoardKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${recent(7)}`, 7);
    w.add(c3(14), `SELECT DISTINCT k.resId FROM NetworkDeviceBoardKPI k WHERE k.hwEntityTemperature>45 AND ${recent(3)}`);
    w.add(c3(15), `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifInBandRate>0.2 AND ${lastDay}`, 10, '保留 0.2% 量纲瑕疵：ifInBandRate 为百分数，阈值 0.2 而非 0.002；允许澄清或明确口径');
    w.add(c3(16), `SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP l ON k.resId=l.id JOIN ${network} d ON l.refParentNE=d.id WHERE d.name='Core-SW-01' AND l.name='GigabitEthernet0/0/1' AND ${recent(7)}`, 24);
    w.add(c3(17), `SELECT k.resId FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND ${lastDay} GROUP BY k.resId HAVING AVG(k.onuHwOpticsRxPower)<-20`, 3);
    w.add(c3(18), `SELECT DISTINCT k.parentId FROM PonDevicePonPortKPI k WHERE k.hwOpticsTemperature>20 AND ${recent(3)}`, 1, '保留错别字「查寻」，按查询处理；双源 PON 口与 ONU 光模块温度');
    w.extra(c3(18), `SELECT DISTINCT k.resId FROM PonDeviceOnuKPI k WHERE k.onuhwOpticsTemperature>20 AND ${recent(3)}`);
    w.add(c3(19), `SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE ${recent(3)}`, 5);
    w.add(c3(20), `SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ap} AND ${lastDay}`, 2);

    // 链路关系（6）
    w.add(c3(21), 'SELECT x FROM (SELECT aNeResId x FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4) UNION SELECT zNeResId FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4))', 4);
    const linkDeviceFamilies = '(SELECT id,projectId FROM EntNetworkElementView UNION ALL SELECT id,projectId FROM PhysicalServerView UNION ALL SELECT id,projectId FROM HuaweiStorageDevice UNION ALL SELECT id,projectId FROM EntPonElement UNION ALL SELECT id,projectId FROM FCSwitchDevice)';
    w.add(c3(22), `SELECT DISTINCT s.NAME FROM (SELECT aNeResId x FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4) UNION SELECT zNeResId FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4)) e JOIN ${linkDeviceFamilies} d ON e.x=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID`, 2);
    w.add(c3(23), `SELECT l.id FROM EnterprisePhysicalLink l JOIN EnterpriseNetworkLTP p ON p.id=l.aPortDn OR p.id=l.zPortDn JOIN ${network} d ON p.refParentNE=d.id WHERE d.name='Core-SW-01' AND p.name='GigabitEthernet0/0/1'`);
    w.add(c3(24), resources('EnterprisePhysicalLink', company), 5);
    w.extra(c3(24), resources('EnterprisePhysicalLink', `${company} AND d.linkStatus IN (2,3)`));
    w.add(c3(25), `SELECT l.id FROM EnterprisePhysicalLink l JOIN PhysicalServerView d ON l.aNeResId=d.id OR l.zNeResId=d.id WHERE ${company}`);
    w.add(c3(26), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${linkDeviceFamilies} a ON l.aNeResId=a.id JOIN ${linkDeviceFamilies} z ON l.zNeResId=z.id`, 3, '跨站点链路为零命中：当前场景两端同站点；见证证明两端可回关联，须如实报空');

    // 跨源/多步（4）
    w.add(c3(27), "SELECT c.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE c.capacity IN (SELECT capacity FROM PhysicalServerDisk WHERE parentResId=(SELECT oriResId FROM PhysicalServerView WHERE name='江州计算-01')) AND d.name!='江州计算-01'");
    w.extra(c3(27), "SELECT c.id FROM SYS_StorageDisk c WHERE CAST(c.totalCapacity AS INTEGER) IN (SELECT capacity FROM PhysicalServerDisk WHERE parentResId=(SELECT oriResId FROM PhysicalServerView WHERE name='江州计算-01'))");
    w.add(c3(28), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', `${hq} AND c.capacity>1024`), 1, '保留容量量纲瑕疵：按 GB 解释 1T=1024GB 命中，按 MB 解释零命中；允许澄清或明确口径');
    const healthCounts = (table, owner, key) =>
      `SELECT '${table}' AS source, unifiedHealthStatus, COUNT(*) AS componentCount
       FROM (${component(table, owner, key, company)})
       GROUP BY unifiedHealthStatus`;
    w.add(c3(29), healthCounts('PhysicalServerDisk', 'PhysicalServerView', 'oriResId'));
    w.extra(c3(29), healthCounts('SYS_StorageDisk', 'HuaweiStorageDevice', 'id'));
    w.extra(c3(29), healthCounts('PhysicalServerPSU', 'PhysicalServerView', 'oriResId'));
    w.extra(c3(29), healthCounts('SYS_Fan', 'HuaweiStorageDevice', 'id'));
    w.add(c3(30), `SELECT c.id, d.name AS deviceName, c.name AS controllerName, c.healthStatus
       FROM SYS_Controller c JOIN HuaweiStorageDevice d ON c.parentResId=d.id
       WHERE EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE a.MEDN=d.id AND a.SEVERITY=1 AND a.OCCURUTC>=${end - day} AND a.OCCURUTC<${end})`, 2);
    // 031–033 由 C1 退役重生：链路 grain 计数、双端点交集、存储端口投影
    w.add(c3(31), 'SELECT id FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3)', 2);
    w.add(c3(32), "SELECT * FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3) AND ((aNeName='Core-SW-01' AND zNeName='Acc-SW-01') OR (zNeName='Core-SW-01' AND aNeName='Acc-SW-01'))");
    w.add(c3(33), component('SYS_StoragePort', 'HuaweiStorageDevice', 'id', hq));
  },

  counterexamples: [
    { questionId: 'C3-032', checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET linkStatus=0 WHERE (aNeName='Core-SW-01' AND zNeName='Acc-SW-01') OR (zNeName='Core-SW-01' AND aNeName='Acc-SW-01')", sharedFixture: true },
    { questionId: 'C3-002', checkIndex: 1, sql: "UPDATE SYS_StorageDisk SET parentResId='x' WHERE parentResId IN (SELECT id FROM HuaweiStorageDevice WHERE projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部'))", sharedFixture: true },
    { questionId: 'C3-017', checkIndex: 0, sql: 'UPDATE PonDeviceOnuKPI SET onuHwOpticsRxPower=0', sharedFixture: true },
    { questionId: 'C3-021', checkIndex: 0, sql: 'UPDATE EnterprisePhysicalLink SET linkStatus=0 WHERE linkStatus IN (2,3,4)', sharedFixture: true },
    { questionId: 'C3-027', checkIndex: 1, sql: "UPDATE SYS_StorageDisk SET totalCapacity='placeholder'", sharedFixture: true },
    { questionId: 'C3-030', checkIndex: 0, sql: anchor => `UPDATE T_CURRENT_ALARM SET SEVERITY=3 WHERE SEVERITY=1 AND MEDN IN (SELECT id FROM HuaweiStorageDevice) AND OCCURUTC>=${Date.parse(anchor) - 86400000} AND OCCURUTC<${Date.parse(anchor)}`, sharedFixture: true },
    { questionId: 'C3-015', checkIndex: 0, sql: 'UPDATE NetworkDeviceInterfaceKPI SET ifInBandRate=0', sharedFixture: true },
  ],
};
