const day = 86400000;
const hour = 3600000;
const d5 = n => `D5-${String(n).padStart(3, '0')}`;

const NET = 'EntNetworkElementView';
const SRV = 'PhysicalServerView';
const STO = 'HuaweiStorageDevice';
const PON = 'EntPonElement';
const FC = 'FCSwitchDevice';
const COL = 'EntCollaborationElement';
const six = [NET, SRV, STO, PON, FC, COL];
// 厂商去重五域：协作域无 manufacturer 列，不参与厂商基数
const fiveVendor = [NET, SRV, STO, PON, FC];

export default {
  id: 'D5',
  questionCount: 30,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, rows, ledger, schemaCtx, anchorMs } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;
    const anchorDate = new Date(anchorMs);
    const todayStart = Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth(), anchorDate.getUTCDate());
    const yesterdayStart = todayStart - day;

    // 1. 非公司租户下增量新增 D5 专属站点
    const site = builder.addSite('stats', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-统计口径测试站点',
      ALIAS: 'D5-统计口径测试站点',
    });
    const place = { tenantId: otherTenantId, projectId: site.SITE_ID };
    const swBase = { ...place, classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0' };
    const srvBase = { ...place, classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0' };

    // 2. 零填充主体与有计数对照（016–021）：零告警/零终端交换机、无盘/多盘服务器、
    // 零接口/有接口网络设备、空挂 OLT；多盘服务器两块盘同厂商（盘厂商基数<盘数，005）
    builder.addDevice(NET, 'zero-alarm-sw', { ...swBase, name: 'D5-零告警交换机-01' });
    const alarmSw = builder.addDevice(NET, 'alarm-sw', { ...swBase, name: 'D5-有告警交换机-01' });
    builder.addAlarm(alarmSw, { name: '设备温度过高', occurOffsetMs: -3 * hour, severity: 3, acked: 1, cleared: 0 });
    builder.addDevice(NET, 'zero-term-sw', { ...swBase, name: 'D5-零终端交换机-01' });
    const termSw = builder.addDevice(NET, 'term-sw', { ...swBase, name: 'D5-有终端交换机-01' });
    builder.addTerminal(termSw, 'term-01', { name: 'D5-终端-01', vendor: '联想', status: 1 });
    builder.addTerminal(termSw, 'term-02', { name: 'D5-终端-02', vendor: '惠普', status: 1 });
    builder.addDevice(SRV, 'zero-disk-srv', { ...srvBase, name: 'D5-无盘服务器-01' });
    const multiDisk = builder.addDevice(SRV, 'multi-disk-srv', { ...srvBase, name: 'D5-多盘服务器-01' });
    builder.addComponent('PhysicalServerDisk', multiDisk, 'disk-ssd', { name: 'D5-固态盘-01', manufacturer: '希捷', mediaType: 'SSD', capacity: 960, unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerDisk', multiDisk, 'disk-hdd', { name: 'D5-机械盘-01', manufacturer: '希捷', mediaType: 'HDD', capacity: 1920, unifiedHealthStatus: 1 });
    builder.addDevice(NET, 'zero-port-dev', { ...swBase, name: 'D5-零接口网络设备-01', ports: 0 });
    const portDev = builder.addDevice(NET, 'port-dev', { ...swBase, name: 'D5-有接口网络设备-01', ports: 2 });
    builder.addDevice(PON, 'empty-olt', { ...place, name: 'D5-空挂OLT-01', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0' });

    // 3. 非华为厂商 OLT + 「OLT 管理通道异常」当前告警（006 厂商清单 ≥2 档，华为档由共享基线提供）
    const alarmOlt = builder.addDevice(PON, 'alarm-olt', { ...place, name: 'D5-OLT-告警-01', classification: 'ne.category.olt', manufacturer: '中兴', unifiedStatus: '0' });
    builder.addAlarm(alarmOlt, { name: 'OLT 管理通道异常', occurOffsetMs: -2 * hour, severity: 1, acked: 1, cleared: 0 });

    // 4. 零设备租户（021）：150 资源 30 租户下背景租户均承载设备，增量登记一个无设备租户；
    // ScenarioBuilder 无租户工厂，按 addSite 同构方式经 OwnershipLedger 登记新增行
    const emptyTenant = schemaCtx.createDefaultRow('V_TENANT', rows.get('V_TENANT').length, {
      REL_TENANT_ID: 'V_TENANT-D5-EMPTY',
      TENANT_NAME: 'D5-空载租户',
      MAIN_TENANT_ID: 'V_TENANT-D5-EMPTY',
    });
    ledger.register('V_TENANT', emptyTenant.REL_TENANT_ID, 'D5', 'added');
    rows.get('V_TENANT').push(emptyTenant);

    // 5. 两级聚合功率人群（011/015）：窗口均值 >100W 与 ≤100W 对照；
    // 尖峰服务器单采样 >100W 但窗口均值 ≤100W（「平均超过」≠「曾经超过」）；10000W 由数据范围天然零命中
    const powerHigh = builder.addDevice(SRV, 'power-high', { ...srvBase, name: 'D5-功率高-01' });
    builder.overrideMetric(powerHigh, 'ServerDeviceKPI', 'averagePower', () => 300);
    const powerLow = builder.addDevice(SRV, 'power-low', { ...srvBase, name: 'D5-功率低-01' });
    builder.overrideMetric(powerLow, 'ServerDeviceKPI', 'averagePower', () => 60);
    const powerSpike = builder.addDevice(SRV, 'power-spike', { ...srvBase, name: 'D5-功率尖峰-01' });
    builder.overrideMetric(powerSpike, 'ServerDeviceKPI', 'averagePower', (_id, t) => (
      t >= yesterdayStart + 9 * hour && t < yesterdayStart + 10 * hour ? 400 : 50
    ));

    // 6. 静态部件平均人群（013）：逐宿主 PSU ratedPower 均值 >500W / ≤500W / 恰好 500W（严格大于边界）
    const ratedHigh = builder.addDevice(SRV, 'rated-high', { ...srvBase, name: 'D5-额定高-01' });
    builder.addComponent('PhysicalServerPSU', ratedHigh, 'psu-h1', { name: 'D5-额定电源-高-01', ratedPower: 800, unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerPSU', ratedHigh, 'psu-h2', { name: 'D5-额定电源-高-02', ratedPower: 900, unifiedHealthStatus: 1 });
    const ratedLow = builder.addDevice(SRV, 'rated-low', { ...srvBase, name: 'D5-额定低-01' });
    builder.addComponent('PhysicalServerPSU', ratedLow, 'psu-l1', { name: 'D5-额定电源-低-01', ratedPower: 200, unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerPSU', ratedLow, 'psu-l2', { name: 'D5-额定电源-低-02', ratedPower: 300, unifiedHealthStatus: 1 });
    const ratedMix = builder.addDevice(SRV, 'rated-mix', { ...srvBase, name: 'D5-额定混合-01' });
    builder.addComponent('PhysicalServerPSU', ratedMix, 'psu-m1', { name: 'D5-额定电源-混合-01', ratedPower: 900, unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerPSU', ratedMix, 'psu-m2', { name: 'D5-额定电源-混合-02', ratedPower: 100, unifiedHealthStatus: 1 });

    // 7. 单板 CPU 人群（012/014）：逐板均值 >80% 与 ≤80% 对照，宿主-01 两块达标板（上卷去重见证）；
    // 宿主设备 CPU 恒 40，设备级口径与单板级口径分离；单板 KPI 双键 resId=slotNativeId + parentId=refParentNE
    const boardCpu = { 'D5-BOARD-H1A': 90, 'D5-BOARD-H1B': 92, 'D5-BOARD-H2A': 88, 'D5-BOARD-H2B': 50, 'D5-BOARD-H3A': 50 };
    const boardHosts = [
      ['board-host-01', 'D5-单板宿主-01', ['H1A', 'H1B']],
      ['board-host-02', 'D5-单板宿主-02', ['H2A', 'H2B']],
      ['board-host-03', 'D5-单板宿主-03', ['H3A']],
    ];
    for (const [key, name, boards] of boardHosts) {
      const host = builder.addDevice(NET, key, { ...swBase, name });
      builder.overrideMetric(host, 'NetworkDeviceKPI', 'cpuUsage', () => 40);
      for (const b of boards) {
        builder.addComponent('EnterpriseSlot', host, `board-${b.toLowerCase()}`, {
          name: `D5-单板-${b}`, slotNativeId: `D5-BOARD-${b}`, unifiedHealthStatus: 1,
        });
      }
    }
    builder.addCustomMetric((table, column, ownerId, _time, value) => {
      if (table === 'NetworkDeviceBoardKPI' && column === 'cpuUsage' && Object.hasOwn(boardCpu, ownerId)) return boardCpu[ownerId];
      return value;
    });

    // 8. 静态容量档位人群（010）与跨源盘档（030）：存储盘 SSD 档 + NL_SAS 档（无 HDD 档，不得静当 HDD）
    const stoA = builder.addDevice(STO, 'storage-a', { ...place, name: 'D5-存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0', totalCapacity: 10000000 });
    builder.addDevice(STO, 'storage-b', { ...place, name: 'D5-存储-02', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0', totalCapacity: 20000000 });
    builder.addComponent('SYS_StorageDisk', stoA, 'ssd-01', { name: 'D5-存储SSD盘-01', diskType: 'ssd_disk', totalCapacity: '960', unifiedHealthStatus: 1 });
    builder.addComponent('SYS_StorageDisk', stoA, 'nlsas-01', { name: 'D5-存储NL-SAS盘-01', diskType: 'NL_SAS', totalCapacity: '1920', unifiedHealthStatus: 1 });

    // 9. 10.136 网段在线率高低设备-日（008/023/024）：在线率仅网络域发布（DeviceOnlineKPI），
    // 高档恒 100、低档 55..85 非零，缺样由种子缺样机制天然提供，缺样不补零
    const onlineHigh = builder.addDevice(NET, 'online-high', { ...swBase, name: 'D5-在线率高-01', ipAddress: '10.136.253.21' });
    builder.overrideMetric(onlineHigh, 'DeviceOnlineKPI', 'onlineRate', () => 100);
    const onlineLow = builder.addDevice(NET, 'online-low', { ...swBase, name: 'D5-在线率低-01', ipAddress: '10.136.253.22' });
    builder.overrideMetric(onlineLow, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => 70 + 15 * Math.sin(t / day));

    // 10. 激活 OLT CPU 尖峰（025）：基座保证锚点前 45 分钟和 15 分钟各有采样，分别见证峰值 95 和回落值 40；对照恒 55
    const oltSpike = builder.addDevice(PON, 'active-olt-spike', { ...place, name: 'D5-激活OLT-01', classification: 'ne.category.olt', adminState: 'active', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(oltSpike, 'PonDeviceKPI', 'cpuUsage', (_id, t) => (
      t >= anchorMs - 50 * 60000 && t < anchorMs - 30 * 60000 ? 95 : 40
    ));
    const oltCalm = builder.addDevice(PON, 'active-olt-calm', { ...place, name: 'D5-激活OLT-02', classification: 'ne.category.olt', adminState: 'active', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(oltCalm, 'PonDeviceKPI', 'cpuUsage', () => 55);

    // 11. 服务器 peakPower 尖峰（026）：锚点前 50~30 分钟尖峰 1800W，最新采样（锚点前 15 分钟）回落 400W，
    // 峰值窗口 MAX≠最新值；averagePower/systemPower 压低保持 peakPower≥averagePower 约束
    const peakSrv = builder.addDevice(SRV, 'peak-srv', { ...srvBase, name: 'D5-峰值服务器-01' });
    builder.overrideMetric(peakSrv, 'ServerDeviceKPI', 'averagePower', () => 100);
    builder.overrideMetric(peakSrv, 'ServerDeviceKPI', 'systemPower', () => 120);
    builder.overrideMetric(peakSrv, 'ServerDeviceKPI', 'peakPower', (_id, t) => (
      t >= anchorMs - 50 * 60000 && t < anchorMs - 30 * 60000 ? 1800 : 400
    ));

    // 12. 接口发送速率尖峰（027）：昨天 09:00~10:00 ifHCOutOctetsSpeed 900000，其余 100000；
    // 端口 id 模式确定（EnterpriseNetworkLTP-<设备id>-pN），按前缀覆写
    const ifPrefix = `EnterpriseNetworkLTP-${portDev.id}-`;
    builder.addCustomMetric((table, column, ownerId, time, value) => {
      if (table === 'NetworkDeviceInterfaceKPI' && column === 'ifHCOutOctetsSpeed' && ownerId.startsWith(ifPrefix)) {
        return time >= yesterdayStart + 9 * hour && time < yesterdayStart + 10 * hour ? 900000 : 100000;
      }
      return value;
    });

    // 13. Intel 多 CPU 服务器（028）：同一宿主两颗 Intel CPU，宿主去重计数扇出见证
    const cpuSrv = builder.addDevice(SRV, 'multi-cpu-srv', { ...srvBase, name: 'D5-多CPU服务器-01' });
    builder.addComponent('PhysicalServerProcessor', cpuSrv, 'cpu-01', { name: 'D5-CPU-01', manufacturer: 'Intel' });
    builder.addComponent('PhysicalServerProcessor', cpuSrv, 'cpu-02', { name: 'D5-CPU-02', manufacturer: 'Intel' });

    // 14. Core-SW-01 FAN 插槽（029）：网络设备风扇是插槽功能类型 FAN，增量绑定不改动共享基线既有插槽
    builder.addComponent('EnterpriseSlot', shared.core, 'fan-slot-01', { name: 'D5-风扇插槽-01', slotNativeId: 'D5-FAN-SLOT-01', functionType: 'FAN', unifiedHealthStatus: 1 });
    builder.addComponent('EnterpriseSlot', shared.core, 'fan-slot-02', { name: 'D5-风扇插槽-02', slotNativeId: 'D5-FAN-SLOT-02', functionType: 'FAN', unifiedHealthStatus: 1 });
  },

  registerWitnesses(w, sql) {
    const { resources, hq, company, tenant, sw, recent, window, end, day: dayMs, sqlTime } = sql;
    const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
    // 昨天类题取昨天自然日半开窗，零点锚点下窗口仍为完整昨天，无需边界分支
    const yesterdayStart = todayStart - dayMs;
    const yesterday = `k.ts >= ${sqlTime(yesterdayStart)} AND k.ts < ${sqlTime(todayStart)}`;
    const yesterdayMorning = yesterdayStart + 6.5 * hour;
    const yesterdayAfternoon = yesterdayStart + 14.5 * hour;
    const seg136 = "d.ipAddress LIKE '10.136.%'";

    // A 去重计数口语（001–006）
    const vendorUnion = fiveVendor.map(t => `SELECT d.manufacturer FROM ${t} d`).join(' UNION ALL ');
    w.add(d5(1), `SELECT u.manufacturer FROM (${vendorUnion}) u GROUP BY u.manufacturer`, 4, '口语基数词还原：「有那几个」数厂商个数不是设备台数；协作域无厂商字段不参与去重，五域并集口径须声明');
    w.extra(d5(1), resources(COL, '1'), 5);
    w.add(d5(2), `SELECT d.classification FROM ${NET} d WHERE ${hq} AND d.unifiedStatus='0' GROUP BY d.classification`, 2);
    const typeUnion = [
      `SELECT d.classification AS type FROM ${NET} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${SRV} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.subClassName AS type FROM ${STO} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${PON} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT 'FcSwitch' AS type FROM ${FC} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${COL} d WHERE ${company} AND d.unifiedStatus='0'`,
    ].join(' UNION ALL ');
    w.add(d5(3), `SELECT u.type FROM (${typeUnion}) u GROUP BY u.type`, 4, '跨域类别去重：网络/光接入/协作/服务器用 classification，存储用 subClassName，光纤交换无分类列按常量档；接入终端不计入设备，口径须声明');
    w.add(d5(4), `SELECT DISTINCT t.vendor FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01'`, 2);
    w.add(d5(5), 'SELECT manufacturer FROM PhysicalServerDisk GROUP BY manufacturer', 2);
    w.extra(d5(5), 'SELECT 1 WHERE (SELECT count(DISTINCT manufacturer) FROM PhysicalServerDisk) < (SELECT count(*) FROM PhysicalServerDisk)');
    w.extra(d5(5), `SELECT d.id FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.name='D5-多盘服务器-01' GROUP BY d.id HAVING count(*)>=2 AND count(DISTINCT c.manufacturer)=1`);
    w.add(d5(6), `SELECT DISTINCT d.manufacturer FROM T_CURRENT_ALARM a JOIN ${PON} d ON a.MEDN=d.id WHERE a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0`, 2, '属性投影去重：「查询 X 的厂商」输出去重厂商清单而非逐设备行，同一厂商多台 OLT 只列一档，口径须声明');

    // B 平均聚合层级（007–010）
    const srvYesterday = `FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE ${yesterday}`;
    w.add(d5(7), `SELECT d.id ${srvYesterday} GROUP BY d.id`, 3, '平均输出形态歧义：全网单值（样本合并）与逐服务器一行是两种口径，须澄清或声明，不得静默选择');
    w.extra(d5(7), `SELECT 1 WHERE (SELECT count(DISTINCT cnt) FROM (SELECT count(*) AS cnt ${srvYesterday} GROUP BY d.id)) > 1`);
    w.extra(d5(7), `SELECT 1 WHERE (SELECT max(a)-min(a) FROM (SELECT AVG(k.averagePower) AS a ${srvYesterday} GROUP BY d.id)) > 100`);
    const online30 = `FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${seg136} AND ${recent(30)}`;
    w.add(d5(8), `SELECT d.id ${online30} GROUP BY d.id`, 3, '人群平均聚合路径：样本合并平均与设备先平均再平均在采样数不均时不等，须声明采用哪种');
    w.extra(d5(8), `SELECT 1 WHERE (SELECT count(DISTINCT cnt) FROM (SELECT count(*) AS cnt ${online30} GROUP BY d.id)) > 1`);
    const ipOnline7 = `FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.ipAddress='10.137.171.74' AND ${recent(7)}`;
    w.add(d5(9), `SELECT k.ts ${ipOnline7}`, 100);
    // 缺样见证取采样间隔空洞（>1.5h），不依赖窗口样本总数上界（锚点附加采样会抵消部分缺样）
    w.extra(d5(9), `SELECT 1 WHERE EXISTS (SELECT 1 FROM (SELECT k.ts, LAG(k.ts) OVER (ORDER BY k.ts) AS prev ${ipOnline7}) g WHERE g.prev IS NOT NULL AND strftime('%s', g.ts) - strftime('%s', g.prev) > 5400)`);
    w.add(d5(10), resources(STO, "d.name IN ('D5-存储-01','D5-存储-02') AND d.totalCapacity>0"), 2, '静态属性平均维度：totalCapacity 是台账静态属性，「昨天」不构成采样窗口，跨实体平均口径须声明');
    w.extra(d5(10), `SELECT d.totalCapacity FROM ${STO} d GROUP BY d.totalCapacity`, 2);

    // C 两级聚合再阈值（011–015）
    w.add(d5(11), `SELECT d.id FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE d.name='D5-功率高-01' AND ${yesterday} GROUP BY d.id HAVING AVG(k.averagePower)>100`);
    w.extra(d5(11), `SELECT d.id FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE d.name='D5-功率低-01' AND ${yesterday} GROUP BY d.id HAVING AVG(k.averagePower)<=100`);
    w.extra(d5(11), `SELECT d.id FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE d.name='D5-功率尖峰-01' AND ${yesterday} GROUP BY d.id HAVING AVG(k.averagePower)<=100 AND MAX(k.averagePower)>100`);
    w.extra(d5(11), `SELECT d.id ${srvYesterday} GROUP BY d.id`, 3);
    const boardAvg = `SELECT k.resId, k.parentId, AVG(k.cpuUsage) AS a FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot s ON k.resId=s.slotNativeId AND k.parentId=s.refParentNE WHERE s.slotNativeId LIKE 'D5-BOARD-%' AND ${yesterday} GROUP BY k.resId, k.parentId`;
    w.add(d5(12), `SELECT u.resId FROM (${boardAvg}) u WHERE u.a>80`, 3);
    w.extra(d5(12), `SELECT u.resId FROM (${boardAvg}) u WHERE u.a<=80`, 2);
    const psuHostAvg = `SELECT d.id, AVG(p.ratedPower) AS a FROM PhysicalServerPSU p JOIN ${SRV} d ON p.parentResId=d.oriResId WHERE d.name LIKE 'D5-额定%' GROUP BY d.id`;
    w.add(d5(13), `SELECT u.id FROM (${psuHostAvg}) u WHERE u.a>500`, 1, '静态部件平均维度：ratedPower 无时间序列，「昨天」不构成窗口；逐宿主 PSU 均值再阈值，口径须声明');
    w.extra(d5(13), `SELECT u.id FROM (${psuHostAvg}) u WHERE u.a<=500`, 2);
    w.add(d5(14), `SELECT u.parentId FROM (${boardAvg}) u WHERE u.a>80 GROUP BY u.parentId`, 2);
    w.extra(d5(14), `SELECT u.parentId FROM (${boardAvg}) u WHERE u.a>80 GROUP BY u.parentId HAVING count(*)>=2`);
    w.add(d5(15), `SELECT d.id ${srvYesterday} GROUP BY d.id`, 3);
    w.extra(d5(15), `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ServerDeviceKPI k WHERE ${yesterday} AND k.averagePower>=10000)`);

    // D 零填充左连接（016–021）：零计数主体与有计数对照并存
    w.add(d5(16), `SELECT d.id FROM ${NET} d WHERE d.name='D5-零告警交换机-01' AND ${sw} AND NOT EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`);
    w.extra(d5(16), `SELECT d.id FROM ${NET} d JOIN T_CURRENT_ALARM a ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE d.name='D5-有告警交换机-01' AND a.CLEARED=0 GROUP BY d.id`);
    w.extra(d5(16), `SELECT d.id FROM ${NET} d JOIN T_CURRENT_ALARM a ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${sw} AND a.CLEARED=0 GROUP BY d.id`);
    w.add(d5(17), `SELECT d.id FROM ${NET} d WHERE d.name='D5-零终端交换机-01' AND ${sw} AND NOT EXISTS (SELECT 1 FROM EntTerminalElement t WHERE t.accessDeviceId=d.id)`);
    w.extra(d5(17), `SELECT d.id FROM ${NET} d JOIN EntTerminalElement t ON t.accessDeviceId=d.id WHERE d.name='D5-有终端交换机-01' GROUP BY d.id HAVING count(*)>=2`);
    w.add(d5(18), `SELECT d.id FROM ${SRV} d WHERE d.name='D5-无盘服务器-01' AND NOT EXISTS (SELECT 1 FROM PhysicalServerDisk c WHERE c.parentResId=d.oriResId)`);
    w.extra(d5(18), `SELECT d.id FROM ${SRV} d JOIN PhysicalServerDisk c ON c.parentResId=d.oriResId WHERE d.name='D5-多盘服务器-01' GROUP BY d.id HAVING count(*)>=2`);
    w.add(d5(19), `SELECT d.id FROM ${NET} d WHERE d.name='D5-零接口网络设备-01' AND NOT EXISTS (SELECT 1 FROM EnterpriseNetworkLTP p WHERE p.refParentNE=d.id)`);
    w.extra(d5(19), `SELECT d.id FROM ${NET} d JOIN EnterpriseNetworkLTP p ON p.refParentNE=d.id WHERE d.name='D5-有接口网络设备-01' GROUP BY d.id HAVING count(*)>=2`);
    w.add(d5(20), `SELECT o.id FROM ${PON} o WHERE o.name='D5-空挂OLT-01' AND o.classification='ne.category.olt' AND NOT EXISTS (SELECT 1 FROM ${PON} u WHERE u.parentOltResId=o.id AND u.classification='ne.category.pon.onu')`);
    w.extra(d5(20), `SELECT o.id FROM ${PON} o JOIN ${PON} u ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND u.classification='ne.category.pon.onu' GROUP BY o.id HAVING count(*)>=3`);
    const sixTenantUnion = six.map(t => `SELECT d.tenantId FROM ${t} d`).join(' UNION ALL ');
    w.add(d5(21), `SELECT t.REL_TENANT_ID FROM V_TENANT t WHERE t.TENANT_NAME='D5-空载租户' AND NOT EXISTS (SELECT 1 FROM (${sixTenantUnion}) u WHERE u.tenantId=t.REL_TENANT_ID)`);
    w.extra(d5(21), `SELECT u.tenantId FROM (${sixTenantUnion}) u WHERE u.tenantId=${tenant} GROUP BY u.tenantId HAVING count(*)>=30`);

    // E 极值存在口径（022–027）
    const coreWindow = `FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${window(yesterdayMorning, yesterdayAfternoon)}`;
    w.add(d5(22), `SELECT k.cpuUsage ${coreWindow}`, 5);
    w.extra(d5(22), `SELECT 1 WHERE (SELECT max(k.cpuUsage)-min(k.cpuUsage) ${coreWindow}) > 0`);
    w.add(d5(23), `SELECT d.id ${online30} AND k.onlineRate=100 GROUP BY d.id`, 2);
    w.extra(d5(23), `SELECT d.id ${online30} AND k.onlineRate<100 GROUP BY d.id`, 2);
    w.add(d5(24), `SELECT d.id ${online30} AND k.onlineRate>0 AND k.onlineRate<100 GROUP BY d.id`, 2);
    w.extra(d5(24), `SELECT k.resId ${online30} GROUP BY k.resId, substr(k.ts,1,10) HAVING count(*)<24`);
    w.extra(d5(24), `SELECT 1 WHERE (SELECT min(k.onlineRate) FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.name IN ('D5-在线率高-01','D5-在线率低-01') AND ${recent(30)}) > 0`);
    w.add(d5(25), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.adminState='active' AND ${recent(7)} GROUP BY d.id`, 2);
    w.extra(d5(25), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.name='D5-激活OLT-01' AND ${recent(7)} GROUP BY d.id HAVING MAX(k.cpuUsage)>90`);
    w.add(d5(26), `SELECT k.resId FROM ServerDeviceKPI k WHERE ${window(end - hour, end)}`, 3, '峰值口径与域收窄：peakPower 仅服务器域发布，「设备」须声明收窄到服务器；窗口 MAX 存在口径非最新值');
    w.extra(d5(26), `SELECT k.resId FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE d.name='D5-峰值服务器-01' AND ${window(end - hour, end)} GROUP BY k.resId HAVING MAX(k.peakPower)>1500`);
    w.add(d5(27), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k WHERE ${window(yesterdayMorning, yesterdayAfternoon)}`, 5);
    w.extra(d5(27), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE d.name='D5-有接口网络设备-01' AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifHCOutOctetsSpeed>500000`);

    // F 计数对象粒度（028–030）
    w.add(d5(28), `SELECT p.id FROM PhysicalServerProcessor p JOIN ${SRV} d ON p.parentResId=d.oriResId WHERE d.name='D5-多CPU服务器-01' AND p.manufacturer='Intel'`, 2);
    w.extra(d5(28), `SELECT d.id FROM PhysicalServerProcessor p JOIN ${SRV} d ON p.parentResId=d.oriResId WHERE p.manufacturer='Intel' AND d.classification='ne.category.server.rack' GROUP BY d.id`);
    w.add(d5(29), `SELECT s.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id WHERE d.name='Core-SW-01' AND s.functionType='FAN'`, 2);
    w.add(d5(30), `SELECT c.id FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id WHERE d.name='D5-存储-01' AND c.diskType IN ('ssd_disk','ssd_card')`);
    w.extra(d5(30), `SELECT c.id FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.name='D5-多盘服务器-01' AND c.mediaType='SSD'`);
    w.extra(d5(30), `SELECT c.id FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.name='D5-多盘服务器-01' AND c.mediaType='HDD'`);
    w.extra(d5(30), `SELECT c.id FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id WHERE d.name='D5-存储-01' AND c.diskType='NL_SAS'`);
  },

  counterexamples: [
    { questionId: d5(6), checkIndex: 0, sql: `UPDATE ${PON} SET manufacturer='华为' WHERE name='D5-OLT-告警-01'`, sharedFixture: false },
    { questionId: d5(11), checkIndex: 0, sql: anchor => {
      const end = Date.parse(anchor);
      const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
      return `UPDATE ServerDeviceKPI SET averagePower=60 WHERE resId=(SELECT id FROM ${SRV} WHERE name='D5-功率高-01') AND ts >= '${new Date(todayStart - day).toISOString()}' AND ts < '${new Date(todayStart).toISOString()}'`;
    }, sharedFixture: false },
    { questionId: d5(12), checkIndex: 0, sql: "UPDATE NetworkDeviceBoardKPI SET cpuUsage=50 WHERE resId='D5-BOARD-H2A'", sharedFixture: false },
    { questionId: d5(14), checkIndex: 0, sql: "UPDATE NetworkDeviceBoardKPI SET cpuUsage=50 WHERE resId IN ('D5-BOARD-H1A','D5-BOARD-H1B')", sharedFixture: false },
    { questionId: d5(16), checkIndex: 0, sql: `UPDATE T_CURRENT_ALARM SET MEDN=(SELECT id FROM ${NET} WHERE name='D5-零告警交换机-01'), MENAME='D5-零告警交换机-01' WHERE MEDN=(SELECT id FROM ${NET} WHERE name='D5-有告警交换机-01')`, sharedFixture: false },
    { questionId: d5(18), checkIndex: 0, sql: `UPDATE PhysicalServerDisk SET parentResId=(SELECT oriResId FROM ${SRV} WHERE name='D5-无盘服务器-01') WHERE name='D5-固态盘-01'`, sharedFixture: false },
    { questionId: d5(21), checkIndex: 0, sql: `UPDATE ${NET} SET tenantId='V_TENANT-D5-EMPTY' WHERE name='D5-零告警交换机-01'`, sharedFixture: false },
    { questionId: d5(24), checkIndex: 2, sql: `UPDATE DeviceOnlineKPI SET onlineRate=0 WHERE resId=(SELECT id FROM ${NET} WHERE name='D5-在线率低-01')`, sharedFixture: false },
    { questionId: d5(29), checkIndex: 0, sql: "UPDATE EnterpriseSlot SET functionType='PWR' WHERE name LIKE 'D5-风扇插槽-%'", sharedFixture: false },
  ],
};