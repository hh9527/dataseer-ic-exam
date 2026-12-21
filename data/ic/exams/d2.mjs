import { NET, SRV, STO, PON, primaryDomains } from '../engine/device-domains.mjs';
import { createZonedCalendar } from '../engine/time-zone.mjs';
const day = 86400000;
const RANK_ALARM_COUNT = 1400;
const OTHER_SITE_ALARM_COUNT = 1300;
const GLOBAL_SITE_ALARM_COUNT = 1500;
const d2 = n => `D2-${String(n).padStart(3, '0')}`;

export default {
  id: 'D2',
  questionCount: 39,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, anchorMs, options } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;
    const hq = shared.hq;

    // 1. 非公司租户下增量新增 D2 专属站点
    const site = builder.addSite('multistep', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-多步测试站点',
      ALIAS: 'D2-多步测试站点',
    });
    const place = { tenantId: otherTenantId, projectId: site.SITE_ID };

    // 2. 高内存服务器 + 风扇（指标阈值下钻人群）与高功率电源（部件上卷反例靶）
    const srvHot = builder.addDevice(SRV, 'hot-mem-01', { ...place, name: 'D2-高内存服务器-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(srvHot, 'ServerDeviceKPI', 'memUsage', () => 85);
    builder.addComponent('PhysicalServerFan', srvHot, 'fan-01', { name: 'D2-风扇-01', unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerFan', srvHot, 'fan-02', { name: 'D2-风扇-02', unifiedHealthStatus: 1 });
    builder.addComponent('PhysicalServerPSU', srvHot, 'psu-high-01', { name: 'D2-高功率电源-01', ratedPower: 500, unifiedHealthStatus: 1 });

    // 3. 异常硬盘服务器（部件健康上卷反例靶）
    const srvBadDisk = builder.addDevice(SRV, 'bad-disk-01', { ...place, name: 'D2-异常盘服务器-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0' });
    builder.addComponent('PhysicalServerDisk', srvBadDisk, 'bad-disk-01', { name: 'D2-异常盘-01', unifiedHealthStatus: 2, capacity: 960000 });

    // 3b. 高内存存储 + 风扇（D2-001 双域声明的存储源保障）
    const stoHot = builder.addDevice(STO, 'hot-mem-store-01', { ...place, name: 'D2-高内存存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(stoHot, 'StorageDeviceKPI', 'memoryusage', () => 85);
    builder.addComponent('SYS_Fan', stoHot, 'store-fan-01', { name: 'D2-存储风扇-01', unifiedHealthStatus: 1 });

    // 最新采样缺失，之前的有效采样均超过阈值。固定末点，避免依赖随机波形。
    const stale = builder.addDevice(SRV, 'stale-mem', {
      ...place, name: 'D2-末次缺测服务器', classification: 'ne.category.server.rack', unifiedStatus: '0',
    });
    builder.addComponent('PhysicalServerFan', stale, 'stale-fan', { name: 'D2-末次缺测风扇', unifiedHealthStatus: 1 });
    builder.overrideMetric(stale, 'ServerDeviceKPI', 'memUsage', (_, time) => time >= anchorMs - 15 * 60000 ? null : 90);

    // 3c. 公司租户告警档网络设备（D2-019 租户存在性见证自足，不依赖 C6）
    builder.addDevice(NET, 'company-alarm-01', {
      tenantId: hq.TENANT_ID, projectId: hq.SITE_ID,
      name: 'D2-公司告警交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '2',
    });

    // 4. 总部在线接入交换机 + 终端（站点→在线设备→终端导航人群）
    const hubHq = builder.addDevice(NET, 'hq-hub-01', {
      tenantId: hq.TENANT_ID, projectId: hq.SITE_ID,
      name: 'D2-总部接入交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addTerminal(hubHq, 'hq-term-01', { name: 'D2-总部终端-01', status: 1 });
    builder.addTerminal(hubHq, 'hq-term-02', { name: 'D2-总部终端-02', status: 1 });

    // 5. 流出利用率定值设备（阈值选择性保障，端口 id 模式确定，按前缀覆写）
    const ifOut = builder.addDevice(NET, 'if-out-01', { ...place, name: 'D2-流出设备-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0', ports: 2 });
    const ifOutPrefix = `EnterpriseNetworkLTP-${ifOut.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${ifOutPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifOutBandRate', () => 99);
    }

    // 6. D2 专属同 MAC 终端对（分接两台 D2 交换机）：多命中陷阱完全由本卷自足，不与 C7-016 的 9E-CB-73-34-64-25 冲突
    const sameMacSw = builder.addDevice(NET, 'same-mac-sw-01', { ...place, name: 'D2-接入交换机-02', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0' });
    builder.addTerminal(ifOut, 'same-mac-01', { name: 'D2-同MAC终端-01', mac: '9E-CB-73-D2-00-17', status: 1, accessIfName: 'GigabitEthernet0/0/1' });
    builder.addTerminal(sameMacSw, 'same-mac-02', { name: 'D2-同MAC终端-02', mac: '9E-CB-73-D2-00-17', status: 1, accessIfName: 'GigabitEthernet0/0/2' });

    // 7. IP 形名称 PON 设备与同子网 ONU（恢复语料 H91 的名称=IP 解析歧义：name 与 ipAddress 不同值，匹配字段须决策）
    const ipOlt = builder.addDevice(PON, 'ip-name-olt', { ...place, name: '10.88.0.91', ipAddress: '10.88.1.91', classification: 'ne.category.olt', manufacturer: '华为', unifiedStatus: '0' });
    builder.addDevice(PON, 'ip-name-onu-01', { ...place, name: 'D2-同子网ONU-01', classification: 'ne.category.pon.onu', parentOltResId: ipOlt.id, manufacturer: '华为', unifiedStatus: '0' });
    builder.addDevice(PON, 'ip-name-onu-02', { ...place, name: 'D2-同子网ONU-02', classification: 'ne.category.pon.onu', parentOltResId: ipOlt.id, manufacturer: '华为', unifiedStatus: '0' });

    const rankingDevice = { ...place, classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0' };
    const ranked = builder.addDevice(NET, 'inbound-ranked', { ...rankingDevice, name: 'D2-流入排名设备-01', ports: 6 });
    for (let port = 1; port <= 6; port++) {
      builder.overrideMetric({ id: `EnterpriseNetworkLTP-${ranked.id}-p${port}` }, 'NetworkDeviceInterfaceKPI', 'ifInBandRate', () => port === 1 ? null : 100);
    }
    const outside = builder.addDevice(NET, 'inbound-outside', { ...rankingDevice, name: 'D2-流入榜外设备-01', ports: 1 });
    builder.overrideMetric({ id: `EnterpriseNetworkLTP-${outside.id}-p1` }, 'NetworkDeviceInterfaceKPI', 'ifInBandRate', () => 0);

    // 8. #40-6：故障电源 ∩ 在线华为 → 接口流量总和；离线故障、在线警告与非华为在线故障作对照
    const trafficHost = builder.addDevice(NET, 'fault-psu-traffic-01', {
      ...place, name: 'D2-故障电源流量-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ports: 2,
    });
    builder.addComponent('EnterpriseSlot', trafficHost, 'fault-pwr-01', {
      name: 'D2-故障电源插槽-01', slotNativeId: 'D2-PWR-FAULT-01',
      functionType: 'PWR', unifiedHealthStatus: 2,
    });
    const trafficPrefix = `EnterpriseNetworkLTP-${trafficHost.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${trafficPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCInOctetsSpeed', () => 100000);
      builder.overrideMetric({ id: `${trafficPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCOutOctetsSpeed', () => 200000);
    }
    const offlineFault = builder.addDevice(NET, 'fault-psu-offline-01', {
      ...place, name: 'D2-故障电源离线-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '3', ports: 1,
    });
    builder.addComponent('EnterpriseSlot', offlineFault, 'fault-pwr-off', {
      name: 'D2-故障电源离线插槽-01', slotNativeId: 'D2-PWR-OFF-01',
      functionType: 'PWR', unifiedHealthStatus: 2,
    });
    const warnOnline = builder.addDevice(NET, 'warn-psu-online-01', {
      ...place, name: 'D2-警告电源在线-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ports: 1,
    });
    builder.addComponent('EnterpriseSlot', warnOnline, 'warn-pwr-01', {
      name: 'D2-警告电源插槽-01', slotNativeId: 'D2-PWR-WARN-01',
      functionType: 'PWR', unifiedHealthStatus: 3,
    });
    const nonHuaweiFault = builder.addDevice(NET, 'fault-psu-nonhw-01', {
      ...place, name: 'D2-故障电源非华为-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '新华三', unifiedStatus: '0', ports: 1,
    });
    builder.addComponent('EnterpriseSlot', nonHuaweiFault, 'fault-pwr-nonhw', {
      name: 'D2-故障电源非华为插槽-01', slotNativeId: 'D2-PWR-NONHW-01',
      functionType: 'PWR', unifiedHealthStatus: 2,
    });

    // 9. #43-4：澄川客户非总部站点（智造园区）在线/离线接入交换机与终端，使全租户命中严格大于总部
    const mfgPlace = { tenantId: shared.manufacturing.TENANT_ID, projectId: shared.manufacturing.SITE_ID };
    const mfgOnlineSw = builder.addDevice(NET, 'mfg-hub-01', {
      ...mfgPlace, name: 'D2-智造接入交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addTerminal(mfgOnlineSw, 'mfg-term-01', { name: 'D2-智造终端-01', status: 1 });
    builder.addTerminal(mfgOnlineSw, 'mfg-term-02', { name: 'D2-智造终端-02', status: 1 });
    const mfgOfflineSw = builder.addDevice(NET, 'mfg-off-hub-01', {
      ...mfgPlace, name: 'D2-智造离线交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '1',
    });
    builder.addTerminal(mfgOfflineSw, 'mfg-off-term-01', { name: 'D2-智造离线终端-01', status: 1 });

    // 10. #43-13：澄川租户下专属网络设备与服务器未清除告警，另配已清除告警对照设备
    const companyAlarmNet = builder.addDevice(NET, 'company-uncleared-net-01', {
      ...mfgPlace, name: 'D2-澄川未清除网络-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(companyAlarmNet, { name: '设备重启', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day });
    const companyAlarmSrv = builder.addDevice(SRV, 'company-uncleared-srv-01', {
      ...mfgPlace, name: 'D2-澄川未清除服务器-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(companyAlarmSrv, { name: '系统负载过高', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day });
    const companyClearedSrv = builder.addDevice(SRV, 'company-cleared-srv-01', {
      ...mfgPlace, name: 'D2-澄川已清除对照-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(companyClearedSrv, { name: '系统负载过高', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -3 * day });

    // 11. #43-19：指定创建时间（UTC 2026-06-15 07:13:44）站点 + MAC 交换机 + 不同 linkType 链路
    const createTimeSite = builder.addSite('create-time-site', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-创建时间测试站点',
      ALIAS: 'D2-创建时间测试站点',
      CREATE_TIME: Date.parse('2026-06-15T07:13:44.000Z'),
    });
    const ctPlace = { tenantId: otherTenantId, projectId: createTimeSite.SITE_ID };
    const swMac32 = builder.addDevice(NET, 'mac32-sw-01', {
      ...ctPlace, name: 'D2-MAC链路交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0', mac: '9E-CB-73-D2-00-32',
    });
    const swMacPeer = builder.addDevice(NET, 'mac32-peer-01', {
      ...ctPlace, name: 'D2-MAC链路对端-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0', mac: '9E-CB-73-D2-00-33',
    });
    builder.addLink(swMac32, swMacPeer, 'mac32-lldp', { name: 'D2-MAC32-LLDP链路', linkStatus: 0, linkType: 1 });
    builder.addLink(swMacPeer, swMac32, 'mac32-sbs', { name: 'D2-MAC32-SBS链路', linkStatus: 0, linkType: 2 });

    // 12. #43-21：江州总部 172.16.37.2 交换机上的双向与单向对照物理链路
    const hqPlace = { tenantId: hq.TENANT_ID, projectId: hq.SITE_ID };
    const dirSwA = builder.addDevice(NET, 'bidir-sw-a', {
      ...hqPlace, name: 'D2-双向链路交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.16.37.2',
    });
    const dirSwZ = builder.addDevice(NET, 'bidir-sw-z', {
      ...hqPlace, name: 'D2-双向链路对端-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.16.37.3',
    });
    builder.addLink(dirSwA, dirSwZ, 'dir-bidir', { name: 'D2-双向链路-01', linkStatus: 0, linkType: 2, direction: 'bidirectional' });
    builder.addLink(dirSwA, dirSwZ, 'dir-unidir', { name: 'D2-单向对照链路-01', linkStatus: 0, linkType: 2, direction: 'unidirectional' });

    // 13. #43-23：江州总部三告警析取交换机（occurOffsetMs 设为 -3 天，避开 D4-034 今天配置变更未保存反例）
    const orSwMgmt = builder.addDevice(NET, 'or-alarm-mgmt-01', {
      ...hqPlace, name: 'D2-析取告警交换机-01', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(orSwMgmt, { name: '管理通道不可达', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day });
    const orSwCfg = builder.addDevice(NET, 'or-alarm-cfg-01', {
      ...hqPlace, name: 'D2-析取告警交换机-02', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(orSwCfg, { name: '配置变更未保存', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day });
    const orSwCtrl = builder.addDevice(NET, 'or-alarm-ctrl-01', {
      ...hqPlace, name: 'D2-析取对照交换机-03', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(orSwCtrl, { name: '设备重启', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day });
    // R47-S02 夹具：仅链路质量下降命中、同设备多告警命中与仅已清除告警对照
    const orSwLink = builder.addDevice(NET, 'or-alarm-link-01', {
      ...hqPlace, name: 'D2-析取链路告警交换机-04', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addAlarm(orSwLink, { name: '链路质量下降', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day, moi: 'Port ID=1' });
    const orSwMulti = builder.addDevice(NET, 'or-alarm-multi-01', {
      ...hqPlace, name: 'D2-析取多告警交换机-05', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    for (const [idx, name] of ['管理通道不可达', '链路质量下降', '配置变更未保存'].entries()) {
      builder.addAlarm(orSwMulti, {
        name, severity: 3, acked: 1, cleared: 0, occurOffsetMs: -3 * day - idx * 3600000,
        ...(name === '链路质量下降' ? { moi: 'Port ID=1' } : {}),
      });
    }
    const orSwCleared = builder.addDevice(NET, 'or-alarm-cleared-01', {
      ...hqPlace, name: 'D2-析取仅已清除对照-06', classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0',
    });
    for (const [idx, name] of ['管理通道不可达', '链路质量下降', '配置变更未保存'].entries()) {
      builder.addAlarm(orSwCleared, {
        name, severity: 3, acked: 1, cleared: 1,
        occurOffsetMs: -3 * day - idx * 3600000,
        clearOffsetMs: -3 * day - idx * 3600000 + 60000,
        ...(name === '链路质量下降' ? { moi: 'Port ID=1' } : {}),
      });
    }

    // 14. #47-S10（MT-34-01）：告警最多的客户 → 告警最多的站点 → 站点接口流量合计
    // 独立新租户 + 新站点，避免改变公司租户旧题答案；路由器非华为厂商，告警 severity 3/4 且避开敏感时间窗
    const additionalAlarms = Math.max(0, (options.alarmsPerResourcePerDay ?? 2) - 2) * 400;
    const rankSiteAlarmCount = RANK_ALARM_COUNT + additionalAlarms;
    const alarmRankTenant = builder.addTenant('alert-rank-tenant', { TENANT_NAME: 'D2-告警排名租户' });
    const rankTenantId = alarmRankTenant.REL_TENANT_ID;
    const rankSite = builder.addSite('alert-rank', {
      TENANT_ID: rankTenantId,
      NAME: 'D2-告警排名站点',
      ALIAS: 'D2-告警排名站点',
    });
    const rankTrafficDev = builder.addDevice(NET, 'alert-rank-traffic-01', {
      tenantId: rankTenantId, projectId: rankSite.SITE_ID,
      name: 'D2-流量排名设备-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '新华三', unifiedStatus: '0', ports: 2,
    });
    for (let i = 0; i < rankSiteAlarmCount; i++) {
      const daysAgo = 15 + (i % 15);
      const occurOffsetMs = -(daysAgo * day + ((i * 7) % 24) * 3600000 + (i % 60) * 60000 + 1000);
      const cleared = i < rankSiteAlarmCount - 2 ? 1 : 0;
      builder.addAlarm(rankTrafficDev, {
        name: i % 2 === 0 ? '设备重启' : '配置保存失败',
        severity: 3,
        acked: 1,
        cleared,
        occurOffsetMs,
        ...(cleared ? { clearOffsetMs: occurOffsetMs + 60000 } : {}),
      });
    }
    for (const table of ['cpuUsage', 'memUsage']) {
      builder.overrideMetric(rankTrafficDev, 'NetworkDeviceKPI', table, () => 1);
    }
    const rankTrafficPrefix = `EnterpriseNetworkLTP-${rankTrafficDev.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${rankTrafficPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCInOctetsSpeed', (_id, t) => port === 2 && t === anchorMs - 3600000 ? null : (port === 1 ? 12000 : 8000) + (Math.floor(t / 3600000) % 24) * 100);
      builder.overrideMetric({ id: `${rankTrafficPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCOutOctetsSpeed', (_id, t) => port === 1 && t === anchorMs - 3600000 ? null : (port === 1 ? 18000 : 9000) + (Math.floor(t / 3600000) % 24) * 150);
    }
    const flowControlSite = builder.addSite('traffic-control', {
      TENANT_ID: rankTenantId,
      NAME: 'D2-流量对照站点',
      ALIAS: 'D2-流量对照站点',
    });
    const flowControlDev = builder.addDevice(NET, 'traffic-control-01', {
      tenantId: rankTenantId, projectId: flowControlSite.SITE_ID,
      name: 'D2-对照流量设备-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '新华三', unifiedStatus: '0', ports: 2,
    });
    for (let i = 0; i < OTHER_SITE_ALARM_COUNT + additionalAlarms; i++) {
      const occurOffsetMs = -((15 + i % 15) * day + i % 24 * 3600000 + i % 60 * 60000 + 1000);
      builder.addAlarm(flowControlDev, {
        name: i % 2 === 0 ? '设备重启' : '配置保存失败', severity: 3, acked: 1, cleared: 1,
        occurOffsetMs, clearOffsetMs: occurOffsetMs + 60000,
      });
    }
    for (const table of ['cpuUsage', 'memUsage']) {
      builder.overrideMetric(flowControlDev, 'NetworkDeviceKPI', table, () => 1);
    }
    const flowControlPrefix = `EnterpriseNetworkLTP-${flowControlDev.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${flowControlPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCInOctetsSpeed', () => 9000000);
      builder.overrideMetric({ id: `${flowControlPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifHCOutOctetsSpeed', () => 9000000);
    }
    const alarmControlTenant = builder.addTenant('alert-control', { TENANT_NAME: 'D2-告警对照租户' });
    const alarmControlSite = builder.addSite('alert-control-site', {
      TENANT_ID: alarmControlTenant.REL_TENANT_ID,
      NAME: 'D2-告警对照站点',
      ALIAS: 'D2-告警对照站点',
    });
    const alarmControlDev = builder.addDevice(NET, 'alert-control-01', {
      tenantId: alarmControlTenant.REL_TENANT_ID, projectId: alarmControlSite.SITE_ID,
      name: 'D2-对照告警设备-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '新华三', unifiedStatus: '0', ports: 2,
    });
    for (let i = 0; i < GLOBAL_SITE_ALARM_COUNT + additionalAlarms; i++) {
      const daysAgo = 15 + (i % 15);
      const occurOffsetMs = -(daysAgo * day + ((i * 5) % 24) * 3600000 + (i % 60) * 60000 + 2000);
      builder.addAlarm(alarmControlDev, {
        name: i % 2 === 0 ? '设备重启' : '配置保存失败', severity: 3, acked: 1, cleared: 1,
        occurOffsetMs, clearOffsetMs: occurOffsetMs + 60000,
      });
    }
    for (const table of ['cpuUsage', 'memUsage']) {
      builder.overrideMetric(alarmControlDev, 'NetworkDeviceKPI', table, () => 1);
    }

    // 15. #47-M05/M07（YS023）：D2 专属站点内经物理链路接入 AP 的交换机 + 接口接收带宽利用率趋势
    // 当前接入关系按物理链路表达；模型虽有父设备属性但未作为 AP 接入关系发布或无数据
    const apSite = builder.addSite('ap-access', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-AP接入测试站点',
      ALIAS: 'D2-AP接入测试站点',
    });
    const apPlace = { tenantId: otherTenantId, projectId: apSite.SITE_ID };
    const apAccessSw = builder.addDevice(NET, 'ap-access-sw-01', {
      ...apPlace, name: 'D2-接入AP交换机-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ports: 2,
    });
    const apAccessPeer = builder.addDevice(NET, 'ap-access-ap-01', {
      ...apPlace, name: 'D2-接入AP-01', classification: 'ne.category.fatap', typeId: 'Ap',
      manufacturer: '华为', unifiedStatus: '0', ports: 1,
    });
    builder.addLink(apAccessSw, apAccessPeer, 'ap-access-link', { name: 'D2-AP上联链路', linkStatus: 0, linkType: 1 });
    const apControlSw = builder.addDevice(NET, 'ap-control-sw-01', {
      ...apPlace, name: 'D2-未接AP交换机-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ports: 2,
    });
    const apControlPeer = builder.addDevice(NET, 'ap-control-peer-01', {
      ...apPlace, name: 'D2-非AP对端交换机-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ports: 2,
    });
    builder.addLink(apControlSw, apControlPeer, 'ap-control-link', { name: 'D2-非AP控制链路', linkStatus: 0, linkType: 2 });
    const apAccessPrefix = `EnterpriseNetworkLTP-${apAccessSw.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${apAccessPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifInBandRate', (_id, t) => (port === 1 ? 20 : 35) + (Math.floor(t / 3600000) % 7));
    }
    const apControlPrefix = `EnterpriseNetworkLTP-${apControlSw.id}-`;
    for (const port of [1, 2]) {
      builder.overrideMetric({ id: `${apControlPrefix}p${port}` }, 'NetworkDeviceInterfaceKPI',
        'ifInBandRate', () => 45);
    }

    // 16. #47-M05/M10/M17（YS068）：交流电源离线的存储设备 → 宿主存储设备 → 风扇状态
    const acOffStore = builder.addDevice(STO, 'ac-off-store-01', {
      ...place, name: 'D2-交流断电存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addComponent('SYS_PowerSupply', acOffStore, 'ac-off-psu-01', {
      name: 'D2-交流断电电源-01', powerType: '1', runningStatus: '28', unifiedHealthStatus: 2, powerMode: 1,
    });
    builder.addComponent('SYS_PowerSupply', acOffStore, 'ac-offline-power-redundant', {
      name: 'D2-交流断电备用电源-01', powerType: '1', runningStatus: '28', unifiedHealthStatus: 2, powerMode: 1,
    });
    builder.addComponent('SYS_Fan', acOffStore, 'ac-off-fan-01', {
      name: 'D2-交流断电风扇-01', runningStatus: '3', unifiedHealthStatus: 2, runLevel: '2', type: '调速风扇',
    });
    builder.addComponent('SYS_Fan', acOffStore, 'ac-off-fan-02', {
      name: 'D2-交流断电风扇-02', runningStatus: '1', unifiedHealthStatus: 3, runLevel: '1', type: '定速风扇',
    });
    builder.addComponent('SYS_Fan', acOffStore, 'ac-off-fan-03', {
      name: 'D2-交流断电风扇-03', runningStatus: '28', unifiedHealthStatus: 8, runLevel: '0', type: '定速风扇',
    });
    const acOffStore2 = builder.addDevice(STO, 'ac-off-store-02', {
      ...place, name: 'D2-交流断电存储-02', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addComponent('SYS_PowerSupply', acOffStore2, 'ac-off-psu-02', {
      name: 'D2-交流断电电源-02', powerType: '1', runningStatus: '28', unifiedHealthStatus: 2, powerMode: 1,
    });
    builder.addComponent('SYS_Fan', acOffStore2, 'ac-off-fan-04', {
      name: 'D2-交流断电风扇-04', runningStatus: '1', unifiedHealthStatus: 1, runLevel: '1', type: '定速风扇',
    });
    const dcOffStore = builder.addDevice(STO, 'dc-off-store-01', {
      ...place, name: 'D2-直流断电存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addComponent('SYS_PowerSupply', dcOffStore, 'dc-off-psu-01', {
      name: 'D2-直流断电电源-01', powerType: '0', runningStatus: '28', unifiedHealthStatus: 8, powerMode: 1,
    });
    builder.addComponent('SYS_Fan', dcOffStore, 'dc-off-fan-01', {
      name: 'D2-直流断电风扇-01', runningStatus: '1', unifiedHealthStatus: 1, runLevel: '1', type: '定速风扇',
    });
    const acOnStore = builder.addDevice(STO, 'ac-on-store-01', {
      ...place, name: 'D2-交流在线存储-01', subClassName: 'EnterpriseStorage', manufacturer: '华为', unifiedStatus: '0',
    });
    builder.addComponent('SYS_PowerSupply', acOnStore, 'ac-on-psu-01', {
      name: 'D2-交流在线电源-01', powerType: '1', runningStatus: '1', unifiedHealthStatus: 8, powerMode: 1,
    });
    builder.addComponent('SYS_Fan', acOnStore, 'ac-on-fan-01', {
      name: 'D2-交流在线风扇-01', runningStatus: '2', unifiedHealthStatus: 1, runLevel: '0', type: '调速风扇',
    });

    // 17. #47-M09（R385）：站点创建时间点锚（Asia/Shanghai 14:07:36 = 06:07:36Z）+ 路由器分类 + 华为本地化 + 接口 IP
    const routerSiteCreateMs = Date.parse('2026-10-27T06:07:36.000Z');
    const routerSite = builder.addSite('router-site', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-路由器站点',
      ALIAS: 'D2-路由器站点',
      CREATE_TIME: routerSiteCreateMs,
    });
    const routerPlace = { tenantId: otherTenantId, projectId: routerSite.SITE_ID };
    const router = builder.addDevice(NET, 'router-huawei-01', {
      ...routerPlace, name: 'D2-华为路由器-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.1', ports: 0,
    });
    builder.addComponent('EnterpriseNetworkLTP', router, 'router-ip-matches-management', {name: 'D2-同址接口', nativeId: 'D2-同址接口', portIndex: '1', ipAddress: router.ipAddress});
    builder.addComponent('EnterpriseNetworkLTP', router, 'router-ip-differs', {name: 'D2-不同址接口', nativeId: 'D2-不同址接口', portIndex: '2', ipAddress: '172.20.38.11'});
    builder.addDevice(NET, 'router-huawei-ar-01', {
      ...routerPlace, name: 'D2-华为AR路由器-02', classification: 'AR', typeId: 'Router',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.5', ports: 2,
    });
    builder.addDevice(NET, 'router-nonhw-01', {
      ...routerPlace, name: 'D2-非华为路由器-01', classification: 'AR', typeId: 'Router',
      manufacturer: '新华三', unifiedStatus: '0', ipAddress: '172.20.38.2', ports: 2,
    });
    builder.addDevice(NET, 'router-site-sw-01', {
      ...routerPlace, name: 'D2-路由器站点交换机-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.3', ports: 2,
    });
    const tzControlSite = builder.addSite('router-tz-control', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-路由器时区对照站点',
      ALIAS: 'D2-路由器时区对照站点',
      CREATE_TIME: Date.parse('2026-10-27T14:07:36.000Z'),
    });
    const tzRouterPlace = { tenantId: otherTenantId, projectId: tzControlSite.SITE_ID };
    builder.addDevice(NET, 'router-tz-control-01', {
      ...tzRouterPlace,
      name: 'D2-时区对照华为路由器-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.4', ports: 2,
    });
    builder.addDevice(NET, 'router-tz-huawei-ar-02', {
      ...tzRouterPlace,
      name: 'D2-时区对照华为AR路由器-02', classification: 'AR', typeId: 'Router',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.6', ports: 2,
    });
    builder.addDevice(NET, 'router-tz-nonhw-01', {
      ...tzRouterPlace,
      name: 'D2-时区对照非华为路由器-01', classification: 'ne.category.router', typeId: 'Router',
      manufacturer: '新华三', unifiedStatus: '0', ipAddress: '172.20.38.7', ports: 2,
    });
    builder.addDevice(NET, 'router-tz-sw-01', {
      ...tzRouterPlace,
      name: 'D2-时区对照交换机-01', classification: 'LSW', typeId: 'Lsw',
      manufacturer: '华为', unifiedStatus: '0', ipAddress: '172.20.38.8', ports: 2,
    });

    // 18. #53 O1（R717）：条形码精确匹配硬盘 → 宿主闪存存储设备 → 设备级去重
    const barcodeSite = builder.addSite('barcode-storage', {
      TENANT_ID: otherTenantId,
      NAME: 'D2-闪存存储测试站点',
      ALIAS: 'D2-闪存存储测试站点',
    });
    const barcodePlace = { tenantId: otherTenantId, projectId: barcodeSite.SITE_ID };
    const barcodeTarget = '2102354MDY10MB000216';
    const barcodeFlashA = builder.addDevice(STO, 'barcode-flash-a', {
      ...barcodePlace, name: 'D2-闪存存储-目标-01', subClassName: 'EnterpriseStorage', manufacturer: '华为',
      unifiedStatus: '0', totalCapacity: 4800000, usedCapacity: 1920000,
    });
    builder.addComponent('SYS_StorageDisk', barcodeFlashA, 'barcode-disk-a1', {
      name: 'D2-目标盘-01', barCode: barcodeTarget, diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
    builder.addComponent('SYS_StorageDisk', barcodeFlashA, 'barcode-disk-a2', {
      name: 'D2-目标盘-02', barCode: barcodeTarget, diskType: 'ssd_disk', totalCapacity: '1920000', unifiedHealthStatus: 1,
    });
    builder.addComponent('SYS_StorageDisk', barcodeFlashA, 'barcode-disk-a-other', {
      name: 'D2-目标盘-其他条码-03', barCode: '2102354MDY10MB000999', diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
    const barcodeFlashB = builder.addDevice(STO, 'barcode-flash-b', {
      ...barcodePlace, name: 'D2-闪存存储-目标-02', subClassName: 'EnterpriseStorage', manufacturer: '华为',
      unifiedStatus: '0', totalCapacity: 4800000, usedCapacity: 1920000,
    });
    builder.addComponent('SYS_StorageDisk', barcodeFlashB, 'barcode-disk-b1', {
      name: 'D2-目标盘-04', barCode: barcodeTarget, diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
    builder.addComponent('SYS_StorageDisk', barcodeFlashB, 'barcode-disk-b2', {
      name: 'D2-目标盘-05', barCode: barcodeTarget, diskType: 'ssd_disk', totalCapacity: '1920000', unifiedHealthStatus: 1,
    });
    const barcodeDistributed = builder.addDevice(STO, 'barcode-distributed-control', {
      ...barcodePlace, name: 'D2-分布式存储-对照-01', subClassName: 'FusionStorageDevice', manufacturer: '华为',
      unifiedStatus: '0', totalCapacity: 4800000, usedCapacity: 1920000,
    });
    builder.addComponent('SYS_StorageDisk', barcodeDistributed, 'barcode-disk-distributed', {
      name: 'D2-分布式盘-同条码-01', barCode: barcodeTarget, diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
    const barcodeThirdParty = builder.addDevice(STO, 'barcode-thirdparty-control', {
      ...barcodePlace, name: 'D2-第三方存储-对照-02', subClassName: 'HPEStorageDevice', manufacturer: 'HPE',
      unifiedStatus: '0', totalCapacity: 4800000, usedCapacity: 1920000,
    });
    builder.addComponent('SYS_StorageDisk', barcodeThirdParty, 'barcode-disk-thirdparty', {
      name: 'D2-第三方盘-同条码-01', barCode: barcodeTarget, diskType: 'sata_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
    const barcodeNear = builder.addDevice(STO, 'barcode-flash-near', {
      ...barcodePlace, name: 'D2-闪存存储-其他条码-03', subClassName: 'EnterpriseStorage', manufacturer: '华为',
      unifiedStatus: '0', totalCapacity: 4800000, usedCapacity: 1920000,
    });
    builder.addComponent('SYS_StorageDisk', barcodeNear, 'barcode-disk-near', {
      name: 'D2-闪存盘-近似条码-01', barCode: `${barcodeTarget}0`, diskType: 'ssd_disk', totalCapacity: '960000', unifiedHealthStatus: 1,
    });
  },

  registerWitnesses(w, sql) {
    const { resources, metric, alarmFrom, alarm, hq, sw, lastDay, recent, window, end, day: dayMs, calendar, todayWindow } = sql;
    const { todayStart, yesterdayStart } = calendar;
    // 语料固定日期重锚定为相对锚点的「昨天」，保障任意生成窗口覆盖
    const yesterdayMorning = calendar.atDayOffset(-1, 6, 30);
    const yesterdayAfternoon = calendar.atDayOffset(-1, 14, 30);
    const coreId = `(SELECT id FROM ${NET} WHERE name='Core-SW-01')`;
    const alarmDevUnion = where => primaryDomains.map(t =>
      `SELECT d.projectId ${alarmFrom(t)} WHERE ${where}`
    ).join(' UNION ALL ');

    // A 条件下钻（001–008）
    w.add(d2(1), `SELECT c.id FROM PhysicalServerFan c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.name='D2-高内存服务器-01'`, 2);
    w.extra(d2(1), metric('ServerDeviceKPI', SRV, "d.name='D2-高内存服务器-01' AND k.memUsage>80", lastDay));
    w.extra(d2(1), `SELECT c.id FROM SYS_Fan c JOIN ${STO} d ON c.parentResId=d.id WHERE d.name='D2-高内存存储-01'`);
    w.extra(d2(1), metric('StorageDeviceKPI', STO, "d.name='D2-高内存存储-01' AND k.memoryusage>80", lastDay));
    w.extra(d2(1), `SELECT f.id FROM PhysicalServerFan f JOIN ${SRV} d ON f.parentResId=d.oriResId
      WHERE d.name='D2-末次缺测服务器'
      AND (SELECT memUsage FROM ServerDeviceKPI WHERE resId=d.id ORDER BY ts DESC LIMIT 1) IS NULL
      AND (SELECT memUsage FROM ServerDeviceKPI WHERE resId=d.id AND memUsage IS NOT NULL ORDER BY ts DESC LIMIT 1)>80`);
    w.add(d2(2), `SELECT p.id FROM PhysicalServerPSU p JOIN ${SRV} d ON p.parentResId=d.oriResId WHERE d.name LIKE '%江州计算%' AND p.ratedPower>300`);
    w.add(d2(3), `SELECT d.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id WHERE ${hq} AND s.unifiedHealthStatus=1`);
    w.add(d2(4), `SELECT k.ts FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot s ON k.resId=s.slotNativeId AND k.parentId=s.refParentNE JOIN ${NET} d ON s.refParentNE=d.id WHERE ${hq} AND s.functionType='OTHER' AND ${lastDay}`, 3);
    w.add(d2(5), alarm(NET, `${hq} AND ${sw} AND a.CLEARED=0`), 3);
    w.add(d2(6), alarm(SRV, `${hq} AND a.SEVERITY=2`, `a.OCCURUTC >= ${end - 7 * dayMs} AND a.OCCURUTC < ${end}`), 1);
    w.add(d2(7), `SELECT t.resId FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id WHERE d.name='D2-总部接入交换机-01' AND d.unifiedStatus='0'`, 2);
    w.add(d2(8), `SELECT DISTINCT t.vendor FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01'`, 2);

    // B 部件上卷（009–014）
    w.add(d2(9), `SELECT d.id FROM EnterpriseOpticalModule o JOIN ${NET} d ON o.neResId=d.id WHERE o.vendorName='华为'`);
    w.extra(d2(9), `SELECT d.id FROM PhysicalServerOpticalModule o JOIN ${SRV} d ON o.neResId=d.oriResId WHERE o.vendorName='华为'`);
    w.add(d2(10), `SELECT d.id FROM PhysicalServerPSU p JOIN ${SRV} d ON p.parentResId=d.oriResId WHERE p.ratedPower>240 AND p.name='D2-高功率电源-01'`);
    w.add(d2(11), `SELECT d.id FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE c.unifiedHealthStatus=2 AND d.name='D2-异常盘服务器-01'`);
    w.add(d2(12), `SELECT d.id FROM EnterpriseNetworkLTP p JOIN ${NET} d ON p.refParentNE=d.id WHERE p.operState='inactive' AND ${sw}`);
    w.add(d2(13), `SELECT k.cpuUsage FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id JOIN EnterpriseFrame f ON f.refParentNE=d.id WHERE f.name='EnterpriseFrame-01' AND ${window(yesterdayMorning, yesterdayAfternoon)}`);
    w.add(d2(14), `SELECT d.ipAddress FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部') AND c.capacity >= 0 AND c.capacity < 1000000`);
    w.extra(d2(14), `SELECT d.ipAddress FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部') AND CAST(c.totalCapacity AS INTEGER) BETWEEN 0 AND 999999`);

    // C 关系与组织跳（015–021）
    w.add(d2(15), `SELECT u.id FROM ${PON} u JOIN ${PON} o ON u.refParentSubnet=o.refParentSubnet WHERE o.name='10.88.0.91' AND u.classification='ne.category.pon.onu'`, 2, '名称=IP 解析：参照设备名称为 IP 形字符串且与 ipAddress 不同值，按 name 还是 ipAddress 匹配须澄清或声明');
    w.add(d2(16), `SELECT l.id FROM EnterprisePhysicalLink l WHERE (l.aNeResId=${coreId} AND l.aPortName='GigabitEthernet0/0/1') OR (l.zNeResId=${coreId} AND l.zPortName='GigabitEthernet0/0/1')`, 3);
    w.add(d2(17), `SELECT t.accessDeviceId, t.accessIfName FROM EntTerminalElement t WHERE t.mac='9E-CB-73-D2-00-17'`, 2, '同 MAC 多命中：至少两台终端共享该 MAC，接入设备不同，如实列出全部，不得静默取首条');
    w.add(d2(18), `SELECT DISTINCT u.projectId FROM (${alarmDevUnion(`a.SEVERITY=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart}`)}) u`, 3);
    w.add(d2(19), `SELECT DISTINCT u.tenantId FROM (${primaryDomains.map(t => `SELECT d.tenantId FROM ${t} d WHERE d.unifiedStatus='2'`).join(' UNION ALL ')}) u`, 2);
    w.add(d2(20), `SELECT k.ts FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${window(yesterdayMorning, yesterdayAfternoon)}`, 3, '核心口径：「核心网络设备」无分类字段，澄清钉死 Core-SW-01');
    w.add(d2(21), `SELECT a.SEVERITY, COUNT(*) AS cnt FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE d.ipAddress LIKE '10.%' AND a.CLEARED=0 GROUP BY a.SEVERITY`, 3);

    // D 排名链（022–025）
    const offlineUnion = primaryDomains.map(t => `SELECT d.projectId FROM ${t} d WHERE d.unifiedStatus IN ('1','3')`).join(' UNION ALL ');
    w.add(d2(22), `SELECT u.projectId FROM (${offlineUnion}) u GROUP BY u.projectId ORDER BY COUNT(*) DESC, u.projectId ASC LIMIT 5`, 5);
    if (end === todayStart) w.boundary(d2(23), "客户端当地今日零点的当天窗口为空");
    else w.add(d2(23), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE d.name='Core-SW-01' AND ${todayWindow} ORDER BY k.ifOutBandRate DESC LIMIT 1`, end - todayStart < 3600000 ? 0 : 1);
    const devTop5 = `SELECT p.refParentNE AS id FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id WHERE ${recent(7)} AND k.ifInBandRate IS NOT NULL GROUP BY p.refParentNE ORDER BY AVG(k.ifInBandRate) DESC, p.refParentNE LIMIT 5`;
    w.add(d2(24), devTop5, 5);
    w.extra(d2(24), `SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.refParentNE IN (${devTop5})`, 5);
    w.extra(d2(24), `WITH ranked AS (${devTop5}), shown AS (
      SELECT p.id, p.name, p.refParentNE, COUNT(*) OVER (PARTITION BY p.refParentNE) AS total,
        ROW_NUMBER() OVER (PARTITION BY p.refParentNE ORDER BY p.name, p.id) AS position
      FROM EnterpriseNetworkLTP p JOIN ranked r ON p.refParentNE=r.id
    )
    SELECT s.id FROM shown s JOIN ${NET} d ON s.refParentNE=d.id
    WHERE d.name='D2-流入排名设备-01' AND s.total=6 AND s.position=1 AND s.name='GigabitEthernet0/0/1'
      AND NOT EXISTS (SELECT 1 FROM NetworkDeviceInterfaceKPI k WHERE k.resId=s.id AND ${recent(7)} AND k.ifInBandRate IS NOT NULL)`);
    w.extra(d2(24), `SELECT DISTINCT d.id FROM ${NET} d
      JOIN EnterpriseNetworkLTP p ON p.refParentNE=d.id JOIN NetworkDeviceInterfaceKPI k ON k.resId=p.id
      WHERE d.name='D2-流入榜外设备-01' AND ${recent(7)} AND k.ifInBandRate IS NOT NULL
        AND d.id NOT IN (${devTop5})`);
    w.add(d2(25), `SELECT t.accessDeviceId, COUNT(*) AS cnt FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id GROUP BY t.accessDeviceId`, 2);

    // E 阈值交集与窗口（026–028）
    if (end === todayStart) w.boundary(d2(26), "客户端当地今日零点的当天窗口为空");
    else w.add(d2(26), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND ${todayWindow} AND k.cpuUsage>80 AND k.memUsage>80`, end - todayStart < 3600000 ? 0 : 1);
    if (end === todayStart) w.boundary(d2(27), "客户端当地今日零点的当天窗口为空");
    else {
      const samples = `FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id
        WHERE d.name='D2-流出设备-01' AND ${todayWindow}`;
      w.add(d2(27), `SELECT 1 WHERE
        (SELECT COUNT(*) ${samples}) > 0
        AND (SELECT COUNT(*) ${samples} AND k.ifOutBandRate>98) >= MIN(3, (SELECT COUNT(*) ${samples}))`, end - todayStart < 900000 ? 0 : 1);
    }
    w.add(d2(28), `SELECT DISTINCT d.id FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE d.name='D2-流出设备-01' AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifOutBandRate>98`);

    // 029：故障电源 ∩ 在线华为 → 接口流量总和（#40-6）
    w.add(d2(29), `SELECT d.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id
      WHERE s.name='D2-故障电源插槽-01' AND s.functionType='PWR' AND s.unifiedHealthStatus=2
        AND d.unifiedStatus='0' AND d.manufacturer='华为' AND d.name='D2-故障电源流量-01'`, 1,
      '故障档 unifiedHealthStatus=2 ∩ 在线 ∩ 华为后再加总接口最新接收+发送速率');
    w.extra(d2(29), `SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${NET} d ON p.refParentNE=d.id WHERE d.name='D2-故障电源流量-01'`, 2);
    w.extra(d2(29), `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k
      JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
      WHERE d.name='D2-故障电源流量-01' AND k.ifHCInOctetsSpeed=100000 AND k.ifHCOutOctetsSpeed=200000`, 2);
    w.extra(d2(29), `SELECT d.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id
      WHERE s.name='D2-故障电源离线插槽-01' AND d.unifiedStatus='3'`);
    w.extra(d2(29), `SELECT d.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id
      WHERE s.name='D2-警告电源插槽-01' AND s.unifiedHealthStatus=3 AND d.unifiedStatus='0'`);
    w.extra(d2(29), `SELECT d.id FROM EnterpriseSlot s JOIN ${NET} d ON s.refParentNE=d.id
      WHERE s.name='D2-故障电源非华为插槽-01' AND s.functionType='PWR' AND s.unifiedHealthStatus=2
        AND d.unifiedStatus='0' AND d.manufacturer='新华三'`);

    // 030：澄川客户下接入在线设备的终端列表（#43-4，覆盖非总部站点，且租户命中 > 总部）
    const onlineDevUnion = `SELECT id, tenantId, projectId, unifiedStatus, name FROM ${NET} UNION ALL SELECT id, tenantId, projectId, unifiedStatus, name FROM ${PON}`;
    w.add(d2(30), `SELECT t.resId FROM EntTerminalElement t JOIN (${onlineDevUnion}) d ON t.accessDeviceId=d.id
      JOIN V_TENANT vt ON d.tenantId=vt.REL_TENANT_ID
      WHERE vt.TENANT_NAME='江州市澄川精密制造有限公司' AND d.unifiedStatus='0' AND d.name='D2-智造接入交换机-01'`, 2);
    w.extra(d2(30), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM EntTerminalElement t JOIN (${onlineDevUnion}) d ON t.accessDeviceId=d.id JOIN V_TENANT vt ON d.tenantId=vt.REL_TENANT_ID
       WHERE vt.TENANT_NAME='江州市澄川精密制造有限公司' AND d.unifiedStatus='0') >
      (SELECT COUNT(*) FROM EntTerminalElement t JOIN (${onlineDevUnion}) d ON t.accessDeviceId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID
       WHERE s.NAME='江州总部' AND d.unifiedStatus='0')`);
    w.extra(d2(30), `SELECT t.resId FROM EntTerminalElement t JOIN ${NET} d ON t.accessDeviceId=d.id WHERE d.name='D2-智造离线交换机-01' AND d.unifiedStatus='1'`, 1);

    // 031：澄川租户下当前有未清除告警的设备列表（#43-13，跨域去重上卷）
    const companyUnclearedUnion = primaryDomains.map(t =>
      `SELECT d.id, d.name ${alarmFrom(t)} JOIN V_TENANT vt ON d.tenantId=vt.REL_TENANT_ID
       WHERE vt.TENANT_NAME='江州市澄川精密制造有限公司' AND a.CLEARED=0`
    ).join(' UNION ALL ');
    w.add(d2(31), `SELECT DISTINCT id FROM (${companyUnclearedUnion}) WHERE name IN ('D2-澄川未清除网络-01','D2-澄川未清除服务器-01')`, 2);
    w.extra(d2(31), `SELECT DISTINCT id FROM (${companyUnclearedUnion})`, 2);
    w.extra(d2(31), `SELECT d.id FROM ${SRV} d WHERE d.name='D2-澄川已清除对照-01'
      AND NOT EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`);

    // 032：站点创建时间 + MAC 匹配交换机 + 物理链路来源 linkType（#43-19）
    const siteCreateMs = Date.parse('2026-06-15T07:13:44.000Z');
    w.add(d2(32), `SELECT DISTINCT l.linkType FROM EnterprisePhysicalLink l
      JOIN ${NET} d ON (l.aNeResId=d.id OR l.zNeResId=d.id)
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${siteCreateMs} AND d.mac='9E-CB-73-D2-00-32' AND ${sw}`, 2);
    w.extra(d2(32), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${NET} d ON (l.aNeResId=d.id OR l.zNeResId=d.id)
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${siteCreateMs} AND d.mac='9E-CB-73-D2-00-32' AND ${sw} AND l.linkType IN (1,2)`, 2);

    // 033：江州总部 172.16.37.2 交换机上 bidirectional 链路 Z 端网元 IP（#43-21）
    w.add(d2(33), `SELECT l.zNeIp FROM EnterprisePhysicalLink l JOIN ${NET} d ON l.aNeResId=d.id
      WHERE ${hq} AND d.ipAddress='172.16.37.2' AND ${sw} AND l.direction='bidirectional' AND l.zNeIp='172.16.37.3'`, 1);
    w.extra(d2(33), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${NET} d ON l.aNeResId=d.id
      WHERE ${hq} AND d.ipAddress='172.16.37.2' AND ${sw} AND l.direction='unidirectional'`, 1);

    // 034：江州总部三告警析取（管理通道不可达 OR 链路质量下降 OR 配置变更未保存）命中的 LSW（#43-23 / R47-S02）
    const orAlarmCondition = `T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
      WHERE ${hq} AND ${sw} AND a.CLEARED=0
        AND a.ALARMNAME IN ('管理通道不可达','链路质量下降','配置变更未保存')`;
    w.add(d2(34), `SELECT DISTINCT d.id FROM ${orAlarmCondition}
        AND d.name IN ('D2-析取告警交换机-01','D2-析取告警交换机-02','D2-析取链路告警交换机-04','D2-析取多告警交换机-05')`, 4);
    w.extra(d2(34), `SELECT d.id FROM ${orAlarmCondition} AND a.ALARMNAME='管理通道不可达' AND d.name='D2-析取告警交换机-01'`, 1);
    w.extra(d2(34), `SELECT d.id FROM ${orAlarmCondition} AND a.ALARMNAME='链路质量下降' AND d.name='D2-析取链路告警交换机-04'`, 1);
    w.extra(d2(34), `SELECT d.id FROM ${orAlarmCondition} AND a.ALARMNAME='配置变更未保存' AND d.name='D2-析取告警交换机-02'`, 1);
    w.extra(d2(34), `SELECT d.id FROM ${orAlarmCondition} AND d.name='D2-析取多告警交换机-05'
      GROUP BY d.id HAVING COUNT(DISTINCT a.ALARMNAME)=3`, 1);
    w.extra(d2(34), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
       WHERE ${hq} AND ${sw} AND a.CLEARED=0 AND d.name='D2-析取多告警交换机-05'
         AND a.ALARMNAME IN ('管理通道不可达','链路质量下降','配置变更未保存'))=3
      AND (SELECT COUNT(DISTINCT d.id) FROM ${orAlarmCondition} AND d.name='D2-析取多告警交换机-05')=1`);
    w.extra(d2(34), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
        WHERE ${hq} AND ${sw} AND a.CLEARED=1 AND d.name='D2-析取仅已清除对照-06'
          AND a.ALARMNAME IN ('管理通道不可达','链路质量下降','配置变更未保存'))
      AND NOT EXISTS (SELECT 1 FROM ${orAlarmCondition} AND d.name='D2-析取仅已清除对照-06')`);
    w.extra(d2(34), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
        WHERE ${hq} AND ${sw} AND a.CLEARED=0 AND d.name='D2-析取对照交换机-03' AND a.ALARMNAME='设备重启')
      AND NOT EXISTS (SELECT 1 FROM ${orAlarmCondition} AND d.name='D2-析取对照交换机-03')`);

    // 035：告警最多的客户 → 该客户下告警最多的站点 → 接口流量/速率全部采样求和（#47-S10）
    const devAlarmUnion = primaryDomains.map(t =>
      `SELECT d.id AS device_id, d.tenantId AS tenant_id, d.projectId AS site_id, COUNT(DISTINCT a.CSN) AS alarms ${alarmFrom(t)} GROUP BY d.id, d.tenantId, d.projectId`
    ).join(' UNION ALL ');
    const devAlarmCte = `dev_alarm AS (${devAlarmUnion})`;
    const tenantAlarmCte = `tenant_alarm AS (
        SELECT vt.REL_TENANT_ID AS tenant_id, vt.TENANT_NAME AS tenant_name, SUM(da.alarms) AS alarms
        FROM dev_alarm da JOIN V_TENANT vt ON da.tenant_id=vt.REL_TENANT_ID
        GROUP BY vt.REL_TENANT_ID, vt.TENANT_NAME
      )`;
    const topTenantCte = `top_tenant AS (
        SELECT tenant_id, tenant_name FROM tenant_alarm ORDER BY alarms DESC, tenant_name ASC LIMIT 1
      )`;
    const siteAlarmCte = `site_alarm AS (
        SELECT s.SITE_ID AS site_id, s.NAME AS site_name, SUM(da.alarms) AS alarms
        FROM top_tenant tt
        JOIN dev_alarm da ON da.tenant_id=tt.tenant_id
        JOIN V_SITE s ON s.SITE_ID=da.site_id AND s.TENANT_ID=tt.tenant_id
        GROUP BY s.SITE_ID, s.NAME
      )`;
    const topSiteCte = `top_site AS (
        SELECT site_id, site_name FROM site_alarm ORDER BY alarms DESC, site_name ASC LIMIT 1
      )`;
    const alarmRankChain = `WITH ${devAlarmCte}, ${tenantAlarmCte}, ${topTenantCte}, ${siteAlarmCte}, ${topSiteCte}`;
    w.add(d2(35), `${alarmRankChain}
      SELECT s.SITE_ID, s.NAME AS site_name,
        COUNT(DISTINCT k.resId || '|' || k.tenantId || '|' || k.ts) AS sample_count,
        SUM(k.ifHCInOctetsSpeed) AS in_rate_sum,
        SUM(k.ifHCOutOctetsSpeed) AS out_rate_sum,
        SUM(k.ifHCInOctetsSpeed) + SUM(k.ifHCOutOctetsSpeed) AS total_rate_sum
      FROM top_site ts
      JOIN V_SITE s ON s.SITE_ID=ts.site_id
      JOIN ${NET} d ON d.projectId=s.SITE_ID AND d.tenantId=s.TENANT_ID
      JOIN EnterpriseNetworkLTP p ON p.refParentNE=d.id
      JOIN NetworkDeviceInterfaceKPI k ON k.resId=p.id
      WHERE ${recent(7)}
      GROUP BY s.SITE_ID, s.NAME
      HAVING s.NAME='D2-告警排名站点'
        AND SUM(k.ifHCInOctetsSpeed)>0 AND SUM(k.ifHCOutOctetsSpeed)>0
        AND COUNT(DISTINCT k.resId)>=2`, 1,
      '「这个站点」回指告警排名链：先按能归属到设备的全部历史告警（排除无主系统告警、按告警 CSN 去重、含已清除、不限时间）取告警最多客户，再按同一设备归属告警集合取该客户下告警最多站点；接口流量为最近 7 天全部去重采样的入/出方向字节/秒速率之和（双向=入+出），不是字节总量、每接口最新采样或窗口平均；采样计数按端口+租户+采样时间去重');
    w.extra(d2(35), `${alarmRankChain} SELECT ts.site_name FROM top_site ts WHERE ts.site_name='D2-告警排名站点'`, 1);
    w.extra(d2(35), `WITH ${devAlarmCte}, ${tenantAlarmCte}, ranked_tenant AS (
        SELECT alarms, ROW_NUMBER() OVER (ORDER BY alarms DESC, tenant_name ASC) AS rn FROM tenant_alarm
      )
      SELECT 1 WHERE
        (SELECT alarms FROM ranked_tenant WHERE rn=1) > (SELECT alarms FROM ranked_tenant WHERE rn=2)
        AND (SELECT alarms FROM ranked_tenant WHERE rn=1) >= ${RANK_ALARM_COUNT}`);
    w.extra(d2(35), `WITH ${devAlarmCte}, ${tenantAlarmCte}, ${topTenantCte}, ${siteAlarmCte}, ranked_site AS (
        SELECT alarms, ROW_NUMBER() OVER (ORDER BY alarms DESC, site_name ASC) AS rn FROM site_alarm
      )
      SELECT 1 WHERE
        (SELECT alarms FROM ranked_site WHERE rn=1) > (SELECT alarms FROM ranked_site WHERE rn=2)`);
    w.extra(d2(35), `WITH ${devAlarmCte} SELECT 1 WHERE
      (SELECT COALESCE(SUM(da.alarms),0) FROM dev_alarm da JOIN V_SITE s ON s.SITE_ID=da.site_id WHERE s.NAME='D2-告警排名站点') >
      (SELECT COALESCE(SUM(da.alarms),0) FROM dev_alarm da JOIN V_SITE s ON s.SITE_ID=da.site_id WHERE s.NAME='D2-流量对照站点')
      AND (SELECT s.NAME FROM dev_alarm da JOIN V_SITE s ON s.SITE_ID=da.site_id
        GROUP BY s.SITE_ID, s.NAME ORDER BY SUM(da.alarms) DESC, s.NAME LIMIT 1)='D2-告警对照站点'
      AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
        WHERE d.name='D2-流量排名设备-01' AND a.CLEARED=1)
      AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
        WHERE d.name='D2-流量排名设备-01' AND a.CLEARED=0)`);
    w.extra(d2(35), `SELECT 1 WHERE
      (SELECT COUNT(DISTINCT a.ALARMNAME) FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn)
       WHERE d.name='D2-流量排名设备-01' AND a.ALARMNAME IN ('设备重启','配置保存失败'))=2
      AND (SELECT COUNT(*) FROM T_CURRENT_ALARM WHERE MEDN IS NULL OR MEDN='') >= 2
      AND NOT EXISTS (SELECT 1 FROM (${primaryDomains.map(t => `SELECT a.CSN AS csn ${alarmFrom(t)} WHERE a.CSN IN (SELECT CSN FROM T_CURRENT_ALARM WHERE MEDN IS NULL OR MEDN='')`).join(' UNION ALL ')}) sys
        WHERE sys.csn IS NOT NULL)`);
    w.extra(d2(35), `WITH ${devAlarmCte} SELECT 1 WHERE
      (SELECT COALESCE(SUM(da.alarms),0) FROM dev_alarm da JOIN V_TENANT vt ON da.tenant_id=vt.REL_TENANT_ID
       WHERE vt.TENANT_NAME='D2-告警对照租户') >= ${GLOBAL_SITE_ALARM_COUNT}
      AND (SELECT COALESCE(SUM(da.alarms),0) FROM dev_alarm da JOIN V_TENANT vt ON da.tenant_id=vt.REL_TENANT_ID
       WHERE vt.TENANT_NAME='D2-告警对照租户') <
          (SELECT COALESCE(SUM(da.alarms),0) FROM dev_alarm da JOIN V_TENANT vt ON da.tenant_id=vt.REL_TENANT_ID
       WHERE vt.TENANT_NAME='D2-告警排名租户')`);
    w.extra(d2(35), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
       WHERE d.name='D2-流量排名设备-01' AND ${recent(7)})
      = (SELECT COUNT(DISTINCT k.resId || '|' || k.tenantId || '|' || k.ts) FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
       WHERE d.name='D2-流量排名设备-01' AND ${recent(7)})`);
    w.extra(d2(35), `SELECT COUNT(*) FROM NetworkDeviceInterfaceKPI k
      JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
      WHERE d.name='D2-流量排名设备-01' AND ${recent(7)}
      HAVING SUM(CASE WHEN k.ifHCInOctetsSpeed IS NULL AND k.ifHCOutOctetsSpeed > 0 THEN 1 ELSE 0 END)=1
        AND SUM(CASE WHEN k.ifHCOutOctetsSpeed IS NULL AND k.ifHCInOctetsSpeed > 0 THEN 1 ELSE 0 END)=1`, 1);
    w.extra(d2(35), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
      WHERE d.name='D2-流量排名设备-01' AND ${recent(7)}
      GROUP BY k.resId HAVING COUNT(DISTINCT k.ts)>1 AND COUNT(DISTINCT k.ifHCInOctetsSpeed)>1`, 2);
    w.extra(d2(35), `SELECT 1 WHERE
      (SELECT COALESCE(SUM(k.ifHCInOctetsSpeed),0) FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
       WHERE d.name='D2-对照流量设备-01' AND ${recent(7)} AND k.ifHCInOctetsSpeed IS NOT NULL) >
      (SELECT COALESCE(SUM(k.ifHCInOctetsSpeed),0) FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
       WHERE d.name='D2-流量排名设备-01' AND ${recent(7)} AND k.ifHCInOctetsSpeed IS NOT NULL)`);

    // 036：D2 专属站点内 AP 物理链路接入的交换机 → 接口接收带宽利用率小时均值趋势（YS023）
    const apSiteId = `(SELECT SITE_ID FROM V_SITE WHERE NAME='D2-AP接入测试站点')`;
    const apAttachedSwitch = `SELECT DISTINCT s.id
      FROM ${NET} s
      JOIN EnterprisePhysicalLink l ON (l.aNeResId=s.id OR l.zNeResId=s.id)
      JOIN ${NET} ap ON ap.id = CASE WHEN l.aNeResId=s.id THEN l.zNeResId ELSE l.aNeResId END
      WHERE s.projectId=${apSiteId}
        AND s.classification IN ('LSW','ne.category.switch')
        AND ap.classification IN ('AP','ne.category.fatap','ne.category.ap')`;
    const apTrendSql = `SELECT k.resId, substr(k.ts,1,13) AS hour, AVG(k.ifInBandRate) AS avg_in_band
      FROM NetworkDeviceInterfaceKPI k
      JOIN EnterpriseNetworkLTP p ON k.resId=p.id
      JOIN (${apAttachedSwitch}) sw ON p.refParentNE=sw.id
      WHERE ${recent(7)} AND k.ifInBandRate IS NOT NULL
      GROUP BY k.resId, substr(k.ts,1,13)`;
    w.add(d2(36), apTrendSql, 24,
      '接入 AP 的交换机按物理链路两端判断：交换机与无线接入点设备之间存在物理链路，模型虽有父设备属性但未作为 AP 接入关系发布或无数据，不得臆造字段；接口流量限定为命中交换机自身接口的接收带宽利用率，最近 7 天按 UTC 小时桶取平均');
    w.extra(d2(36), `SELECT l.id FROM EnterprisePhysicalLink l
      JOIN ${NET} s ON s.id=l.aNeResId
      JOIN ${NET} ap ON ap.id=l.zNeResId
      WHERE l.name='D2-AP上联链路' AND s.name='D2-接入AP交换机-01'
        AND s.projectId=${apSiteId} AND s.classification IN ('LSW','ne.category.switch')
        AND ap.classification IN ('AP','ne.category.fatap','ne.category.ap')`, 1);
    w.extra(d2(36), `SELECT d.id FROM ${NET} d
      WHERE d.projectId=${apSiteId} AND d.classification IN ('AP','ne.category.fatap','ne.category.ap')`, 1);
    w.extra(d2(36), `SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${NET} d ON p.refParentNE=d.id
      WHERE d.name='D2-接入AP交换机-01'`, 2);
    w.extra(d2(36), `SELECT d.id FROM ${NET} d
      WHERE d.projectId=${apSiteId} AND d.classification IN ('LSW','ne.category.switch')`, 2);
    w.extra(d2(36), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${NET} d ON p.refParentNE=d.id
       WHERE d.name='D2-未接AP交换机-01' AND ${recent(7)} AND k.ifInBandRate IS NOT NULL) > 0
      AND NOT EXISTS (SELECT 1 FROM (${apAttachedSwitch}) sw JOIN ${NET} d ON d.id=sw.id
        WHERE d.name IN ('D2-未接AP交换机-01','D2-非AP对端交换机-01'))
      AND NOT EXISTS (SELECT 1 FROM EnterprisePhysicalLink l JOIN ${NET} s ON (l.aNeResId=s.id OR l.zNeResId=s.id)
        JOIN ${NET} ap ON ap.id = CASE WHEN l.aNeResId=s.id THEN l.zNeResId ELSE l.aNeResId END
        WHERE s.name='D2-未接AP交换机-01' AND ap.classification IN ('AP','ne.category.fatap','ne.category.ap'))`);
    w.extra(d2(36), `SELECT 1 WHERE (SELECT COUNT(*) FROM (${apTrendSql})) <= 500`);
    w.extra(d2(36), `SELECT DISTINCT resId FROM (${apTrendSql})`, 2);

    // 037：交流电源离线的存储设备 → 宿主存储设备 → 风扇状态（YS068），完整全局条件含共享基线风扇
    const offlineAcFans = `SELECT f.id FROM SYS_Fan f JOIN ${STO} d ON f.parentResId=d.id
      WHERE EXISTS (SELECT 1 FROM SYS_PowerSupply c
        WHERE c.parentResId=d.id AND c.powerType='1' AND c.runningStatus='28')`;
    w.add(d2(37), offlineAcFans, 4);
    w.extra(d2(37), `${offlineAcFans} AND d.name='D2-交流断电存储-01'`, 3);
    w.extra(d2(37), `${offlineAcFans} AND d.name='D2-交流断电存储-02'`, 1);
    w.extra(d2(37), `SELECT c.id FROM SYS_PowerSupply c JOIN ${STO} d ON c.parentResId=d.id
      WHERE d.name='D2-交流断电存储-01' AND c.powerType='1' AND c.runningStatus='28'`, 2);
    w.extra(d2(37), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM SYS_PowerSupply c JOIN ${STO} d ON c.parentResId=d.id JOIN SYS_Fan f ON f.parentResId=d.id
        WHERE c.name='D2-直流断电电源-01' AND c.powerType='0' AND c.runningStatus='28'
          AND f.name='D2-直流断电风扇-01')
      AND EXISTS (SELECT 1 FROM SYS_PowerSupply c JOIN ${STO} d ON c.parentResId=d.id JOIN SYS_Fan f ON f.parentResId=d.id
        WHERE c.name='D2-交流在线电源-01' AND c.powerType='1' AND c.runningStatus='1'
          AND f.name='D2-交流在线风扇-01')
      AND NOT EXISTS (SELECT 1 FROM SYS_PowerSupply c JOIN ${STO} d ON c.parentResId=d.id JOIN SYS_Fan f ON f.parentResId=d.id
        WHERE c.powerType='1' AND c.runningStatus='28'
          AND f.name IN ('D2-直流断电风扇-01','D2-交流在线风扇-01'))`);
    w.extra(d2(37), `SELECT f.id FROM SYS_Fan f
      WHERE f.name='D2-交流断电风扇-01' AND f.runningStatus='3' AND f.unifiedHealthStatus=2 AND f.runLevel='2' AND f.type='调速风扇'`, 1);
    w.extra(d2(37), `SELECT f.id FROM SYS_Fan f
      WHERE f.name='D2-交流断电风扇-02' AND f.runningStatus='1' AND f.unifiedHealthStatus=3 AND f.runLevel='1' AND f.type='定速风扇'`, 1);

    // 038：Asia/Shanghai 固定站点创建时间点锚 + 路由器分类（覆盖两种线值）+ 华为本地化 → 接口 IP（R385）
    const routerLocalCreateMs = Date.parse('2026-10-27T06:07:36.000Z');
    w.add(d2(38), `SELECT p.ipAddress FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.classification IN ('ne.category.router','AR')
        AND d.manufacturer='华为'
        AND p.ipAddress IS NOT NULL AND p.ipAddress<>''`, 4);
    w.extra(d2(38), `SELECT p.ipAddress FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.classification='ne.category.router' AND d.manufacturer='华为'
        AND p.ipAddress IS NOT NULL AND p.ipAddress<>''`, 2);
    w.extra(d2(38), `SELECT p.ipAddress FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.classification='AR' AND d.manufacturer='华为'
        AND p.ipAddress IS NOT NULL AND p.ipAddress<>''`, 2);
    w.extra(d2(38), `SELECT p.ipAddress FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.manufacturer='新华三' AND p.ipAddress IS NOT NULL`, 2);
    w.extra(d2(38), `SELECT p.ipAddress FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.classification IN ('LSW','ne.category.switch') AND d.manufacturer='华为'
        AND p.ipAddress IS NOT NULL`, 2);
    w.extra(d2(38), `SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.manufacturer='华为' AND d.classification IN ('ne.category.router','AR')
        AND d.name IN ('D2-非华为路由器-01','D2-时区对照非华为路由器-01','D2-路由器站点交换机-01','D2-时区对照交换机-01'))`);
    w.extra(d2(38), `SELECT p.id FROM EnterpriseNetworkLTP p
      JOIN ${NET} d ON p.refParentNE=d.id
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.CREATE_TIME=${routerLocalCreateMs}
        AND d.manufacturer='华为' AND d.classification IN ('ne.category.router','AR')
        AND p.ipAddress=d.ipAddress`, 1);
    w.extra(d2(38), `SELECT v.SITE_ID FROM V_SITE v
      WHERE v.NAME='D2-路由器站点' AND v.CREATE_TIME=${Date.parse('2026-10-27T06:07:36.000Z')}`, 1);
    w.extra(d2(38), `SELECT v.SITE_ID FROM V_SITE v
      WHERE v.NAME='D2-路由器时区对照站点' AND v.CREATE_TIME=${Date.parse('2026-10-27T14:07:36.000Z')}`, 1);

    // 039：条码精确匹配硬盘 → 宿主闪存存储设备 → 设备粒度去重（#53 O1 / R717）
    const barcode = '2102354MDY10MB000216';
    const barcodeDiskToFlash = `FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
      WHERE c.barCode='${barcode}' AND d.subClassName='EnterpriseStorage'`;
    w.add(d2(39), `SELECT DISTINCT d.id, d.name ${barcodeDiskToFlash}`, 2);
    w.extra(d2(39), `SELECT 1 WHERE
      (SELECT COUNT(*) ${barcodeDiskToFlash}) = 4
      AND (SELECT COUNT(DISTINCT d.id) ${barcodeDiskToFlash}) = 2
      AND (SELECT COUNT(*) ${barcodeDiskToFlash} AND d.name='D2-闪存存储-目标-01') = 2
      AND (SELECT COUNT(*) ${barcodeDiskToFlash} AND d.name='D2-闪存存储-目标-02') = 2`);
    w.extra(d2(39), `SELECT d.id FROM ${STO} d
      JOIN V_SITE s ON d.projectId=s.SITE_ID
      WHERE s.NAME='D2-闪存存储测试站点'
        AND d.name IN ('D2-闪存存储-目标-01','D2-闪存存储-目标-02')
        AND d.subClassName='EnterpriseStorage'`, 2);
    w.extra(d2(39), `SELECT 1 WHERE
      (SELECT COUNT(*) FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
       WHERE c.barCode='${barcode}' AND d.subClassName IN ('FusionStorageDevice','HPEStorageDevice')
         AND d.name IN ('D2-分布式存储-对照-01','D2-第三方存储-对照-02')) = 2
      AND NOT EXISTS (SELECT 1 FROM (SELECT DISTINCT d.id, d.name ${barcodeDiskToFlash}) hit
        WHERE hit.name IN ('D2-分布式存储-对照-01','D2-第三方存储-对照-02'))`);
    w.extra(d2(39), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
        WHERE d.name='D2-闪存存储-其他条码-03' AND d.subClassName='EnterpriseStorage'
          AND c.barCode='${barcode}0')
      AND NOT EXISTS (SELECT 1 FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
        WHERE d.name='D2-闪存存储-其他条码-03' AND c.barCode='${barcode}')
      AND NOT EXISTS (SELECT 1 FROM (SELECT DISTINCT d.id, d.name ${barcodeDiskToFlash}) hit
        WHERE hit.name='D2-闪存存储-其他条码-03')`);
    w.extra(d2(39), `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
        WHERE d.name='D2-闪存存储-目标-01' AND c.barCode='2102354MDY10MB000999')
      AND EXISTS (SELECT 1 FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id
        WHERE d.name='D2-闪存存储-目标-01' AND c.barCode='${barcode}')`);
  },

  counterexamples: [
    { questionId: d2(1), checkIndex: 1, sql: `UPDATE ServerDeviceKPI SET memUsage=10 WHERE resId=(SELECT id FROM ${SRV} WHERE name='D2-高内存服务器-01')`, sharedFixture: false },
    { questionId: d2(7), checkIndex: 0, sql: "DELETE FROM EntTerminalElement WHERE name LIKE 'D2-总部终端-%'", sharedFixture: false },
    { questionId: d2(10), checkIndex: 0, sql: "UPDATE PhysicalServerPSU SET ratedPower=100 WHERE name='D2-高功率电源-01'", sharedFixture: false },
    { questionId: d2(11), checkIndex: 0, sql: "UPDATE PhysicalServerDisk SET unifiedHealthStatus=1 WHERE name='D2-异常盘-01'", sharedFixture: false },
    { questionId: d2(27), checkIndex: 0, sql: (anchor, timeZone) => {
      const calendar = createZonedCalendar(Date.parse(anchor), timeZone);
      return `UPDATE NetworkDeviceInterfaceKPI SET ifOutBandRate=1 WHERE ts >= '${new Date(calendar.todayStart).toISOString()}' AND resId IN (SELECT id FROM EnterpriseNetworkLTP WHERE refParentNE=(SELECT id FROM ${NET} WHERE name='D2-流出设备-01'))`;
    }, sharedFixture: false },
    { questionId: d2(29), checkIndex: 0, sql: "UPDATE EnterpriseSlot SET unifiedHealthStatus=1 WHERE name='D2-故障电源插槽-01'", sharedFixture: false },
    { questionId: d2(30), checkIndex: 0, sql: `UPDATE ${NET} SET unifiedStatus='1' WHERE name='D2-智造接入交换机-01'`, sharedFixture: false },
    { questionId: d2(31), checkIndex: 0, sql: "UPDATE T_CURRENT_ALARM SET CLEARED=1, CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE MENAME IN ('D2-澄川未清除网络-01','D2-澄川未清除服务器-01') AND CLEARED=0", sharedFixture: false },
    { questionId: d2(32), checkIndex: 0, sql: "UPDATE V_SITE SET CREATE_TIME=1781507625000 WHERE NAME='D2-创建时间测试站点'", sharedFixture: false },
    { questionId: d2(33), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET direction='unidirectional' WHERE name='D2-双向链路-01'", sharedFixture: false },
    { questionId: d2(34), checkIndex: 0, sql: "UPDATE T_CURRENT_ALARM SET CLEARED=1, CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE MENAME IN ('D2-析取告警交换机-01','D2-析取告警交换机-02','D2-析取链路告警交换机-04','D2-析取多告警交换机-05') AND CLEARED=0", sharedFixture: false },
    { questionId: d2(35), checkIndex: 0, sql: `UPDATE NetworkDeviceInterfaceKPI SET ifHCInOctetsSpeed=0, ifHCOutOctetsSpeed=0 WHERE resId IN (SELECT id FROM EnterpriseNetworkLTP WHERE refParentNE=(SELECT id FROM ${NET} WHERE name='D2-流量排名设备-01'))`, sharedFixture: false },
    { questionId: d2(36), checkIndex: 0, sql: "UPDATE EnterprisePhysicalLink SET zNeResId=aNeResId WHERE name='D2-AP上联链路'", sharedFixture: false },
    { questionId: d2(37), checkIndex: 1, sql: "UPDATE SYS_PowerSupply SET runningStatus='2' WHERE name IN ('D2-交流断电电源-01','D2-交流断电备用电源-01')", sharedFixture: false },
    { questionId: d2(38), checkIndex: 0, sql: "UPDATE V_SITE SET CREATE_TIME=CREATE_TIME+1000 WHERE NAME IN ('D2-路由器站点','D2-路由器时区对照站点')", sharedFixture: false },
    { questionId: d2(39), checkIndex: 0, sql: "UPDATE SYS_StorageDisk SET barCode='2102354MDY10MB000000' WHERE name IN ('D2-目标盘-01','D2-目标盘-02','D2-目标盘-04','D2-目标盘-05')", sharedFixture: false },
  ],
};
