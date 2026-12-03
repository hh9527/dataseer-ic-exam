const day = 86400000;
const c8 = n => `C8-${String(n).padStart(3, '0')}`;

export default {
  id: 'C8',
  questionCount: 49,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, anchorMs } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;

    // 1. 增量新增 C8 专属测试站点（位于非公司租户，完全脱离尾部 id>=0140 背景池与公司站点）
    const site = builder.addSite('predicate-site', {
      TENANT_ID: otherTenantId,
      NAME: 'C8-谓词测试站点',
      ALIAS: 'C8-谓词测试站点',
    });

    // 2. 增量新增 6 台专属交换机（仅后 3 台处于最近 30 天新增窗）
    const exact = builder.addDevice('EntNetworkElementView', 'exact-01', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-精确-01',
      createTime: anchorMs - 60 * day,
      unifiedStatus: '0',
    });
    builder.addDevice('EntNetworkElementView', 'exact-twin', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-精确-01-备',
      createTime: anchorMs - 60 * day,
      unifiedStatus: '4',
    });
    const lower = builder.addDevice('EntNetworkElementView', 'lower-01', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-大小写-01',
      mac: '9e-cb-73-c8-00-01',
      createTime: anchorMs - 5 * day,
      unifiedStatus: '0',
    });
    builder.addDevice('EntNetworkElementView', 'colon-01', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-分隔符-01',
      mac: '9e:cb:73:c8:00:02',
      createTime: anchorMs - 12 * day,
      unifiedStatus: '0',
    });
    builder.addDevice('EntNetworkElementView', 'name-mark-01', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-析取标记-01',
      alias: 'C8-析取-01',
      createTime: anchorMs - 25 * day,
      unifiedStatus: '0',
    });
    builder.addDevice('EntNetworkElementView', 'alias-mark-02', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-别名-02',
      alias: 'C8-析取标记-02',
      createTime: anchorMs - 60 * day,
      unifiedStatus: '0',
    });

    // 3. 增量新增 2 台专属存储阵列（空串 vs NULL MAC，且确保 >60TB 大容量人群跨种子稳定）
    builder.addDevice('HuaweiStorageDevice', 'null-mac-empty', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-空值-01',
      mac: '',
      totalCapacity: 65000000,
      unifiedStatus: '0',
    });
    builder.addDevice('HuaweiStorageDevice', 'null-mac-null', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-空值-02',
      mac: null,
      totalCapacity: 10000000,
      unifiedStatus: '0',
    });

    // 4. 增量新增未知厂商机框（三值逻辑 NULL 人群）
    builder.addComponent('EnterpriseFrame', exact, 'null-vendor-frame', {
      name: 'C8-未知厂商机框-01',
      manufacturer: null,
    });

    // 5. 增量新增相对 anchorMs 的跨日清除告警（昨天 23:50 UTC 发生、今天 00:00+ 清除，根除 D2 与 D5）
    const anchorDate = new Date(anchorMs);
    const todayStart = Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth(), anchorDate.getUTCDate());
    const occurMs = todayStart - 10 * 60000;
    const clearMs = Math.min(todayStart + 10 * 60000, anchorMs - 2000);
    if (clearMs <= todayStart) {
      throw new Error(`C8 cross-day alarm requires anchor UTC time > 00:00:02Z (got ${new Date(anchorMs).toISOString()})`);
    }
    builder.addAlarm(lower, {
      name: 'Route Change',
      severity: 2,
      acked: 1,
      cleared: 1,
      occurOffsetMs: occurMs - anchorMs,
      clearOffsetMs: clearMs - anchorMs,
    });

    // 6. 缺口补充场景（C8-045–049）：双指标合取、时间点钉锚、跨主体点+窗、高精度阈值
    const dualBase = { tenantId: otherTenantId, projectId: site.SITE_ID, classification: 'LSW', typeId: 'Lsw', unifiedStatus: '0', manufacturer: '华为' };
    const dualBoth = builder.addDevice('EntNetworkElementView', 'dual-both', { ...dualBase, name: 'C8-双指标Both-01' });
    // 两项均值都达标，CPU 和内存各自在窗口的不同半段升高。
    const midpoint = anchorMs - 15 * day;
    builder.overrideMetric(dualBoth, 'NetworkDeviceKPI', 'cpuUsage', (_id, t) => t < midpoint ? 50 : 3);
    builder.overrideMetric(dualBoth, 'NetworkDeviceKPI', 'memUsage', (_id, t) => t < midpoint ? 5 : 50);
    const dualCpu = builder.addDevice('EntNetworkElementView', 'dual-cpu', { ...dualBase, name: 'C8-双指标CPU-01' });
    builder.overrideMetric(dualCpu, 'NetworkDeviceKPI', 'cpuUsage', () => 50);
    builder.overrideMetric(dualCpu, 'NetworkDeviceKPI', 'memUsage', () => 5);
    const dualMem = builder.addDevice('EntNetworkElementView', 'dual-mem', { ...dualBase, name: 'C8-双指标Mem-01' });
    builder.overrideMetric(dualMem, 'NetworkDeviceKPI', 'cpuUsage', () => 3);
    builder.overrideMetric(dualMem, 'NetworkDeviceKPI', 'memUsage', () => 50);

    // 时间点钉锚 ONU（绝对 createTime，秒级等值）
    builder.addDevice('EntPonElement', 'time-point-onu', {
      tenantId: otherTenantId,
      projectId: site.SITE_ID,
      name: 'C8-时间点ONU-01',
      classification: 'ne.category.pon.onu',
      parentOltResId: shared.olts[0].id,
      ipAddress: '10.88.0.47',
      createTime: Date.UTC(2024, 5, 15, 16, 0, 0),
      unifiedStatus: '0',
    });

    // 跨主体点锚站点（CREATE_TIME 秒级点）+ 下游设备 KPI 滚动窗
    const anchorSite = builder.addSite('time-anchor', {
      TENANT_ID: otherTenantId,
      NAME: 'C8-时间锚站点',
      ALIAS: 'C8-时间锚站点',
      CREATE_TIME: Date.UTC(2026, 5, 10, 11, 17, 17),
    });
    builder.addDevice('EntNetworkElementView', 'time-anchor-dev', {
      tenantId: otherTenantId,
      projectId: anchorSite.SITE_ID,
      name: 'C8-时间锚设备-01',
      classification: 'LSW',
      typeId: 'Lsw',
      unifiedStatus: '0',
      manufacturer: '华为',
    });

    // 高精度阈值服务器（边界 46.8 >=46.74 / 对照 46.7 <46.74）
    const hp01 = builder.addDevice('PhysicalServerView', 'hp-01', {
      tenantId: otherTenantId, projectId: site.SITE_ID, name: 'C8-高精度-01',
      classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.overrideMetric(hp01, 'ServerDeviceKPI', 'memUsage', () => 46.8);
    const hp02 = builder.addDevice('PhysicalServerView', 'hp-02', {
      tenantId: otherTenantId, projectId: site.SITE_ID, name: 'C8-高精度-02',
      classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.overrideMetric(hp02, 'ServerDeviceKPI', 'memUsage', () => 46.7);
  },

  registerWitnesses(w, sql) {
    const { resources, metric, ports, component, window, recent, lastDay, network, sw, ap, hq, company, end, day: dayMs, sqlTime } = sql;
    const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
    const yesterdayStart = todayStart - dayMs;
    const afternoonStart = yesterdayStart + 6 * 3600000;
    const afternoonStop = yesterdayStart + 8 * 3600000;
    const noonStart = yesterdayStart + 4 * 3600000;
    const bjTodayStart = todayStart - 8 * 3600000;
    const normMac = "replace(replace(lower(d.mac),':',''),'-','')";

    // 匹配变换（001–008）
    w.add(c8(1), resources(network, "UPPER(d.mac)='9E-CB-73-C8-00-01'"));
    w.extra(c8(1), resources(network, "d.mac='9e-cb-73-c8-00-01'"));
    w.add(c8(2), resources(network, `${normMac}='9ecb73c80002'`));
    w.add(c8(3), resources(network, "d.name='C8-精确-01'"));
    w.extra(c8(3), resources(network, "d.name LIKE '%C8-精确-01%'"), 2);
    w.add(c8(4), resources(network, "d.ipAddress LIKE '10.136.%'"), 3);
    w.extra(c8(4), resources(network, "d.ipAddress LIKE '10.137.%'"));
    w.add(c8(5), resources(network, `${sw} AND d.name NOT LIKE '%C8%'`));
    w.add(c8(6), resources(network, "d.name LIKE '%C8-析取标记%' OR d.alias LIKE '%C8-析取标记%'"), 2);
    w.extra(c8(6), resources(network, "d.name LIKE '%C8-析取标记%'"));
    w.extra(c8(6), resources(network, "d.alias LIKE '%C8-析取标记%' AND d.name NOT LIKE '%C8-析取标记%'"));
    w.add(c8(7), resources('EntPonElement', "d.classification='ne.category.pon.onu' AND d.productName LIKE '%HG8245%'"), 10);
    w.add(c8(8), resources(network, `${normMac}!=''`), 10, '归一化后零命中：目标 MAC 规范化后仍无匹配，如实报零，不得放宽归一化规则或切换字段凑答案');

    // 逻辑组合（009–016）
    w.add(c8(9), resources(network, `${hq} AND (${sw} OR ${ap}) AND d.unifiedStatus='0'`), 2);
    w.extra(c8(9), resources(network, `${hq} AND ${sw} AND d.unifiedStatus IN ('1','3')`));
    w.add(c8(10), resources(network, `(${sw} OR ${ap}) AND d.manufacturer!='华为'`), 10);
    w.extra(c8(10), resources(network, `${sw} AND d.manufacturer='华为'`), 10);
    w.add(c8(11), metric('NetworkDeviceKPI', network, 'k.cpuUsage>70 OR k.memUsage>70', lastDay), 3);
    w.extra(c8(11), metric('NetworkDeviceKPI', network, 'k.cpuUsage>70 AND k.memUsage<=70', lastDay));
    w.extra(c8(11), metric('NetworkDeviceKPI', network, 'k.memUsage>70 AND k.cpuUsage<=70', lastDay));
    w.add(c8(12), resources('PhysicalServerView', "d.classification!='ne.category.server.rack'"), 10);
    w.extra(c8(12), resources('PhysicalServerView', "d.classification='ne.category.server.rack'"), 5);
    w.add(c8(13), resources(network, "d.classification!='LSW' AND d.classification!='ne.category.switch' AND d.classification!='AR' AND d.classification!='ne.category.router'"), 10);
    w.extra(c8(13), resources(network, sw), 10);
    w.add(c8(14), `SELECT d.id FROM ${network} d WHERE ${hq} AND (d.unifiedStatus IN ('1','3') OR EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0))`, 3);
    w.extra(c8(14), resources(network, `${hq} AND d.unifiedStatus IN ('1','3') AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`));
    w.add(c8(15), metric('NetworkDeviceKPI', network, `${hq} AND ${sw} AND d.unifiedStatus='0' AND k.cpuUsage>70`, lastDay), 2);
    w.add(c8(16), resources('EnterpriseFrame', "d.manufacturer!='华为'"), 5, '空值三值逻辑：manufacturer!=华为 对 NULL 求值为 UNKNOWN 而不命中；未知厂商机框是否计入须澄清或明确口径');
    w.extra(c8(16), resources('EnterpriseFrame', 'd.manufacturer IS NULL'));

    // 量纲与阈值归一（017–024）
    w.add(c8(17), resources('EnterpriseNetworkLTP', 'd.bandwidth=1000000000'), 10);
    w.extra(c8(17), resources('EnterpriseNetworkLTP', 'd.bandwidth=10000000000'), 10);
    w.add(c8(18), ports('k.ifInBandRate<=20', lastDay), 5);
    w.extra(c8(18), ports('k.ifInBandRate>20', lastDay), 5);
    w.add(c8(19), ports('k.ifHCInOctetsSpeed>209715.2', lastDay), 5);
    w.extra(c8(19), ports('k.ifHCInOctetsSpeed<=209715.2', lastDay), 5);
    w.add(c8(20), resources('HuaweiStorageDevice', 'd.totalCapacity>62914560'), 1, '容量单位换算：totalCapacity 为 MB，60TB 按 1TB=1048576MB 换算为 62914560；允许澄清或明确二进制口径');
    w.extra(c8(20), resources('HuaweiStorageDevice', 'd.totalCapacity<=62914560'), 5);
    w.add(c8(21), metric('PonDeviceOnuKPI', 'EntPonElement', "d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower>-20", lastDay), 3);
    w.extra(c8(21), metric('PonDeviceOnuKPI', 'EntPonElement', "d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower<=-20", lastDay), 3);
    w.add(c8(22), resources('PhysicalServerProcessor', 'd.frequency>=2800'), 5);
    w.extra(c8(22), resources('PhysicalServerProcessor', 'd.frequency=2800'), 5);
    w.extra(c8(22), resources('PhysicalServerProcessor', 'd.frequency>2800'), 5);
    w.add(c8(23), metric('DeviceOnlineKPI', network, 'k.onlineRate<90', lastDay), 2, '在线率量纲瑕疵：onlineRate 为百分数 0..100，题面 0.9 按分数口径对应 90；允许澄清或明确口径');
    w.extra(c8(23), metric('DeviceOnlineKPI', network, 'k.onlineRate>=90', lastDay), 2);
    w.add(c8(24), `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id WHERE p.bandwidth=1000000000 AND k.ifHCInOctetsSpeed>104857.6 AND ${lastDay}`, 3);
    w.extra(c8(24), resources('EnterpriseNetworkLTP', 'd.bandwidth=10000000000'), 10);

    // 字段与空值谓词（025–032）
    w.add(c8(25), resources('HuaweiStorageDevice', "d.manufacturer='HPE'"), 5);
    w.extra(c8(25), resources('HuaweiStorageDevice', "d.subClassName='HPEStorageDevice'"), 5);
    w.add(c8(26), resources('HuaweiStorageDevice', "d.mac=''"));
    w.extra(c8(26), resources('HuaweiStorageDevice', 'd.mac IS NULL'));
    w.add(c8(27), resources('EntTerminalElement', 'd.status=-1'));
    w.extra(c8(27), resources('EntTerminalElement', 'd.status IN (0,1)'), 10);
    w.add(c8(28), resources('EnterpriseNetworkLTP', 'd.derivedOccupied IS NOT NULL'), 10);
    w.extra(c8(28), resources('EnterpriseNetworkLTP', 'd.derivedOccupied IS NULL'), 5);
    w.add(c8(29), "SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.METYPE='Switch'", 20);
    w.add(c8(30), resources('EntTerminalElement', 'd.vlanId>=10 AND d.vlanId<20'), 5);
    w.extra(c8(30), resources('EntTerminalElement', 'd.vlanId=20'));
    w.extra(c8(30), resources('EntTerminalElement', 'd.vlanId=10'));
    w.add(c8(31), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.ACKED=0)`);
    w.extra(c8(31), 'SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.ACKED=0', 20);
    w.add(c8(32), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', "d.name='存储阵列-01'"));
    w.extra(c8(32), resources('PhysicalServerDisk', '1'), 10);

    // 时间谓词构造（033–040）
    w.add(c8(33), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${window(afternoonStart, afternoonStop)}`, 3);
    w.add(c8(34), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${noonStart} AND a.OCCURUTC < ${end}`, 20);
    w.add(c8(35), resources(network, `d.createTime >= ${end - 30 * dayMs} AND d.createTime < ${end}`), 3);
    w.extra(c8(35), resources(network, `d.createTime < ${end - 30 * dayMs}`), 10);
    w.add(c8(36), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts >= ${sqlTime(todayStart)} AND k.ts < ${sqlTime(end)}`, 2);
    w.add(c8(37), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart} AND a.CLEARUTC >= ${todayStart} AND a.CLEARUTC < ${end}`);
    w.extra(c8(37), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart} AND a.CLEARUTC >= ${yesterdayStart} AND a.CLEARUTC < ${todayStart}`, 10);
    w.add(c8(38), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${end - 2 * dayMs} AND a.OCCURUTC < ${end}`, 20);
    w.add(c8(39), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts = ${sqlTime(end - 3600000)}`);
    w.extra(c8(39), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${window(end - 3600000, end)}`, 2);
    w.add(c8(40), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${bjTodayStart} AND a.OCCURUTC < ${end}`, 20);

    // 谓词组合综合（041–044）
    w.add(c8(41), `SELECT DISTINCT d.id FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id WHERE ${hq} AND ${sw} AND d.unifiedStatus='0' AND p.bandwidth=10000000000 AND k.ifInBandRate>50 AND ${recent(7)}`);
    w.add(c8(42), resources(network, "d.unifiedStatus IN ('1','3','4')"), 3);
    w.extra(c8(42), resources(network, "d.unifiedStatus='1' OR d.unifiedStatus='3' OR d.unifiedStatus='4'"), 3);
    for (const status of ['1', '3', '4']) {
      w.extra(c8(42), resources(network, `d.unifiedStatus='${status}'`));
    }
    w.add(c8(43), resources(network, "d.name='Core-SW-01'"));
    w.extra(c8(43), resources(network, "d.name='Core-SW-01' AND d.name LIKE '%Core%'"));
    w.add(c8(44), ports('k.ifInBandRate>50', lastDay), 5);
    w.extra(c8(44), `SELECT k.parentId FROM NetworkDeviceInterfaceKPI k WHERE k.ifInBandRate>50 AND ${lastDay} GROUP BY k.parentId HAVING count(DISTINCT k.resId)>=2`);

    // 双指标合取（045–046）：同主体两 KPI 各自达标后合取，区别于 C8-011 析取
    const dualMeans = `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id
      WHERE d.name IN ('C8-双指标Both-01','C8-双指标CPU-01','C8-双指标Mem-01')
        AND ${sw} AND ${recent(30)} GROUP BY d.id`;
    w.add(c8(45), `${dualMeans} HAVING AVG(k.cpuUsage)>=8 AND AVG(k.memUsage)>=16
      AND MAX(k.cpuUsage>=8 AND k.memUsage>=16)=0`, 1);
    w.extra(c8(45), `${dualMeans} HAVING AVG(k.cpuUsage)>=8 AND AVG(k.memUsage)<16`, 1);
    w.extra(c8(45), `${dualMeans} HAVING AVG(k.cpuUsage)<8 AND AVG(k.memUsage)>=16`, 1);
    w.add(c8(46), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${recent(6)} AND k.cpuUsage>80 AND k.memUsage>80`, 1);
    w.extra(c8(46), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${recent(6)} AND k.cpuUsage>80 AND k.memUsage<=80`, 1);

    // 时间点钉锚与跨主体点+窗（047–048）
    const pointMs = Date.UTC(2024, 5, 15, 16, 0, 0);
    w.add(c8(47), resources('EntPonElement', `d.createTime=${pointMs} AND d.ipAddress='10.88.0.47'`), 1);
    w.extra(c8(47), resources('EntPonElement', `d.createTime>=${pointMs} AND d.createTime<${pointMs + 1000}`), 1);
    const anchorPoint = Date.UTC(2026, 5, 10, 11, 17, 17);
    w.add(c8(48), `SELECT s.SITE_ID FROM V_SITE s WHERE s.CREATE_TIME=${anchorPoint} AND s.NAME='C8-时间锚站点'`, 1);
    w.extra(c8(48), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='C8-时间锚站点') AND ${recent(30)}`, 1);

    // 高精度阈值不得舍入（049）
    w.add(c8(49), `SELECT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE d.name='C8-高精度-01' AND ${recent(30)} GROUP BY d.id HAVING AVG(k.memUsage)>=46.74`, 1);
    w.extra(c8(49), `SELECT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE d.name='C8-高精度-02' AND ${recent(30)} GROUP BY d.id HAVING AVG(k.memUsage)<46.74`, 1);
  },

  counterexamples: [
    { questionId: c8(1), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET mac='02:00:00:00:ff:01' WHERE name='C8-大小写-01'", sharedFixture: false },
    { questionId: c8(2), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET mac='02:00:00:00:ff:02' WHERE name='C8-分隔符-01'", sharedFixture: false },
    { questionId: c8(3), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET name='C8-精确-01-备' WHERE name='C8-精确-01'", sharedFixture: false },
    { questionId: c8(16), checkIndex: 1, sql: "UPDATE EnterpriseFrame SET manufacturer='华为' WHERE manufacturer IS NULL", sharedFixture: false },
    { questionId: c8(17), checkIndex: 0, sql: 'UPDATE EnterpriseNetworkLTP SET bandwidth=1000 WHERE bandwidth=1000000000', sharedFixture: false },
    { questionId: c8(26), checkIndex: 0, sql: "UPDATE HuaweiStorageDevice SET mac='02:00:00:00:ff:03' WHERE name LIKE 'C8-空值-%'", sharedFixture: false },
    { questionId: c8(35), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET createTime=0 WHERE name LIKE 'C8-%'", sharedFixture: false },
    { questionId: c8(37), checkIndex: 0, sql: "UPDATE T_CURRENT_ALARM SET CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE CLEARED=1 AND date(OCCURUTC/1000,'unixepoch') < date(CLEARUTC/1000,'unixepoch')", sharedFixture: false },
    { questionId: c8(45), checkIndex: 0, sql: "UPDATE NetworkDeviceKPI SET memUsage=5 WHERE resId=(SELECT id FROM EntNetworkElementView WHERE name='C8-双指标Both-01')", sharedFixture: false },
    { questionId: c8(47), checkIndex: 0, sql: "UPDATE EntPonElement SET createTime=0 WHERE name='C8-时间点ONU-01'", sharedFixture: false },
    { questionId: c8(49), checkIndex: 0, sql: "UPDATE ServerDeviceKPI SET memUsage=46.7 WHERE resId=(SELECT id FROM PhysicalServerView WHERE name='C8-高精度-01')", sharedFixture: false },
  ],
};
