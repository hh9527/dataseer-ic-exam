const c4 = n => `C4-${String(n).padStart(3, '0')}`;

export default {
  id: 'C4',
  questionCount: 54,
  dependsOn: ['shared-baseline'],

  registerWitnesses(w, sql) {
    const { resources, network, ap, hq, company, window, recent, lastDay, end, sqlTime } = sql;
    const c4TodayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
    const c4Today = `k.ts >= ${sqlTime(c4TodayStart)} AND k.ts < ${sqlTime(end)}`;
    const c4OltNamed = "d.name='光接入设备-01'";
    const c4StorageArr = "d.deviceType='storage'";

    // 指标查询（阈值/最新值）C4-001~015
    w.add(c4(1), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts >= ${sqlTime(end - 90 * 60000)} AND k.ts < ${sqlTime(end)}`, 3);
    w.add(c4(2), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower>800 AND ${recent(7)}`, 3);
    w.extra(c4(2), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower<=800 AND ${recent(7)}`, 3);
    w.add(c4(3), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifOutBandRate>0.2 AND ${c4Today}`, end === c4TodayStart ? 0 : 5, '带宽利用率为百分数量纲，0.2% 对应 0.2；语料分数约定 0.002 不适用');
    w.add(c4(4), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower<-20 AND ${lastDay}`, 3);
    w.extra(c4(4), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower>=-20 AND ${lastDay}`, 3);
    w.add(c4(5), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.ifInBandRate>50 AND ${lastDay}`, 3);
    w.extra(c4(5), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.ifInBandRate<=50 AND ${lastDay}`, 3);
    w.add(c4(6), `SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.productName='MA5800' AND k.memUsage>65 AND ${recent(3)}`, 2);
    w.extra(c4(6), `SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.productName='MA5800' AND k.memUsage<=65 AND ${recent(3)}`, 2);
    w.add(c4(7), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE ${hq} AND k.cpuUsage>75 AND ${lastDay}`, 1);
    w.extra(c4(7), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE ${hq} AND k.cpuUsage<=75 AND ${lastDay}`, 1);
    w.add(c4(8), `SELECT k.resId FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE ${hq} AND d.classification='ne.category.olt' AND d.productName='MA5800' AND k.nePingRespTime>0 AND ${recent(7)}`, 5);
    w.add(c4(9), `SELECT DISTINCT c.id FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND k.memUsage>60 AND ${lastDay}`, 1);
    w.extra(c4(9), `SELECT DISTINCT c.id FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND k.memUsage<=60 AND ${lastDay}`, 1);
    w.add(c4(10), `SELECT DISTINCT d.id FROM NetworkAPKPI k JOIN ${network} d ON k.resId=d.id WHERE ${ap} AND ${lastDay} GROUP BY d.id HAVING AVG(k.hwApEthportDownRate)>50000`, 1);
    w.extra(c4(10), `SELECT DISTINCT d.id FROM NetworkAPKPI k JOIN ${network} d ON k.resId=d.id WHERE ${ap} AND ${lastDay} GROUP BY d.id HAVING AVG(k.hwApEthportDownRate)<=50000`, 1);
    w.add(c4(11), `SELECT DISTINCT d.id FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE ${c4StorageArr} AND k.cpuusage>80 AND ${lastDay}`, 2);
    w.extra(c4(11), `SELECT DISTINCT d.id FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE ${c4StorageArr} AND k.cpuusage<=80 AND ${lastDay}`, 2);
    w.add(c4(12), `SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE k.utility>80 AND ${lastDay}`, 2);
    w.extra(c4(12), `SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE k.utility<=80 AND ${lastDay}`, 2);
    w.add(c4(13), `SELECT DISTINCT k.resId FROM PonDevicePonPortKPI k JOIN EntPonElement d ON k.parentId=d.id WHERE d.classification='ne.category.olt' AND k.hwOpticsTemperature>40 AND ${lastDay}`, 3);
    w.extra(c4(13), `SELECT DISTINCT k.resId FROM PonDevicePonPortKPI k JOIN EntPonElement d ON k.parentId=d.id WHERE d.classification='ne.category.olt' AND k.hwOpticsTemperature<=40 AND ${lastDay}`, 3);
    w.add(c4(14), `SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${ap} AND ${lastDay} GROUP BY k.parentId,k.radioName HAVING AVG(k.hwRadioChUtilizationRate)>50`, 2, '信道利用率为百分数');
    w.extra(c4(14), `SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${ap} AND ${lastDay} GROUP BY k.parentId,k.radioName HAVING AVG(k.hwRadioChUtilizationRate)<=50`, 2);
    w.add(c4(15), `SELECT DISTINCT d.id FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id WHERE k.onlineRate<100 AND ${lastDay}`, 2);
    w.extra(c4(15), `SELECT DISTINCT d.id FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id WHERE k.onlineRate=100 AND ${lastDay}`, 3);

    // 数量/聚合统计 C4-016~030
    w.add(c4(16), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE k.cpuUsage>70 AND ${lastDay}`, 3);
    w.add(c4(17), "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.operState='inactive'", 3);
    w.add(c4(18), `SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${network} d ON p.refParentNE=d.id WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME IN ('江州总部','江州智造园区')) AND p.operState='inactive'`, 2);
    w.add(c4(19), 'SELECT mediaType FROM PhysicalServerDisk GROUP BY mediaType', 3);
    w.add(c4(20), resources('HuaweiStorageDevice', `${company} AND ${c4StorageArr}`), 3);
    w.extra(c4(20), `SELECT SUM(d.totalCapacity) s FROM HuaweiStorageDevice d WHERE ${company} AND ${c4StorageArr} HAVING SUM(d.totalCapacity)>0`);
    const c4Union = `SELECT d.id,d.projectId,d.tenantId FROM ${network} d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM PhysicalServerView d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM HuaweiStorageDevice d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM EntPonElement d`;
    w.add(c4(21), `SELECT projectId FROM (${c4Union}) GROUP BY projectId`, 10);
    w.add(c4(22), "SELECT u.id FROM EntPonElement o JOIN EntPonElement u ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND u.classification='ne.category.pon.onu'", 3);
    w.add(c4(23), "SELECT DISTINCT d.id FROM PhysicalServerMemory m JOIN PhysicalServerView d ON m.parentResId=d.oriResId WHERE m.type='DDR5'", 5);
    w.add(c4(24), 'SELECT vendorName FROM EnterpriseOpticalModule GROUP BY vendorName', 3);
    w.add(c4(25), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`, 50);
    w.add(c4(26), resources(network, "d.unifiedStatus IN ('1','3')"), 3);
    w.extra(c4(26), resources(network, "d.unifiedStatus='0'"), 10);
    w.add(c4(27), "SELECT classification FROM PhysicalServerView WHERE classification IN ('ne.category.server.rack','ne.category.server.blade') GROUP BY classification", 2);
    w.add(c4(28), `SELECT DISTINCT d.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE ${hq} AND c.capacity>1024`, 1, '磁盘容量单位未声明，>1T 解释为 1024GB；允许澄清或明确口径');
    w.extra(c4(28), `SELECT DISTINCT d.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE ${hq} AND c.capacity<=1024`, 1);
    w.add(c4(29), `SELECT id FROM (${c4Union}) d WHERE ${company}`, 30);
    w.add(c4(30), 'SELECT subClassName FROM HuaweiStorageDevice GROUP BY subClassName', 3);

    // TOP-N/极值 C4-031~040
    w.add(c4(31), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifOutBandRate>50 AND ${lastDay}`, 5);
    w.add(c4(32), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND k.ifHCInOctetsSpeed>100000 AND ${lastDay}`, 5);
    w.add(c4(33), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower>500 AND ${recent(7)}`, 5);
    w.add(c4(34), resources('HuaweiStorageDevice', `${c4StorageArr} AND d.unUsedCapacity>0`), 5);
    w.add(c4(35), `SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND k.cpuUsage>50 AND ${lastDay}`, 3);
    w.add(c4(36), `SELECT k.resId FROM NetworkAPKPI k WHERE k.hwAPUpPortPER>1 AND ${lastDay}`, 1);
    w.extra(c4(36), `SELECT k.resId FROM NetworkAPKPI k WHERE k.hwAPUpPortPER<0.5 AND ${lastDay}`, 5);
    w.add(c4(37), `SELECT k.resId FROM StorageHardDriveKPI k WHERE k.utility>70 AND ${lastDay}`, 3);
    w.add(c4(38), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE d.name='Core-SW-01' AND ${c4Today}`, end === c4TodayStart ? 0 : 3);
    w.add(c4(39), `SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.peakPower>1000 AND ${recent(7)}`, 3);
    w.add(c4(40), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND k.memUsage>60 AND ${lastDay}`, 3);

    // 趋势 C4-041~050
    w.add(c4(41), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${lastDay}`, 20);
    w.add(c4(42), `SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id WHERE d.name='Core-SW-01' AND p.name='GigabitEthernet0/0/1' AND ${lastDay}`, 20);
    w.add(c4(43), `SELECT k.ts FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE d.name='江州计算-01' AND ${recent(7)}`, 100);
    w.add(c4(44), `SELECT k.ts FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE d.name='存储阵列-01' AND ${lastDay}`, 20);
    w.add(c4(45), `SELECT k.ts FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE d.name='Core-SW-01' AND ${lastDay}`, 20);
    w.add(c4(46), `SELECT k.ts FROM PonDeviceOnuKPI k JOIN EntPonElement u ON k.resId=u.id JOIN EntPonElement o ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND ${recent(3)}`, 50);
    w.add(c4(47), `SELECT k.ts FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ap} AND ${lastDay}`, 20);
    w.add(c4(48), `SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND d.unifiedStatus='0' AND ${lastDay}`, 50);
    w.add(c4(49), `SELECT k.ts FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE ${c4OltNamed} AND ${recent(3)}`, 50);
    w.add(c4(50), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`, 50);
    // 051–052 由 C1 退役重生：发送方向速率趋势、发射功率阈值
    w.add(c4(51), `SELECT DISTINCT k.parentId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${lastDay}`, 2);
    w.extra(c4(51), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND k.ifHCOutOctetsSpeed>0 AND ${lastDay}`, 5);
    w.add(c4(52), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsTxPower<2 AND ${lastDay}`, 1);
    w.extra(c4(52), `SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsTxPower>=2 AND ${lastDay}`, 1);
    // 053–054 缺口补充：窗口聚合升序 BottomN、单主体双 KPI 最新值并列投影
    w.add(c4(53), `SELECT DISTINCT d.id FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id WHERE k.onlineRate<100 AND ${lastDay}`, 3);
    w.add(c4(54), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts >= ${sqlTime(end - 90 * 60000)} AND k.ts < ${sqlTime(end)} AND k.cpuUsage>0 AND k.memUsage>0`, 1);
  },

  counterexamples: [
    { questionId: 'C4-001', checkIndex: 0, sql: anchor => `DELETE FROM NetworkDeviceKPI WHERE resId=(SELECT id FROM EntNetworkElementView WHERE name='Core-SW-01') AND ts>='${new Date(Date.parse(anchor) - 90 * 60000).toISOString()}'`, sharedFixture: true },
    { questionId: 'C4-019', checkIndex: 0, sql: "UPDATE PhysicalServerDisk SET mediaType='HDD'", sharedFixture: true },
    { questionId: 'C4-004', checkIndex: 0, sql: 'UPDATE PonDeviceOnuKPI SET onuHwOpticsRxPower=-10', sharedFixture: true },
    { questionId: 'C4-022', checkIndex: 0, sql: "UPDATE EntPonElement SET parentOltResId='' WHERE parentOltResId=(SELECT id FROM EntPonElement WHERE name='光接入设备-01')", sharedFixture: true },
  ],
};
