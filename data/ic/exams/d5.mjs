import { NET, SRV, STO, PON, COL, primaryDomains, siteDomains, vendorDomains } from '../engine/device-domains.mjs';
import { createZonedCalendar } from '../engine/time-zone.mjs';
import { registerPromotedRWitnesses, promotedRCounterexamples } from './r-week-fixtures.mjs';
const day = 86400000;
const hour = 3600000;
const d5 = n => `D5-${String(n).padStart(3, '0')}`;

export default {
  id: 'D5',
  questionCount: 57,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, anchorMs, options } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;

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
    builder.addComponent('PhysicalServerDisk', multiDisk, 'disk-ssd', { name: 'D5-固态盘-01', manufacturer: '希捷', mediaType: 'SSD', capacity: 960000, unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerDisk', multiDisk, 'disk-hdd', { name: 'D5-机械盘-01', manufacturer: '希捷', mediaType: 'HDD', capacity: 1920000, unifiedHealthStatus: 1 });
    builder.addDevice(NET, 'zero-port-dev', { ...swBase, name: 'D5-零接口网络设备-01', ports: 0 });
    const portDev = builder.addDevice(NET, 'port-dev', { ...swBase, name: 'D5-有接口网络设备-01', ports: 2 });
    builder.addDevice(PON, 'empty-olt', { ...place, name: 'D5-空挂OLT-01', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0' });

    // 3. 非华为厂商 OLT + 「OLT 管理通道异常」当前告警（006 厂商清单 ≥2 档，华为档由共享基线提供；
    //    031 告警人群不可达极值：本机钉死高采样，与共享基线华为档对照）
    const alarmOlt = builder.addDevice(PON, 'alarm-olt', { ...place, name: 'D5-OLT-告警-01', classification: 'ne.category.olt', manufacturer: '中兴', unifiedStatus: '0' });
    builder.addAlarm(alarmOlt, { name: 'OLT 管理通道异常', occurOffsetMs: -2 * hour, severity: 1, acked: 1, cleared: 0 });
    builder.overrideMetric(alarmOlt, 'PonDeviceKPI', 'neContrlableRate', () => 88);

    // 4. 零设备租户（021）：150 资源 30 租户下背景租户均承载设备，增量登记一个无设备租户
    builder.addTenant('empty', {
      REL_TENANT_ID: 'V_TENANT-D5-EMPTY',
      TENANT_NAME: 'D5-空载租户',
      MAIN_TENANT_ID: 'V_TENANT-D5-EMPTY',
    });

    // 5. 两级聚合功率人群（011/015）：窗口均值 >100W 与 ≤100W 对照；
    // 尖峰服务器单采样 >100W 但窗口均值 ≤100W（「平均超过」≠「曾经超过」）；10000W 由数据范围天然零命中
    const powerHigh = builder.addDevice(SRV, 'power-high', { ...srvBase, name: 'D5-功率高-01' });
    builder.overrideMetric(powerHigh, 'ServerDeviceKPI', 'averagePower', () => 300);
    const powerLow = builder.addDevice(SRV, 'power-low', { ...srvBase, name: 'D5-功率低-01' });
    builder.overrideMetric(powerLow, 'ServerDeviceKPI', 'averagePower', () => 60);
    const powerSpike = builder.addDevice(SRV, 'power-spike', { ...srvBase, name: 'D5-功率尖峰-01' });
    builder.overrideMetric(powerSpike, 'ServerDeviceKPI', 'averagePower', (_id, t) => (
      ((Math.floor(t / hour) % 12) + 12) % 12 < 2 ? 250 : 50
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
        builder.overrideMetric({ slotNativeId: `D5-BOARD-${b}` }, 'NetworkDeviceBoardKPI',
          'cpuUsage', () => boardCpu[`D5-BOARD-${b}`]);
      }
    }

    // 8. 静态容量档位人群（010）与跨源盘档（030）：存储盘 SSD 档 + NL_SAS 档（无 HDD 档，不得静当 HDD）
    const stoA = builder.addDevice(STO, 'storage-a', { ...place, name: 'D5-存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0', totalCapacity: 10000000 });
    builder.addDevice(STO, 'storage-b', { ...place, name: 'D5-存储-02', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0', totalCapacity: 20000000 });
    builder.addComponent('SYS_StorageDisk', stoA, 'ssd-01', { name: 'D5-存储SSD盘-01', diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1 });
    builder.addComponent('SYS_StorageDisk', stoA, 'nlsas-01', { name: 'D5-存储NL-SAS盘-01', diskType: 'NL_SAS', totalCapacity: '1920000', unifiedHealthStatus: 1 });

    // 9. 10.136 网段 OLT 当日不可达比率高低人群（008/023/024）。
    // 直接覆写 PonDeviceKPI 实际采样，缺样由种子缺样机制提供，缺样不补零。
    const unreachableHigh = builder.addDevice(PON, 'unreachable-high', { ...place, name: 'D5-不可达率高-01', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0', ipAddress: '10.136.253.21' });
    builder.overrideMetric(unreachableHigh, 'PonDeviceKPI', 'neContrlableRate', () => 90);
    const unreachableLow = builder.addDevice(PON, 'unreachable-low', { ...place, name: 'D5-不可达率低-01', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0', ipAddress: '10.136.253.22' });
    builder.overrideMetric(unreachableLow, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => 20 + 15 * Math.sin(t / day));
    const namedOlt = builder.addDevice(PON, 'named-unreachable', { ...place, name: '10.137.171.74', alias: '10.137.171.74', ipAddress: '10.137.171.74', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(namedOlt, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => 5 + 2 * Math.sin(t / day));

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

    // 12. 接口发送速率尖峰（027）：纯 UTC 每 6 小时前 2 小时 ifHCOutOctetsSpeed 900000，其余 100000；
    // 端口 id 模式确定（EnterpriseNetworkLTP-<设备id>-pN），按端口 id 覆写
    const ifPrefix = `EnterpriseNetworkLTP-${portDev.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${ifPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCOutOctetsSpeed', (_id, time) => (((Math.floor(time / hour) % 6) + 6) % 6 < 2 ? 900000 : 100000));
    }

    // 13. Intel 多 CPU 服务器（028）：同一宿主两颗 Intel CPU，宿主去重计数扇出见证
    const cpuSrv = builder.addDevice(SRV, 'multi-cpu-srv', { ...srvBase, name: 'D5-多CPU服务器-01' });
    builder.addComponent('PhysicalServerProcessor', cpuSrv, 'cpu-01', { name: 'D5-CPU-01', manufacturer: 'Intel' });
    builder.addComponent('PhysicalServerProcessor', cpuSrv, 'cpu-02', { name: 'D5-CPU-02', manufacturer: 'Intel' });

    // 14. Core-SW-01 FAN 插槽（029）：网络设备风扇是插槽功能类型 FAN，增量绑定不改动共享基线既有插槽
    builder.addComponent('EnterpriseSlot', shared.core, 'fan-slot-01', { name: 'D5-风扇插槽-01', slotNativeId: 'D5-FAN-SLOT-01', functionType: 'FAN', unifiedHealthStatus: 1 });
    builder.addComponent('EnterpriseSlot', shared.core, 'fan-slot-02', { name: 'D5-风扇插槽-02', slotNativeId: 'D5-FAN-SLOT-02', functionType: 'FAN', unifiedHealthStatus: 1 });

    // 15. #27-11 表示收敛：非公司租户下有告警的网络交换机（与公司租户 Core-SW-01 告警并集，钉两客户命中）
    const alarmLswOther = builder.addDevice(NET, 'alarm-lsw-other', {
      ...swBase,
      name: 'D5-有告警交换机-云栖-01',
      classification: 'ne.category.switch',
    });
    builder.addAlarm(alarmLswOther, {
      name: '设备温度过高',
      occurOffsetMs: -2 * hour,
      severity: 3,
      acked: 1,
      cleared: 0,
    });

    // 16. #43-10：最近 30 天平均发送带宽利用率超过 10% 的 ONU 与低档对照
    const onuOutOlt = builder.addDevice(PON, 'onu-out-olt-01', {
      ...place, name: 'D5-ONU发送OLT-01', classification: 'ne.category.olt', manufacturer: '华为', productName: 'MA5600', unifiedStatus: '0',
    });
    const onuOutHigh = builder.addDevice(PON, 'onu-out-high-01', {
      ...place, name: 'D5-发送ONU高-01', classification: 'ne.category.pon.onu', parentOltResId: onuOutOlt.id, manufacturer: '华为', unifiedStatus: '0',
    });
    builder.overrideMetric(onuOutHigh, 'PonDeviceOnuKPI', 'ifOutBandRate', () => 25);
    const onuOutLow = builder.addDevice(PON, 'onu-out-low-01', {
      ...place, name: 'D5-发送ONU低-01', classification: 'ne.category.pon.onu', parentOltResId: onuOutOlt.id, manufacturer: '华为', unifiedStatus: '0',
    });
    builder.overrideMetric(onuOutLow, 'PonDeviceOnuKPI', 'ifOutBandRate', () => 5);

    // 17. #43-17：江州总部 V3.2 OLT（非 MA5800、避开 10.136/10.99、不挂管理通道异常）+ OMCI 链路与 SBS/V2.8 对照
    // R47-S08：设备登记版本 version 与网元操作系统版本 neOsVersion 分离，仅 neOsVersion=V3.2 命中
    const hqPlace = { tenantId: shared.hq.TENANT_ID, projectId: shared.hq.SITE_ID };
    const oltV32 = builder.addDevice(PON, 'hq-v32-olt-01', {
      ...hqPlace, name: 'D5-V32-OLT-01', classification: 'ne.category.olt', manufacturer: '华为',
      productName: 'MA5600', neOsVersion: 'V3.2', version: 'V5.0', ipAddress: '172.16.50.1', unifiedStatus: '0',
    });
    const onuV32 = builder.addDevice(PON, 'hq-v32-onu-01', {
      ...hqPlace, name: 'D5-V32-ONU-01', classification: 'ne.category.pon.onu', parentOltResId: oltV32.id,
      manufacturer: '华为', unifiedStatus: '0',
    });
    const oltV28 = builder.addDevice(PON, 'hq-v28-olt-01', {
      ...hqPlace, name: 'D5-V28-OLT-01', classification: 'ne.category.olt', manufacturer: '华为',
      productName: 'MA5600', neOsVersion: 'V2.8', version: 'V2.8', ipAddress: '172.16.50.2', unifiedStatus: '0',
    });
    builder.addLink(oltV32, onuV32, 'v32-omci-01', { name: 'D5-V32-OMCI链路-01', linkStatus: 0, linkType: 13 });
    builder.addLink(oltV32, oltV28, 'v32-sbs-ctrl-01', { name: 'D5-V32-SBS对照链路-01', linkStatus: 0, linkType: 2 });

    // 18. #43-18：江州总部 MAC 9E-CB-73-D5-00-48 网络设备万兆链路（speed='10000'）与千兆对照
    const mac48Dev = builder.addDevice(NET, 'hq-mac48-01', {
      ...hqPlace, name: 'D5-万兆MAC设备-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为',
      mac: '9E-CB-73-D5-00-48', ipAddress: '172.16.51.1', unifiedStatus: '0',
    });
    const mac48Peer = builder.addDevice(NET, 'hq-mac48-peer-01', {
      ...hqPlace, name: 'D5-万兆MAC对端-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为',
      mac: '9E-CB-73-D5-00-49', ipAddress: '172.16.51.2', unifiedStatus: '0',
    });
    builder.addLink(mac48Dev, mac48Peer, 'mac48-10g-01', { name: 'D5-万兆链路-01', linkStatus: 0, linkType: 2, speed: '10000' });
    builder.addLink(mac48Dev, mac48Peer, 'mac48-1g-01', { name: 'D5-千兆对照链路-01', linkStatus: 0, linkType: 2, speed: '1000' });

    // 19. #43-20：专属告警 OLT 均值人群（样本数不均，反例只清除专属人群，避免击穿 D5-031）
    const avgOlt1 = builder.addDevice(PON, 'avg-alarm-olt-01', {
      ...place, name: 'D5-OLT-均值告警-01', classification: 'ne.category.olt', manufacturer: '华为', productName: 'MA5600', unifiedStatus: '0',
    });
    builder.addAlarm(avgOlt1, { name: 'OLT 管理通道异常', occurOffsetMs: -3 * hour, severity: 1, acked: 1, cleared: 0 });
    builder.overrideMetric(avgOlt1, 'PonDeviceKPI', 'neContrlableRate', () => 30);

    const avgOlt2 = builder.addDevice(PON, 'avg-alarm-olt-02', {
      ...place, name: 'D5-OLT-均值告警-02', classification: 'ne.category.olt', manufacturer: '华为', productName: 'MA5600', unifiedStatus: '0',
    });
    builder.addAlarm(avgOlt2, { name: 'OLT 管理通道异常', occurOffsetMs: -4 * hour, severity: 1, acked: 1, cleared: 0 });
    builder.overrideMetric(avgOlt2, 'PonDeviceKPI', 'neContrlableRate', () => 60);
    builder.addMetricGap(avgOlt2, 'PonDeviceKPI', anchorMs - 20 * day, anchorMs - 10 * day);

    // 20. #43-22：江州总部补充专属 SPL，确保 OLT/ONU/SPL 三类 PON 光设备齐全
    builder.addDevice(PON, 'hq-spl-01', {
      ...hqPlace, name: 'D5-总部SPL-01', classification: 'ne.category.pon.spl', parentOltResId: shared.olts[0].id, unifiedStatus: '0',
    });

    // 21. #47-S07/051：近 3 天多次达标的 OLT 人群近 7 天平均值（采样条数口径 + 滚动窗口 + 样本合并平均）
    //     多次达标/采样达标但日均不达标/仅 1 次/阈值下方/窗口外/样本数不均对照，全部相对锚点构造
    //     使用独立租户与站点，避免进入江南云栖 D6-001 TOP5 等既有租户排名题
    const rateLayerTenant = builder.addTenant('rate-layer-tenant', { TENANT_NAME: 'D5-不可达均值租户' });
    const rateLayerSite = builder.addSite('rate-layer-site', {
      TENANT_ID: rateLayerTenant.REL_TENANT_ID,
      NAME: 'D5-不可达均值测试站点',
      ALIAS: 'D5-不可达均值测试站点',
    });
    const ratePlace = { tenantId: rateLayerTenant.REL_TENANT_ID, projectId: rateLayerSite.SITE_ID };
    const rateOltBase = {
      ...ratePlace, classification: 'ne.category.olt', manufacturer: '华为', productName: 'MA5600', unifiedStatus: '0',
    };
    const rateMulti1 = builder.addDevice(PON, 'rate-multi-01', { ...rateOltBase, name: 'D5-多次达标OLT-01' });
    builder.overrideMetric(rateMulti1, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      if (t >= anchorMs - 60 * hour && t < anchorMs - 54 * hour) return 99.4;
      if (t >= anchorMs - 7 * day) return 90;
      return 10;
    });
    builder.addMetricGap(rateMulti1, 'PonDeviceKPI', anchorMs - 5 * day, anchorMs - 4 * day);
    const rateMulti2 = builder.addDevice(PON, 'rate-multi-02', { ...rateOltBase, name: 'D5-多次达标OLT-02' });
    builder.overrideMetric(rateMulti2, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      if (t >= anchorMs - 40 * hour && t < anchorMs - 35 * hour) return 99.2;
      if (t >= anchorMs - 7 * day) return 10;
      return 5;
    });
    builder.addMetricGap(rateMulti2, 'PonDeviceKPI', anchorMs - 7 * day, anchorMs - 4 * day);
    const rateSampleDay = builder.addDevice(PON, 'rate-sample-day-01', { ...rateOltBase, name: 'D5-采样达标日均对照-01' });
    builder.overrideMetric(rateSampleDay, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      const d15 = Math.abs(t - (anchorMs - 15 * 60000));
      const d45 = Math.abs(t - (anchorMs - 45 * 60000));
      if (d15 <= 5 * 60000 || d45 <= 5 * 60000) return 99.3;
      if (t >= anchorMs - 7 * day) return 20;
      return 5;
    });
    const rateSingle = builder.addDevice(PON, 'rate-single-01', { ...rateOltBase, name: 'D5-仅1次达标OLT-01' });
    builder.overrideMetric(rateSingle, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      if (Math.abs(t - (anchorMs - 15 * 60000)) <= 5 * 60000) return 99.4;
      if (t >= anchorMs - 7 * day) return 25;
      return 5;
    });
    const rateBelow = builder.addDevice(PON, 'rate-below-01', { ...rateOltBase, name: 'D5-阈值下方OLT-01' });
    builder.overrideMetric(rateBelow, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => (t >= anchorMs - 7 * day ? 98.9 : 5));
    const rateOutside = builder.addDevice(PON, 'rate-outside-01', { ...rateOltBase, name: 'D5-窗口外达标OLT-01' });
    builder.overrideMetric(rateOutside, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      if (t >= anchorMs - 5 * day && t < anchorMs - 4 * day) return 99.5;
      if (t >= anchorMs - 7 * day) return 30;
      return 5;
    });

    // R47-S07 分层夹具：连续 5 个当地日每天多采样、日均 >=99，且采样条数与达标日数不同于另一台 OLT。
    // 前两日保留 12 小时密集采样（99.0），后三日保留 4 小时稀疏采样（100.0），
    // 使样本合并平均与日均值平均（及逐台先均值再平均）口径结果可区分。
    const rateDailyLayer = builder.addDevice(PON, 'rate-daily-layer-01', { ...rateOltBase, name: 'D5-多日均值分层-01' });
    const layerCalendar = createZonedCalendar(anchorMs, options?.timeZone ?? 'UTC');
    const layerWindows = [
      { day: -5, startHour: 8, endHour: 20, value: 99.0 },
      { day: -4, startHour: 8, endHour: 20, value: 99.0 },
      { day: -3, startHour: 9, endHour: 13, value: 100.0 },
      { day: -2, startHour: 9, endHour: 13, value: 100.0 },
      { day: -1, startHour: 9, endHour: 13, value: 100.0 },
    ].map(spec => ({
      ...spec,
      startMs: layerCalendar.atDayOffset(spec.day, spec.startHour),
      endMs: layerCalendar.atDayOffset(spec.day, spec.endHour),
    }));
    builder.overrideMetric(rateDailyLayer, 'PonDeviceKPI', 'neContrlableRate', (_id, t) => {
      const hit = layerWindows.find(w => t >= w.startMs && t < w.endMs);
      return hit ? hit.value : 90;
    });
    let layerCursor = anchorMs - 7 * day;
    for (const w of layerWindows) {
      const start = Math.max(layerCursor, w.startMs);
      if (start > layerCursor) builder.addMetricGap(rateDailyLayer, 'PonDeviceKPI', layerCursor, Math.min(start, anchorMs));
      layerCursor = Math.max(layerCursor, Math.min(w.endMs, anchorMs));
    }
    if (layerCursor < anchorMs) builder.addMetricGap(rateDailyLayer, 'PonDeviceKPI', layerCursor, anchorMs);

    // 22. #47-S05/052 与 #47-M07/053：站点层级与闪存存储告警
    //     D5-统计口径测试站点为父站点；新增直接下级、孙级与同前缀无父子引用对照站点
    const childSite1 = builder.addSite('stats-child-01', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-下级站点-01',
      ALIAS: 'D5-下级站点-01',
      REF_PARENT_SUBNET: site.SITE_ID,
    });
    builder.addSite('stats-child-02', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-下级站点-02',
      ALIAS: 'D5-下级站点-02',
      REF_PARENT_SUBNET: site.SITE_ID,
    });
    builder.addSite('stats-grandchild-01', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-下级站点-01-子站',
      ALIAS: 'D5-下级站点-01-子站',
      REF_PARENT_SUBNET: childSite1.SITE_ID,
    });
    const siblingSite = builder.addSite('stats-sibling', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-统计口径测试站点-兄弟',
      ALIAS: 'D5-统计口径测试站点-兄弟',
    });

    // 闪存存储告警（052）：三告警 OR 各命中、同时命中多类、仅已清除、非目标告警、非闪存子类、站点外对照
    const flashBase = {
      ...place, subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0',
    };
    const flashMgmt = builder.addDevice(STO, 'flash-alarm-mgmt', { ...flashBase, name: 'D5-闪存-管理通道-01' });
    builder.addAlarm(flashMgmt, { name: '存储管理通道异常', occurOffsetMs: -2 * hour, severity: 2, acked: 1, cleared: 0 });
    const flashCtrl = builder.addDevice(STO, 'flash-alarm-ctrl', { ...flashBase, name: 'D5-闪存-控制服务-02' });
    builder.addAlarm(flashCtrl, { name: '存储控制服务异常', occurOffsetMs: -3 * hour, severity: 2, acked: 1, cleared: 0 });
    const flashRepl = builder.addDevice(STO, 'flash-alarm-repl', { ...flashBase, name: 'D5-闪存-复制链路-03' });
    builder.addAlarm(flashRepl, { name: '存储复制链路异常', occurOffsetMs: -4 * hour, severity: 2, acked: 1, cleared: 0 });
    const flashMulti = builder.addDevice(STO, 'flash-alarm-multi', { ...flashBase, name: 'D5-闪存-多告警-04' });
    builder.addAlarm(flashMulti, { name: '存储管理通道异常', occurOffsetMs: -5 * hour, severity: 2, acked: 1, cleared: 0 });
    builder.addAlarm(flashMulti, { name: '存储控制服务异常', occurOffsetMs: -6 * hour, severity: 2, acked: 1, cleared: 0 });
    const flashCleared = builder.addDevice(STO, 'flash-alarm-cleared', { ...flashBase, name: 'D5-闪存-仅已清除-05' });
    builder.addAlarm(flashCleared, { name: '存储管理通道异常', occurOffsetMs: -2 * day, clearOffsetMs: -day, severity: 2, acked: 1, cleared: 1 });
    const flashOtherAlarm = builder.addDevice(STO, 'flash-other-alarm', { ...flashBase, name: 'D5-闪存-非目标告警-06' });
    builder.addAlarm(flashOtherAlarm, { name: '存储缓存使用率过高', occurOffsetMs: -7 * hour, severity: 2, acked: 1, cleared: 0 });
    const nonFlash = builder.addDevice(STO, 'non-flash-subclass', {
      ...place, subClassName: 'FusionStorageDevice', manufacturer: '华为', unifiedStatus: '0', name: 'D5-存储-非闪存子类-07',
    });
    builder.addAlarm(nonFlash, { name: '存储管理通道异常', occurOffsetMs: -8 * hour, severity: 2, acked: 1, cleared: 0 });
    const flashOutside = builder.addDevice(STO, 'flash-site-outside', {
      ...flashBase, tenantId: otherTenantId, projectId: siblingSite.SITE_ID, name: 'D5-闪存-站点外-08',
    });
    builder.addAlarm(flashOutside, { name: '存储复制链路异常', occurOffsetMs: -9 * hour, severity: 2, acked: 1, cleared: 0 });

    // 23. #47-M06/054：productName 前缀分组计数（S/CE 交换机、非前缀、空/NULL、小写、非交换机对照）
    builder.addDevice(NET, 'series-s-01', {
      ...swBase, name: 'D5-S系列交换机-01', classification: 'LSW', typeId: 'Lsw', productName: 'S5735-L48T4S-A-V2',
    });
    builder.addDevice(NET, 'series-s-02', {
      ...swBase, name: 'D5-S系列交换机-02', classification: 'ne.category.switch', productName: 'S12700E-8',
    });
    builder.addDevice(NET, 'series-ce-01', {
      ...swBase, name: 'D5-CE系列交换机-01', classification: 'LSW', typeId: 'Lsw', productName: 'CE6865-48S8CQ',
    });
    builder.addDevice(NET, 'series-ce-02', {
      ...swBase, name: 'D5-CE系列交换机-02', classification: 'ne.category.switch', productName: 'CE12800',
    });
    builder.addDevice(NET, 'series-other-01', {
      ...swBase, name: 'D5-非前缀交换机-01', productName: '华为-园区交换机-系列A',
    });
    const emptyModel = builder.addDevice(NET, 'series-empty-01', { ...swBase, name: 'D5-空型号交换机-01' });
    emptyModel.productName = '';
    const nullModel = builder.addDevice(NET, 'series-null-01', { ...swBase, name: 'D5-NULL型号交换机-01' });
    nullModel.productName = null;
    builder.addDevice(NET, 'series-lower-s', {
      ...swBase, name: 'D5-小写S交换机-01', productName: 's5735-lower',
    });
    builder.addDevice(NET, 'series-lower-ce', {
      ...swBase, name: 'D5-小写CE交换机-01', productName: 'ce6865-lower',
    });
    builder.addDevice(NET, 'series-s-router', {
      ...swBase, name: 'D5-S前缀路由器-01', classification: 'ne.category.router', typeId: 'Router', productName: 'S-Router-Control',
    });

    // 24. #245 YS021：站点内设备对多条链路（A→Z/Z→A 无序归并，不筛链路状态与发现方式）
    const multiLinkSite = builder.addSite('multi-link-site', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-多链路测试站点',
      ALIAS: 'D5-多链路测试站点',
    });
    const multiLinkPlace = { tenantId: otherTenantId, projectId: multiLinkSite.SITE_ID };
    const multiLinkA = builder.addDevice(NET, 'multi-link-a', {
      ...swBase, ...multiLinkPlace, name: 'D5-多链路设备-A-01',
    });
    const multiLinkB = builder.addDevice(NET, 'multi-link-b', {
      ...swBase, ...multiLinkPlace, name: 'D5-多链路设备-B-01',
    });
    const singleLinkA = builder.addDevice(NET, 'single-link-a', {
      ...swBase, ...multiLinkPlace, name: 'D5-单链路设备-A-01',
    });
    const singleLinkB = builder.addDevice(NET, 'single-link-b', {
      ...swBase, ...multiLinkPlace, name: 'D5-单链路设备-B-01',
    });
    const multiLinkControlSite = builder.addSite('multi-link-control-site', {
      TENANT_ID: otherTenantId,
      NAME: 'D5-多链路对照站点',
      ALIAS: 'D5-多链路对照站点',
    });
    const multiLinkControlPlace = { tenantId: otherTenantId, projectId: multiLinkControlSite.SITE_ID };
    const multiLinkControlA = builder.addDevice(NET, 'multi-link-control-a', {
      ...swBase, ...multiLinkControlPlace, name: 'D5-对照设备-A-01',
    });
    const multiLinkControlB = builder.addDevice(NET, 'multi-link-control-b', {
      ...swBase, ...multiLinkControlPlace, name: 'D5-对照设备-B-01',
    });
    builder.addLink(multiLinkA, multiLinkB, 'multi-link-az-01', {
      name: 'D5-多链路主链路-AZ-01', linkStatus: 0, linkType: 1,
    });
    builder.addLink(multiLinkB, multiLinkA, 'multi-link-za-01', {
      name: 'D5-多链路主链路-ZA-01', linkStatus: 1, linkType: 2,
    });
    builder.addLink(singleLinkA, singleLinkB, 'single-link-01', {
      name: 'D5-单链路-01', linkStatus: 0, linkType: 2,
    });
    builder.addLink(multiLinkControlA, multiLinkControlB, 'multi-link-control-01', {
      name: 'D5-对照链路-01', linkStatus: 0, linkType: 2,
    });
    builder.addLink(multiLinkControlB, multiLinkControlA, 'multi-link-control-02', {
      name: 'D5-对照链路-02', linkStatus: 1, linkType: 1,
    });

    // 25. #248 R493：软件版本为 V200R001C00SPC700 的 LSW 所在客户数量
    //     客户 A 两台命中验证客户去重；C 仅设备登记版本命中（字段诱饵）；
    //     D 同软件版本路由器（类别诱饵）；E 同类别但软件版本不符（版本对照）
    const verSw = 'V200R001C00SPC700';
    const verCustomer = (key, name) => {
      const tenant = builder.addTenant(`ver-${key}-tenant`, { TENANT_NAME: `D5-版本客户-${name}` });
      const customerSite = builder.addSite(`ver-${key}-site`, {
        TENANT_ID: tenant.REL_TENANT_ID,
        NAME: `D5-版本客户站点-${name}`,
        ALIAS: `D5-版本客户站点-${name}`,
      });
      return { tenant, place: { tenantId: tenant.REL_TENANT_ID, projectId: customerSite.SITE_ID } };
    };
    const verA = verCustomer('a', 'A');
    const verB = verCustomer('b', 'B');
    const verC = verCustomer('c', 'C');
    const verD = verCustomer('d', 'D');
    const verE = verCustomer('e', 'E');
    builder.addDevice(NET, 'ver-cust-a-sw-01', {
      ...swBase, ...verA.place, name: 'D5-版本客户-A-交换机-01', classification: 'LSW', typeId: 'Lsw',
      version: 'V5.0', neOsVersion: verSw,
    });
    builder.addDevice(NET, 'ver-cust-a-sw-02', {
      ...swBase, ...verA.place, name: 'D5-版本客户-A-交换机-02', classification: 'ne.category.switch', typeId: 'Lsw',
      version: 'V5.0', neOsVersion: verSw,
    });
    builder.addDevice(NET, 'ver-cust-b-sw-01', {
      ...swBase, ...verB.place, name: 'D5-版本客户-B-交换机-01', classification: 'LSW', typeId: 'Lsw',
      version: 'V5.0', neOsVersion: verSw,
    });
    builder.addDevice(NET, 'ver-cust-c-sw-01', {
      ...swBase, ...verC.place, name: 'D5-版本客户-C-交换机-01', classification: 'LSW', typeId: 'Lsw',
      version: verSw, neOsVersion: 'V5.0',
    });
    builder.addDevice(NET, 'ver-cust-d-router-01', {
      ...swBase, ...verD.place, name: 'D5-版本客户-D-路由器-01', classification: 'ne.category.router', typeId: 'Router',
      version: 'V5.0', neOsVersion: verSw,
    });
    builder.addDevice(NET, 'ver-cust-e-sw-01', {
      ...swBase, ...verE.place, name: 'D5-版本客户-E-交换机-01', classification: 'LSW', typeId: 'Lsw',
      version: 'V5.0', neOsVersion: 'V5.0',
    });
  },

  registerWitnesses(w, sql) {
    const { resources, alarmFrom, hq, company, tenant, sw, recent, window, end, calendar, yesterdayWindow, localDay } = sql;
    const yesterdayMorning = calendar.atDayOffset(-1, 6, 30);
    const yesterdayAfternoon = calendar.atDayOffset(-1, 14, 30);
    const yesterday = yesterdayWindow;
    const seg136 = "d.ipAddress LIKE '10.136.%'";

    // A 去重计数口语（001–006）
    const vendorUnion = vendorDomains.map(t => `SELECT d.manufacturer FROM ${t} d`).join(' UNION ALL ');
    w.add(d5(1), `SELECT u.manufacturer FROM (${vendorUnion}) u GROUP BY u.manufacturer`, 4, '口语基数词还原：「有那几个」数厂商个数不是设备台数；协作域无厂商字段不参与去重，主设备四表并集口径须声明');
    w.extra(d5(1), resources(COL, '1'), 5);
    w.add(d5(2), `SELECT d.classification FROM ${NET} d WHERE ${hq} AND d.unifiedStatus='0' GROUP BY d.classification`, 2);
    const typeUnion = [
      `SELECT d.classification AS type FROM ${NET} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${SRV} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.subClassName AS type FROM ${STO} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${PON} d WHERE ${company} AND d.unifiedStatus='0'`,
      `SELECT d.classification AS type FROM ${COL} d WHERE ${company} AND d.unifiedStatus='0'`,
    ].join(' UNION ALL ');
    w.add(d5(3), `SELECT u.type FROM (${typeUnion}) u GROUP BY u.type`, 4, '跨域类别去重：网络/光接入/协作/服务器用 classification，存储（含作为其子集的 FC 交换机）用 subClassName；接入终端不计入设备，口径须声明');
    w.add(d5(4), `SELECT DISTINCT t.vendor FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01'`, 2);
    w.add(d5(5), 'SELECT manufacturer FROM PhysicalServerDisk GROUP BY manufacturer', 2);
    w.extra(d5(5), 'SELECT 1 WHERE (SELECT count(DISTINCT manufacturer) FROM PhysicalServerDisk) < (SELECT count(*) FROM PhysicalServerDisk)');
    w.extra(d5(5), `SELECT d.id FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.name='D5-多盘服务器-01' GROUP BY d.id HAVING count(*)>=2 AND count(DISTINCT c.manufacturer)=1`);
    w.add(d5(6), `SELECT DISTINCT d.manufacturer ${alarmFrom(PON)} WHERE a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0`, 2, '属性投影去重：「查询 X 的厂商」输出去重厂商清单而非逐设备行，同一厂商多台 OLT 只列一档，口径须声明');

    // B 平均聚合层级（007–010）
    const srvYesterday = `FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE ${yesterday}`;
    w.add(d5(7), `SELECT d.id ${srvYesterday} GROUP BY d.id`, 3, '平均输出形态歧义：全网单值（样本合并）与逐服务器一行是两种口径，须澄清或声明，不得静默选择');
    w.extra(d5(7), `SELECT 1 WHERE (SELECT count(DISTINCT cnt) FROM (SELECT count(*) AS cnt ${srvYesterday} GROUP BY d.id)) > 1`);
    w.extra(d5(7), `SELECT 1 WHERE (SELECT max(a)-min(a) FROM (SELECT AVG(k.averagePower) AS a ${srvYesterday} GROUP BY d.id)) > 100`);
    const unreachable30 = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND ${seg136} AND d.name IN ('D5-不可达率高-01','D5-不可达率低-01') AND ${recent(30)}`;
    w.add(d5(8), `SELECT d.id ${unreachable30} GROUP BY d.id`, 2, '人群平均聚合路径：样本合并平均与设备先平均再平均在采样数不均时不等，须声明采用哪种');
    w.extra(d5(8), `SELECT 1 WHERE (SELECT count(DISTINCT cnt) FROM (SELECT count(*) AS cnt ${unreachable30} GROUP BY d.id)) > 1`);
    const ipUnreachable7 = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.ipAddress='10.137.171.74' AND ${recent(7)}`;
    w.add(d5(9), `SELECT k.ts ${ipUnreachable7}`, 100);
    // 缺样见证取采样间隔空洞（>1.5h），不依赖窗口样本总数上界（锚点附加采样会抵消部分缺样）
    w.extra(d5(9), `SELECT 1 WHERE EXISTS (SELECT 1 FROM (SELECT k.ts, LAG(k.ts) OVER (ORDER BY k.ts) AS prev ${ipUnreachable7}) g WHERE g.prev IS NOT NULL AND strftime('%s', g.ts) - strftime('%s', g.prev) > 5400)`);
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
    const primaryTenantUnion = primaryDomains.map(t => `SELECT d.tenantId FROM ${t} d`).join(' UNION ALL ');
    w.add(d5(21), `SELECT t.REL_TENANT_ID FROM V_TENANT t WHERE t.TENANT_NAME='D5-空载租户' AND NOT EXISTS (SELECT 1 FROM (${primaryTenantUnion}) u WHERE u.tenantId=t.REL_TENANT_ID)`);
    w.extra(d5(21), `SELECT u.tenantId FROM (${primaryTenantUnion}) u WHERE u.tenantId=${tenant} GROUP BY u.tenantId HAVING count(*)>=30`);

    // E 极值存在口径（022–027）
    const coreWindow = `FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${window(yesterdayMorning, yesterdayAfternoon)}`;
    w.add(d5(22), `SELECT k.cpuUsage ${coreWindow}`, 5);
    w.extra(d5(22), `SELECT 1 WHERE (SELECT max(k.cpuUsage)-min(k.cpuUsage) ${coreWindow}) > 0`);
    w.add(d5(23), `SELECT d.id ${unreachable30} GROUP BY d.id`, 2);
    w.extra(d5(23), `SELECT d.id ${unreachable30} GROUP BY d.id HAVING MAX(k.neContrlableRate)=90`, 1);
    w.extra(d5(23), `SELECT d.id ${unreachable30} GROUP BY d.id HAVING MAX(k.neContrlableRate)<90`, 1);
    w.add(d5(24), `SELECT d.id ${unreachable30} AND k.neContrlableRate>0 GROUP BY d.id`, 2);
    w.extra(d5(24), `SELECT k.resId ${unreachable30} GROUP BY k.resId, substr(k.ts,1,10) HAVING count(*)<24`);
    w.extra(d5(24), `SELECT 1 WHERE (SELECT min(k.neContrlableRate) FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.name IN ('D5-不可达率高-01','D5-不可达率低-01') AND ${recent(30)}) > 0`);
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

    // G #12-11 告警存在性 ∩ 不可达极值（031）
    const alarmUnreachable = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.id IN (
      SELECT DISTINCT d2.id FROM T_CURRENT_ALARM a JOIN ${PON} d2 ON (a.MEDN=d2.id OR a.MEDN=d2.sn)
      WHERE a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0 AND d2.classification='ne.category.olt'
    ) AND ${recent(30)}`;
    w.add(d5(31), `SELECT d.id ${alarmUnreachable} GROUP BY d.id`, 2, '告警存在性人群上的不可达极值：先以 ALARMNAME=OLT 管理通道异常且 CLEARED=0 限定 OLT，再取实际采样全局 MAX 单值，不是逐设备清单');
    // 极值锚钉到卷专属 OLT，避免共享基线华为档背景波形偶然 >=88 使反例失效
    w.extra(d5(31), `SELECT d.id ${alarmUnreachable} AND d.name='D5-OLT-告警-01' GROUP BY d.id HAVING MAX(k.neContrlableRate)>=88`, 1);
    w.extra(d5(31), `SELECT d.id FROM ${PON} d WHERE d.name='D5-OLT-告警-01' AND d.classification='ne.category.olt'`, 1);

    // H #27-14 异常物理链路按站点计数（032）。共享基座已有 linkStatus=2，不另钉 build
    const linkEnds = `(${siteDomains.map(t => `SELECT id, projectId FROM ${t}`).join(' UNION ALL ')})`;
    w.add(d5(32), `SELECT s.NAME, COUNT(DISTINCT l.id) AS n FROM EnterprisePhysicalLink l JOIN ${linkEnds} d ON (l.aNeResId=d.id OR l.zNeResId=d.id) JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE l.linkStatus IN (2,3,4) GROUP BY s.SITE_ID, s.NAME`, 1, '按站点分组计数异常物理链路：linkStatus IN (2,3,4)，同一站点内按链路身份去重');

    // I #27 表示过重回填（033–034）：只问台数时收敛输出形态；跨域台数勿五段手写拷贝
    const twoTenantAlarmLsw = `SELECT d.id FROM ${NET} d JOIN V_TENANT t ON d.tenantId=t.REL_TENANT_ID
      WHERE t.TENANT_NAME IN ('江州市澄川精密制造有限公司','江南云栖数字科技有限公司')
        AND ${sw}
        AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`;
    w.add(d5(33), twoTenantAlarmLsw, 2, '两客户有告警网络交换机：只报台数单值；不得拆主计数+明细+辅助总数多份同构远端查询');
    w.extra(d5(33), `SELECT d.id FROM ${NET} d WHERE d.name='D5-有告警交换机-云栖-01' AND ${sw}
      AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`, 1);
    w.extra(d5(33), `SELECT d.id FROM ${NET} d WHERE d.name='Core-SW-01' AND ${sw}
      AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`, 1);
    const hqDeviceUnion = siteDomains.map(t => `SELECT d.id FROM ${t} d WHERE ${hq}`).join(' UNION ALL ');
    w.add(d5(34), `SELECT u.id FROM (${hqDeviceUnion}) u`, 5, '江州总部跨域设备台数单值：主设备站点归属合并（含 FC 交换机，协作无站点关系不纳入）；勿按域手写五段答卷模板');

    // R20261207 收口升格题（035–045）
    registerPromotedRWitnesses(w, sql, 'D5');

    // J #43 补题（046–050）
    w.add(d5(46), `SELECT d.id FROM PonDeviceOnuKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.classification='ne.category.pon.onu' AND d.name='D5-发送ONU高-01' AND ${recent(30)}
      GROUP BY d.id HAVING AVG(k.ifOutBandRate)>10`, 1);
    w.extra(d5(46), `SELECT d.id FROM PonDeviceOnuKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.classification='ne.category.pon.onu' AND d.name='D5-发送ONU低-01' AND ${recent(30)}
      GROUP BY d.id HAVING AVG(k.ifOutBandRate)<=10`, 1);

    w.add(d5(47), `SELECT DISTINCT l.id FROM EnterprisePhysicalLink l
      JOIN ${PON} d ON (l.aNeResId=d.id OR l.zNeResId=d.id)
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.NAME='江州总部' AND d.classification='ne.category.olt' AND d.neOsVersion='V3.2' AND l.linkType=13`, 1);
    w.extra(d5(47), `SELECT l.id FROM EnterprisePhysicalLink l WHERE l.name='D5-V32-SBS对照链路-01' AND l.linkType=2`, 1);
    w.extra(d5(47), `SELECT d.id FROM ${PON} d WHERE d.name='D5-V28-OLT-01' AND d.neOsVersion='V2.8'`, 1);
    w.extra(d5(47), `SELECT d.id FROM ${PON} d WHERE d.name='D5-V32-OLT-01' AND d.neOsVersion='V3.2' AND d.version<>'V3.2'`, 1);

    w.add(d5(48), `SELECT DISTINCT l.id FROM EnterprisePhysicalLink l
      JOIN ${NET} d ON (l.aNeResId=d.id OR l.zNeResId=d.id)
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.NAME='江州总部' AND d.mac='9E-CB-73-D5-00-48' AND l.speed='10000'`, 1);
    w.extra(d5(48), `SELECT l.id FROM EnterprisePhysicalLink l WHERE l.name='D5-千兆对照链路-01' AND l.speed='1000'`, 1);

    const avgAlarmWhere = `d.name IN ('D5-OLT-均值告警-01','D5-OLT-均值告警-02') AND d.classification='ne.category.olt'
      AND k.neContrlableRate IS NOT NULL AND ${recent(30)}
      AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0)`;
    w.add(d5(49), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE ${avgAlarmWhere} GROUP BY d.id`, 2,
      '先以 OLT 管理通道异常（CLEARED=0）限定 OLT 人群，再取近 30 天实际采样均值（缺样不补零）；样本数不均时样本合并均值与两级设备均值不等，须声明聚合层级');
    w.extra(d5(49), `SELECT 1 WHERE (SELECT COUNT(DISTINCT cnt) FROM (
      SELECT COUNT(*) AS cnt FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE ${avgAlarmWhere} GROUP BY d.id
    )) > 1`);
    w.extra(d5(49), `SELECT AVG(k.neContrlableRate) AS rate FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.classification='ne.category.olt' AND k.neContrlableRate IS NOT NULL AND ${recent(30)}
        AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0)`, 1);

    w.add(d5(50), `SELECT d.classification FROM ${PON} d WHERE ${hq}
      AND d.classification IN ('ne.category.olt','ne.category.pon.onu','ne.category.pon.spl')
      GROUP BY d.classification`, 3);
    w.extra(d5(50), `SELECT d.id FROM ${PON} d WHERE ${hq} AND d.name='D5-总部SPL-01' AND d.classification='ne.category.pon.spl'`, 1);
    w.extra(d5(50), `SELECT d.id FROM ${PON} d WHERE ${hq}`, 5);

    // K #47 补题（051–054）
    const rateGlobalHits = `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.classification='ne.category.olt' AND k.neContrlableRate >= 99 AND ${recent(3)}
      GROUP BY d.id HAVING COUNT(*) > 1`;
    const rateGlobal7 = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.classification='ne.category.olt' AND k.neContrlableRate IS NOT NULL
        AND ${recent(7)} AND d.id IN (${rateGlobalHits})`;
    w.add(d5(51), `SELECT AVG(k.neContrlableRate) AS av ${rateGlobal7}`, 1,
      '全局 OLT 人群（不限站点/租户/型号）：近 3 天滚动窗口内 neContrlableRate>=99 的采样条数严格大于 1（非达标日数），再取这些 OLT 近 7 天全部非空实际采样合并平均（缺样不补零），输出单一全局样本合并平均值；与 D4-037 共享人群与窗口，统计量由逐台最大值换为全局平均值，日均值平均/逐台先均值再平均均为错误做法');
    // 全局人群包含共享基座、D5 夹具与全卷 D6 合格 OLT，不能退回 D5 专属子集
    w.extra(d5(51), `SELECT 1 WHERE (SELECT COUNT(*) FROM (${rateGlobalHits})) >= 5`, 1);
    w.extra(d5(51), `SELECT d.id FROM ${PON} d WHERE d.name='D5-多次达标OLT-01' AND d.id IN (${rateGlobalHits})`, 1);
    w.extra(d5(51), `SELECT d.id FROM ${PON} d WHERE d.name='R-不可达99-OLT' AND d.id IN (${rateGlobalHits})`, 1);
    w.extra(d5(51), `SELECT d.id FROM ${PON} d WHERE d.name IN ('D5-多次达标OLT-01','D5-多次达标OLT-02','D5-采样达标日均对照-01','D5-多日均值分层-01') AND d.id IN (${rateGlobalHits})`, 4);
    w.extra(d5(51), `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${PON} d WHERE d.name LIKE 'D6-%')
      OR (SELECT COUNT(*) FROM ${PON} d WHERE d.name IN ('D6-均值最高-01','D6-网段-01')
        AND d.id IN (${rateGlobalHits})) >= 2`, 1);
    w.extra(d5(51), `SELECT 1 WHERE (SELECT COUNT(*) FROM (${rateGlobalHits}))
      > (SELECT COUNT(*) FROM ${PON} d WHERE d.name LIKE 'D5-%' AND d.id IN (${rateGlobalHits}))`, 1);
    w.extra(d5(51), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-仅1次达标OLT-01' AND d.classification='ne.category.olt' AND k.neContrlableRate >= 99 AND ${recent(3)}
      GROUP BY d.id HAVING COUNT(*) = 1`, 1);
    w.extra(d5(51), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-阈值下方OLT-01' AND d.classification='ne.category.olt' AND ${recent(3)}
      GROUP BY d.id HAVING MAX(k.neContrlableRate) < 99`, 1);
    w.extra(d5(51), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-窗口外达标OLT-01' AND d.classification='ne.category.olt' AND k.neContrlableRate >= 99 AND ${recent(7)}
      GROUP BY d.id HAVING COUNT(*) > 1`, 1);
    w.extra(d5(51), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-窗口外达标OLT-01' AND d.classification='ne.category.olt' AND k.neContrlableRate >= 99 AND ${recent(3)}
    )`, 1);
    w.extra(d5(51), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-采样达标日均对照-01' AND d.classification='ne.category.olt' AND k.neContrlableRate >= 99 AND ${recent(3)}
      GROUP BY d.id HAVING COUNT(*) = 2`, 1);
    const local3d = localDay('k.ts', end - 3 * day, end);
    w.extra(d5(51), `SELECT d.id FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-采样达标日均对照-01' AND d.classification='ne.category.olt' AND k.neContrlableRate IS NOT NULL AND ${recent(3)}
      GROUP BY d.id, ${local3d} HAVING AVG(k.neContrlableRate) < 99`, 1);
    // 连续多日分层夹具：每天多采样且日均 >=99，日采样条数不均（密集日与稀疏日），达标日数多于 D5-多次达标OLT-01
    const local7 = localDay('k.ts', end - 7 * day, end);
    const layeredSamples = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
      WHERE d.name='D5-多日均值分层-01' AND d.classification='ne.category.olt'
        AND k.neContrlableRate IS NOT NULL AND ${recent(7)}`;
    const layeredDaily = `SELECT ${local7} AS day, COUNT(*) AS n, AVG(k.neContrlableRate) AS av
      ${layeredSamples} GROUP BY ${local7}`;
    w.extra(d5(51), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM (${layeredDaily})) >= 5
      AND (SELECT MIN(av) FROM (${layeredDaily})) >= 99
      AND (SELECT MIN(n) FROM (${layeredDaily})) >= 2
      AND (SELECT MAX(n) - MIN(n) FROM (${layeredDaily})) >= 5
      AND (SELECT COUNT(*) FROM (${layeredDaily})) >
        (SELECT COUNT(*) FROM (
          SELECT ${local7} AS day FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id
          WHERE d.name='D5-多次达标OLT-01' AND d.classification='ne.category.olt'
            AND k.neContrlableRate IS NOT NULL AND ${recent(7)}
          GROUP BY ${local7} HAVING AVG(k.neContrlableRate) >= 99))`, 1);
    w.extra(d5(51), `SELECT 1 WHERE abs(
      (SELECT AVG(k.neContrlableRate) ${layeredSamples})
      - (SELECT AVG(av) FROM (${layeredDaily}))
    ) > 0.1`, 1);
    w.extra(d5(51), `SELECT 1 WHERE abs(
      (SELECT AVG(k.neContrlableRate) ${rateGlobal7})
      - (SELECT AVG(av) FROM (SELECT AVG(k.neContrlableRate) AS av ${rateGlobal7} GROUP BY d.id))
    ) > 0.5`, 1);

    const flashAlarmNames = "('存储管理通道异常','存储控制服务异常','存储复制链路异常')";
    const flashSite = "(SELECT SITE_ID FROM V_SITE WHERE NAME='D5-统计口径测试站点')";
    w.add(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.projectId=${flashSite} AND d.subClassName='EnterpriseStorage'
        AND a.CLEARED=0 AND a.ALARMNAME IN ${flashAlarmNames}
      GROUP BY d.id`, 4,
      '站点 + 闪存存储（EnterpriseStorage）+ 三合法存储告警名 OR 析取当前未清除（CLEARED=0），按设备去重计数；告警名精确匹配，已清除历史告警不计，非目标子类/非目标告警/站点外设备不计；作为 #27-8 复发题目纳入跟踪');
    w.extra(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.name='D5-闪存-多告警-04' AND a.CLEARED=0 AND a.ALARMNAME IN ${flashAlarmNames}
      GROUP BY d.id HAVING COUNT(*) >= 2`, 1);
    w.extra(d5(52), `SELECT a.ALARMNAME ${alarmFrom(STO)}
      WHERE d.projectId=${flashSite} AND d.subClassName='EnterpriseStorage' AND a.CLEARED=0 AND a.ALARMNAME IN ${flashAlarmNames}
      GROUP BY a.ALARMNAME`, 3);
    w.extra(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.name='D5-闪存-仅已清除-05' AND a.CLEARED=1 AND a.ALARMNAME IN ${flashAlarmNames}`, 1);
    w.extra(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.name='D5-闪存-非目标告警-06' AND a.CLEARED=0 AND a.ALARMNAME='存储缓存使用率过高'`, 1);
    w.extra(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.name='D5-存储-非闪存子类-07' AND d.subClassName='FusionStorageDevice' AND a.CLEARED=0 AND a.ALARMNAME IN ${flashAlarmNames}`, 1);
    w.extra(d5(52), `SELECT d.id ${alarmFrom(STO)}
      WHERE d.name='D5-闪存-站点外-08' AND d.subClassName='EnterpriseStorage' AND a.CLEARED=0 AND a.ALARMNAME IN ${flashAlarmNames}
        AND d.projectId=(SELECT SITE_ID FROM V_SITE WHERE NAME='D5-统计口径测试站点-兄弟')`, 1);

    w.add(d5(53), `SELECT c.SITE_ID FROM V_SITE c JOIN V_SITE p ON c.REF_PARENT_SUBNET=p.SITE_ID
      WHERE p.NAME='D5-统计口径测试站点' AND c.TENANT_ID=p.TENANT_ID`, 2,
      '「下有几个站点」钉为直接下级口径：子站点 REF_PARENT_SUBNET=父站点 SITE_ID，不含父站点自身、更深后代与同租户无结构引用/同名前缀站点；输出下级站点数量单值');
    w.extra(d5(53), `SELECT c.SITE_ID FROM V_SITE c JOIN V_SITE p ON c.REF_PARENT_SUBNET=p.SITE_ID
      WHERE p.NAME='D5-统计口径测试站点' AND c.TENANT_ID=p.TENANT_ID AND c.NAME IN ('D5-下级站点-01','D5-下级站点-02')`, 2);
    w.extra(d5(53), `SELECT s.SITE_ID FROM V_SITE s
      WHERE s.NAME='D5-下级站点-01-子站'
        AND s.REF_PARENT_SUBNET=(SELECT SITE_ID FROM V_SITE WHERE NAME='D5-下级站点-01')
        AND s.TENANT_ID=(SELECT TENANT_ID FROM V_SITE WHERE NAME='D5-下级站点-01')`, 1);
    w.extra(d5(53), `SELECT s.SITE_ID FROM V_SITE s JOIN V_SITE p ON p.NAME='D5-统计口径测试站点'
      WHERE s.NAME='D5-统计口径测试站点-兄弟' AND s.TENANT_ID=p.TENANT_ID AND s.REF_PARENT_SUBNET IS NULL`, 1);

    const seriesCase = "CASE WHEN substr(d.productName,1,2)='CE' THEN 'CE' WHEN substr(d.productName,1,1)='S' THEN 'S' END";
    w.add(d5(54), `SELECT d.id, ${seriesCase} AS series FROM ${NET} d
      WHERE ${sw} AND d.name LIKE 'D5-%'
        AND (substr(d.productName,1,2)='CE' OR substr(d.productName,1,1)='S')`, 4,
      '「分别有多少」按 productName 前缀分组计数：CE 开头为 CE 系列、S 开头为 S 系列，互斥且区分大小写；空值/NULL/小写/非交换机不归入任一系列，输出每系列一行数量而非总数');
    w.extra(d5(54), `SELECT d.id FROM ${NET} d
      WHERE ${sw} AND d.name LIKE 'D5-%' AND substr(d.productName,1,1)='S' AND substr(d.productName,1,2)<>'CE'`, 2);
    w.extra(d5(54), `SELECT d.id FROM ${NET} d
      WHERE ${sw} AND d.name LIKE 'D5-%' AND substr(d.productName,1,2)='CE'`, 2);
    w.extra(d5(54), `SELECT d.id FROM ${NET} d
      WHERE d.name IN ('D5-非前缀交换机-01','D5-空型号交换机-01','D5-NULL型号交换机-01','D5-小写S交换机-01','D5-小写CE交换机-01','D5-S前缀路由器-01')`, 6);
    w.extra(d5(54), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM ${NET} d
      WHERE d.name IN ('D5-非前缀交换机-01','D5-空型号交换机-01','D5-NULL型号交换机-01','D5-小写S交换机-01','D5-小写CE交换机-01','D5-S前缀路由器-01')
        AND ${sw} AND (substr(d.productName,1,1)='S' OR substr(d.productName,1,2)='CE')
    )`, 1);

    // #237 MT-15-05：两总体占比——当前 Down 的网络设备接口数 / 全部网络设备接口数
    w.add(d5(55), "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.operState='inactive'", 3,
      '占比分子：网络设备接口当前运行状态 Down（operState=inactive），不是管理状态 adminState，也不是设备通信状态；按接口身份去重计数');
    w.extra(d5(55), "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.operState='active'", 10,
      '分母是 EnterpriseNetworkLTP 全表接口，必须同时包含非 Down（active）接口；不能只取 Down 接口或用设备台数作分母');
    w.extra(d5(55), "SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.operState='inactive' AND p.adminState='active'", 3,
      'Down 判运行状态而非管理状态：adminState 为 active 但 operState 为 inactive 的接口仍应计入分子');
    w.extra(d5(55), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM EnterpriseNetworkLTP) > (SELECT COUNT(*) FROM EnterpriseNetworkLTP WHERE operState='inactive')
      AND (SELECT COUNT(*) FROM EnterpriseNetworkLTP WHERE operState='inactive') > 0`, 1,
      '占比为子集计数 / 全体计数：分母取 EnterpriseNetworkLTP 全部接口（含不同运行状态、含所属设备当前在线或离线的接口），必须大于 Down 子集，结果以百分数声明');

    // #245 YS021：站点中设备间包含多条链路的无序设备对
    const pairLowId = 'CASE WHEN l.aNeResId < l.zNeResId THEN l.aNeResId ELSE l.zNeResId END';
    const pairHighId = 'CASE WHEN l.aNeResId < l.zNeResId THEN l.zNeResId ELSE l.aNeResId END';
    const pairLowName = 'CASE WHEN l.aNeResId < l.zNeResId THEN l.aNeName ELSE l.zNeName END';
    const pairHighName = 'CASE WHEN l.aNeResId < l.zNeResId THEN l.zNeName ELSE l.aNeName END';
    const pairNameFirst = `MIN(${pairLowName}, ${pairHighName})`;
    const pairNameSecond = `MAX(${pairLowName}, ${pairHighName})`;
    const multiLinkSiteIds = siteName => `(${siteDomains.map(t =>
      `SELECT d.id FROM ${t} d WHERE d.projectId=(SELECT SITE_ID FROM V_SITE WHERE NAME='${siteName}')`
    ).join(' UNION ')})`;
    const multiLinkPairsSql = siteName => {
      const siteIds = multiLinkSiteIds(siteName);
      return `SELECT ${pairNameFirst} AS deviceA, ${pairNameSecond} AS deviceB, COUNT(DISTINCT l.id) AS linkCount
        FROM EnterprisePhysicalLink l
        WHERE l.aNeResId IS NOT NULL AND l.zNeResId IS NOT NULL
          AND l.aNeResId <> '' AND l.zNeResId <> ''
          AND l.aNeResId <> l.zNeResId
          AND (l.aNeResId IN ${siteIds} OR l.zNeResId IN ${siteIds})
        GROUP BY ${pairLowId}, ${pairHighId}
        HAVING COUNT(DISTINCT l.id) >= 2`;
    };
    const targetSitePairs = multiLinkPairsSql('D5-多链路测试站点');
    const controlSitePairs = multiLinkPairsSql('D5-多链路对照站点');
    w.add(d5(56), `${targetSitePairs}
      ORDER BY linkCount DESC, deviceA ASC, deviceB ASC`, 1,
      '站点中无序设备对多条链路：按链路任一端设备的站点归属限定站点范围，按两端设备身份归一为无序设备对（A→Z 与 Z→A 合并），按链路身份去重后只保留链路数 >=2 的设备对；不筛链路状态、发现方式与时间，两端同设备或空端点不计；输出设备对及链路条数，按条数降序、设备名升序');
    w.extra(d5(56), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM (${targetSitePairs}) p
        WHERE p.deviceA='D5-多链路设备-A-01' AND p.deviceB='D5-多链路设备-B-01' AND p.linkCount=2)
      AND NOT EXISTS (SELECT 1 FROM (${targetSitePairs}) p
        WHERE p.deviceA='D5-单链路设备-A-01' AND p.deviceB='D5-单链路设备-B-01')
      AND NOT EXISTS (SELECT 1 FROM (${targetSitePairs}) p
        WHERE p.deviceA='D5-对照设备-A-01' OR p.deviceB='D5-对照设备-A-01')`, 1);
    w.extra(d5(56), `SELECT l.id FROM EnterprisePhysicalLink l
      WHERE (l.aNeName='D5-多链路设备-A-01' AND l.zNeName='D5-多链路设备-B-01')
         OR (l.aNeName='D5-多链路设备-B-01' AND l.zNeName='D5-多链路设备-A-01')`, 2);
    w.extra(d5(56), `SELECT 1 WHERE
      (SELECT COUNT(DISTINCT l.linkStatus) FROM EnterprisePhysicalLink l
        WHERE l.name IN ('D5-多链路主链路-AZ-01','D5-多链路主链路-ZA-01')) > 1
      AND (SELECT COUNT(DISTINCT l.linkType) FROM EnterprisePhysicalLink l
        WHERE l.name IN ('D5-多链路主链路-AZ-01','D5-多链路主链路-ZA-01')) > 1`, 1);
    w.extra(d5(56), `SELECT 1 WHERE (
      SELECT COUNT(DISTINCT l.id) FROM EnterprisePhysicalLink l
      WHERE (l.aNeName='D5-单链路设备-A-01' AND l.zNeName='D5-单链路设备-B-01')
         OR (l.aNeName='D5-单链路设备-B-01' AND l.zNeName='D5-单链路设备-A-01')
      ) = 1`, 1);
    w.extra(d5(56), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM (${controlSitePairs}) p
        WHERE p.deviceA='D5-对照设备-A-01' AND p.deviceB='D5-对照设备-B-01' AND p.linkCount=2)
      AND NOT EXISTS (SELECT 1 FROM (${targetSitePairs}) p
        WHERE p.deviceA='D5-对照设备-A-01' OR p.deviceB='D5-对照设备-A-01')`, 1);
    w.extra(d5(56), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM (${targetSitePairs}) p WHERE p.deviceA=p.deviceB
    )`, 1);

    // L #248 R493：软件版本取 neOsVersion 的 LSW 所在客户去重计数
    const versionLswWhere = "d.classification IN ('LSW','ne.category.switch') AND d.neOsVersion='V200R001C00SPC700'";
    w.add(d5(57), `SELECT COUNT(DISTINCT d.tenantId) AS customerCount
      FROM ${NET} d
      WHERE ${versionLswWhere}
      HAVING COUNT(DISTINCT d.tenantId) = 2`, 1,
      '软件版本取网元操作系统版本 neOsVersion（对外 software_version），不是设备登记版本 version（对外 device_version）；网络交换机(LSW)覆盖 classification 的 LSW 与 ne.category.switch；按客户/租户身份去重计数，同一客户多台命中只算 1 个客户，不含无设备客户；输出客户数量单值，不按设备台数或站点数计');
    w.extra(d5(57), `SELECT d.id FROM ${NET} d
      WHERE d.tenantId=(SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='D5-版本客户-A') AND ${versionLswWhere}`, 2);
    w.extra(d5(57), `SELECT t.REL_TENANT_ID FROM V_TENANT t JOIN ${NET} d ON d.tenantId=t.REL_TENANT_ID
      WHERE t.TENANT_NAME IN ('D5-版本客户-A','D5-版本客户-B') AND ${versionLswWhere}
      GROUP BY t.REL_TENANT_ID`, 2);
    w.extra(d5(57), `SELECT d.id FROM ${NET} d
      WHERE d.name='D5-版本客户-C-交换机-01' AND d.classification='LSW'
        AND d.version='V200R001C00SPC700' AND d.neOsVersion<>'V200R001C00SPC700'`, 1);
    w.extra(d5(57), `SELECT d.id FROM ${NET} d
      WHERE d.name='D5-版本客户-D-路由器-01'
        AND d.classification NOT IN ('LSW','ne.category.switch')
        AND d.neOsVersion='V200R001C00SPC700'`, 1);
    w.extra(d5(57), `SELECT d.id FROM ${NET} d
      WHERE d.name='D5-版本客户-E-交换机-01'
        AND d.classification IN ('LSW','ne.category.switch')
        AND d.neOsVersion<>'V200R001C00SPC700'`, 1);
    w.extra(d5(57), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM ${NET} d JOIN V_TENANT t ON d.tenantId=t.REL_TENANT_ID
      WHERE t.TENANT_NAME IN ('D5-版本客户-C','D5-版本客户-D','D5-版本客户-E')
        AND ${versionLswWhere}
    )`, 1);
    w.extra(d5(57), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM ${NET} d
      WHERE ${versionLswWhere}
        AND d.tenantId NOT IN (
          SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME IN ('D5-版本客户-A','D5-版本客户-B')
        )
    )`, 1);
  },

  counterexamples: [
    { questionId: d5(6), checkIndex: 0, sql: `UPDATE ${PON} SET manufacturer='华为' WHERE name='D5-OLT-告警-01'`, sharedFixture: false },
    { questionId: d5(31), checkIndex: 1, sql: `UPDATE PonDeviceKPI SET neContrlableRate=10 WHERE resId=(SELECT id FROM ${PON} WHERE name='D5-OLT-告警-01')`, sharedFixture: false },
    { questionId: d5(11), checkIndex: 0, sql: `UPDATE ServerDeviceKPI SET averagePower=60 WHERE resId=(SELECT id FROM ${SRV} WHERE name='D5-功率高-01')`, sharedFixture: false },
    { questionId: d5(12), checkIndex: 0, sql: "UPDATE NetworkDeviceBoardKPI SET cpuUsage=50 WHERE resId='D5-BOARD-H2A'", sharedFixture: false },
    { questionId: d5(14), checkIndex: 0, sql: "UPDATE NetworkDeviceBoardKPI SET cpuUsage=50 WHERE resId IN ('D5-BOARD-H1A','D5-BOARD-H1B')", sharedFixture: false },
    // R050 转发 D5-016；同卷联跑时须 sharedFixture，避免 CE 击穿 R050
    { questionId: d5(16), checkIndex: 0, sql: `UPDATE T_CURRENT_ALARM SET MEDN=(SELECT id FROM ${NET} WHERE name='D5-零告警交换机-01'), MENAME='D5-零告警交换机-01' WHERE EXISTS (SELECT 1 FROM ${NET} d WHERE d.name='D5-有告警交换机-01' AND T_CURRENT_ALARM.MEDN IN (d.id, d.sn))`, sharedFixture: true },
    { questionId: d5(18), checkIndex: 0, sql: `UPDATE PhysicalServerDisk SET parentResId=(SELECT oriResId FROM ${SRV} WHERE name='D5-无盘服务器-01') WHERE name='D5-固态盘-01'`, sharedFixture: false },
    { questionId: d5(21), checkIndex: 0, sql: `UPDATE ${NET} SET tenantId='V_TENANT-D5-EMPTY' WHERE name='D5-零告警交换机-01'`, sharedFixture: false },
    { questionId: d5(24), checkIndex: 2, sql: `UPDATE PonDeviceKPI SET neContrlableRate=0 WHERE resId=(SELECT id FROM ${PON} WHERE name='D5-不可达率低-01')`, sharedFixture: false },
    { questionId: d5(29), checkIndex: 0, sql: "UPDATE EnterpriseSlot SET functionType='PWR' WHERE name LIKE 'D5-风扇插槽-%'", sharedFixture: false },
    { questionId: d5(33), checkIndex: 1, sql: `UPDATE T_CURRENT_ALARM SET CLEARED=1 WHERE MENAME='D5-有告警交换机-云栖-01' AND CLEARED=0`, sharedFixture: false },
    { questionId: d5(46), checkIndex: 0, sql: `UPDATE PonDeviceOnuKPI SET ifOutBandRate=5 WHERE resId=(SELECT id FROM ${PON} WHERE name='D5-发送ONU高-01')`, sharedFixture: false },
    { questionId: d5(47), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET linkType=2 WHERE name='D5-V32-OMCI链路-01'", sharedFixture: false },
    { questionId: d5(48), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET speed='1000' WHERE name='D5-万兆链路-01'", sharedFixture: false },
    { questionId: d5(49), checkIndex: 0, sql: "UPDATE T_CURRENT_ALARM SET CLEARED=1, CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE MENAME IN ('D5-OLT-均值告警-01','D5-OLT-均值告警-02') AND CLEARED=0", sharedFixture: false },
    { questionId: d5(50), checkIndex: 1, sql: `UPDATE ${PON} SET projectId=(SELECT SITE_ID FROM V_SITE WHERE NAME='D5-统计口径测试站点'), tenantId=(SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='江南云栖数字科技有限公司') WHERE name='D5-总部SPL-01'`, sharedFixture: false },
    { questionId: d5(51), checkIndex: 2, sql: `UPDATE PonDeviceKPI SET neContrlableRate=10 WHERE resId=(SELECT id FROM ${PON} WHERE name='D5-多次达标OLT-01')`, sharedFixture: false },
    { questionId: d5(52), checkIndex: 0, sql: `UPDATE T_CURRENT_ALARM SET CLEARED=1, CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE MENAME IN ('D5-闪存-管理通道-01','D5-闪存-控制服务-02','D5-闪存-复制链路-03','D5-闪存-多告警-04') AND CLEARED=0`, sharedFixture: false },
    { questionId: d5(53), checkIndex: 0, sql: "UPDATE V_SITE SET REF_PARENT_SUBNET=NULL WHERE NAME='D5-下级站点-02'", sharedFixture: false },
    { questionId: d5(54), checkIndex: 0, sql: `UPDATE ${NET} SET productName='X-Other-01' WHERE name='D5-S系列交换机-01'`, sharedFixture: false },
    { questionId: d5(55), checkIndex: 0, sql: "UPDATE EnterpriseNetworkLTP SET operState='active' WHERE operState='inactive'", sharedFixture: true },
    { questionId: d5(56), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET zNeResId=aNeResId, zNeName=aNeName, zNeIp=aNeIp, zPortDn=aPortDn, zPortName=aPortName, zPortAlias=aPortAlias, zPortIp=aPortIp WHERE name='D5-多链路主链路-AZ-01'", sharedFixture: false },
    { questionId: d5(57), checkIndex: 0, sql: `UPDATE ${NET} SET neOsVersion='V5.0' WHERE name='D5-版本客户-B-交换机-01'`, sharedFixture: false },
    ...promotedRCounterexamples.filter(c => c.questionId.startsWith('D5-')),
  ],
};
