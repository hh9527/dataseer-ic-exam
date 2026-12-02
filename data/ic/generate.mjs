import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkExamCoverage } from './coverage.mjs';
import { generateBackground } from './engine/background.mjs';
import { OwnershipConflictError, OwnershipLedger, ScenarioBuilder } from './engine/scenario-builder.mjs';
import {
  createSchemaContext,
  grain,
  hash,
  hash32,
  hashFile,
  iso,
  keyedRandom,
  leaves,
  loadCatalog,
  loadModel,
  quote,
  validateOptions,
} from './engine/schema.mjs';
import { resolveVolumes, sharedBaseline } from './exams/registry.mjs';
import { alarmEvent, alarmFamilies, alarmFields, alarmProfile } from './icloud-alarm-profiles.mjs';
import { createAvailability } from './icloud-availability.mjs';
import { categoryRandom } from './icloud-category-profiles.mjs';
import { createKpiWaves } from './kpi-waveforms.mjs';
import { createPonOptics } from './pon-optics.mjs';
import { hasValidationFailures, validate } from './validate.mjs';

export { loadModel, validate };

const defaultQuestions = fileURLToPath(new URL('../../questions/', import.meta.url));

// Compress exceptional peaks smoothly instead of clipping many samples to 100.
const utilization = value => (value <= 92 ? Math.max(0, value) : 92 + 8 * (1 - Math.exp(-(value - 92) / 8)));

const profiles = {
  ServerDeviceKPI: {
    cpuUsage: [[78, 16], [45, 10], [12, 7]],
    memUsage: [[66, 15], [48, 9], [22, 8]],
    systemPower: [[860, 160], [540, 80], [300, 40]],
    averagePower: [[820, 140], [510, 70], [280, 35]],
    peakPower: [[1180, 190], [760, 95], [420, 50]],
  },
  StorageDeviceKPI: {
    cpuusage: [[86, 10], [40, 10], [10, 6]],
    memoryusage: [[78, 10], [45, 8], [20, 8]],
  },
  StorageHardDriveKPI: {
    utility: [[85, 8], [45, 12], [12, 8]],
    avgreadiosize: [[512, 96], [256, 64], [64, 32]],
    avgwriteiosize: [[410, 80], [200, 48], [48, 24]],
  },
};

const defaultWaves = createKpiWaves(20261031);
const defaultAvailability = createAvailability(20261031);

export function metricValue(table, column, index, sample, interval, random, samples = 1, startMs = 0, waves = defaultWaves, online = null, sampleTime = startMs + sample * interval) {
  const elapsed = sample * interval;
  // A synthetic UTC+08 business clock: peaks around afternoon, quiet nights,
  // lower weekends and occasional resource-specific incidents.
  const clock = new Date(startMs + elapsed + 8 * 3600000);
  const hour = clock.getUTCHours() + clock.getUTCMinutes() / 60;
  const shape = waves(table, column, index);
  const { daily, load: dayLoad, jitter } = shape.at(startMs + elapsed);
  const weekday = ![0, 6].includes(clock.getUTCDay());
  const incident = (Math.floor(elapsed / 86400000) + index) % 11 === 3
    ? Math.exp(-Math.pow((hour - 15) / 1.2, 2)) : 0;
  const progress = sample / Math.max(1, samples - 1);
  const trend = progress * [18, -12, 2][index % 3] * shape.trend;
  const load = dayLoad * (weekday ? 1 : 0.76);
  const variation = jitter * 8;
  const profile = profiles[table]?.[column]?.[index % 3];
  if (/effcnt$/i.test(column)) return 1;
  const noise = (random() - 0.5) * 1.2;
  if (profile) {
    const number = Math.max(0, profile[0] * shape.baseline + profile[1] * daily + trend * 0.25
      + (index % 7 - 3) * 0.5 + variation + noise + incident * profile[1]);
    return /power|iosize/i.test(column) ? number : utilization(number);
  }
  if (/onlineRate/i.test(column)) {
    return (online ?? ((time, span) => defaultAvailability.rate({ id: `${table}:${index}` }, time, span)))(sampleTime, interval);
  }
  if (/optics.*power/i.test(column)) return (/tx/i.test(column) ? -4 : -20) + daily * 1.5 - incident * 3;
  if (/rssi/i.test(column)) return -65 + daily * 7 - incident * 8;
  if (/noise/i.test(column)) return -96 + daily * 3 + incident * 7;
  if (/temperature/i.test(column)) return 33 + load * 25 + (index % 5) + incident * 20 + noise;
  if (/loss|retry.*rate|PortPER/i.test(column)) return Math.max(0, 0.08 + load * 0.15 + incident * 3 + noise * 0.03);
  if (/errors?|BipError/i.test(column)) return Math.round(load * 2 + incident * (20 + (index % 5)));
  if (/jitter/i.test(column)) return 0.3 + load * 2 + incident * 12;
  if (/PingRespTime/i.test(column)) return Math.max(1, [24, 55, 82][index % 3] * shape.baseline + daily * 8 + variation + incident * 45 + noise);
  if (/delay/i.test(column)) return 2 + load * 12 + incident * 80;
  if (/^(portCount|adminStatusCount)$/i.test(column)) return table === 'NetworkDeviceKPI' ? 4 : 48;
  if (/^(portUsedCount|operStatusCount)$/i.test(column)) return Math.round((table === 'NetworkDeviceKPI' ? 4 : 48) * load);
  if (/count|Terminals/i.test(column)) return Math.round(8 + (20 + (index % 8) * 8) * load + incident * 10);
  if (/speed|traffic|octets|bytes|Ethport.*Rate/i.test(column)) {
    const scale = /bytes|octets(?!speed)/i.test(column) ? 100000000 : 100000;
    return Math.max(0, scale * (1 + (index % 6) * 0.35) * (load + incident * 0.25 + noise * 0.005));
  }
  if (/power/i.test(column)) return 150 + index * 10 + daily * 20;
  return utilization([68, 45, 18][index % 3] * shape.baseline + daily * 9 + trend
    + (index % 7 - 3) * 0.8 + variation + noise + incident * 18);
}

const deviceFamilies = ['EntNetworkElementView', 'PhysicalServerView', 'HuaweiStorageDevice', 'EntPonElement', 'FCSwitchDevice'];

function buildDeviceLookup(rows) {
  const map = new Map();
  for (const family of deviceFamilies) {
    for (const row of rows.get(family) ?? []) {
      map.set(row.id, { family, row });
    }
  }
  return map;
}

function deriveRelationsAndPorts({ model, schemaCtx, rows, tier0Counts, hooks, ledger, examProfile, waves, samples, interval, startMs }) {
  const { tables, byId } = schemaCtx;
  const groups = new Map();
  const identityField = field => field.is_key || ['oriResId', 'frameDn', 'diskId', 'name', 'slotNativeId', 'sn'].includes(field.column);

  for (const relation of model.relations) {
    if (byId.get(relation.from_dataset).scope.length || byId.get(relation.to_dataset).scope.length) continue;
    for (const pair of leaves(relation.key)) {
      let fromTable = relation.from_table;
      let toTable = relation.to_table;
      let fromColumn = pair.from_column;
      let toColumn = pair.to_column;
      let field = tables.get(fromTable).fields.find(entry => entry.column === fromColumn);
      const targetField = tables.get(toTable).fields.find(entry => entry.column === toColumn);
      if (identityField(field) && !identityField(targetField)) {
        [fromTable, toTable] = [toTable, fromTable];
        [fromColumn, toColumn] = [toColumn, fromColumn];
        field = targetField;
      }
      if (identityField(field) || /tenant_?id/i.test(fromColumn) || ['projectId', 'refParentSubnet', 'parentOltResId'].includes(fromColumn)) continue;
      const key = `${fromTable}.${fromColumn}`;
      if (!groups.has(key)) groups.set(key, { table: fromTable, column: fromColumn, targets: [] });
      const targets = groups.get(key).targets;
      if (!targets.some(target => target.table === toTable && target.column === toColumn)) {
        targets.push({ table: toTable, column: toColumn });
      }
    }
  }

  const isExplicit = (table, row) => hooks.explicitComponents.get(table)?.has(String(row[schemaCtx.primaryKey(table)])) ?? false;
  const isPinned = (table, row, col) => ledger?.isPinned(table, row[schemaCtx.primaryKey(table)], col) ?? false;

  // 多遍解析 Tier-0 通用关系引用，跳过已被卷显式绑定的行与 pinnedFields
  for (let pass = 0; pass < 3; pass++) {
    for (const group of groups.values()) {
      if (examProfile && group.table === 'EnterprisePhysicalLink') continue;
      if (group.table === 'EnterpriseNetworkLTP' && group.column === 'refParentNE') continue;
      const t0Limit = tier0Counts.get(group.table) ?? 0;
      const list = rows.get(group.table);
      for (let index = 0; index < t0Limit && index < list.length; index++) {
        const row = list[index];
        if (isExplicit(group.table, row) || isPinned(group.table, row, group.column)) continue;
        const target = group.targets[index % group.targets.length];
        const candidates = rows.get(target.table);
        row[group.column] = candidates[index % (tier0Counts.get(target.table) || candidates.length)][target.column];
      }
    }
  }

  // 派生以太网口 EnterpriseNetworkLTP（UPS/Printer 在考卷模式下声明 ports=0，不挂载多余以太网口）
  const tier0LtpTemplate = rows.get('EnterpriseNetworkLTP');
  const nextLtp = [];
  const netRows = rows.get('EntNetworkElementView');
  const t0NetCount = tier0Counts.get('EntNetworkElementView') ?? netRows.length;

  function populatePortFields(portRow, device, portIdx, waveIndex) {
    portRow.refParentNE = device.id;
    portRow.parentResId = device.id;
    portRow.tenantId = device.tenantId;
    if ('projectId' in portRow) portRow.projectId = device.projectId;
    portRow.name = `GigabitEthernet0/0/${portIdx + 1}`;
    portRow.alias = portRow.name;
    portRow.portIndex = String(portIdx + 1);
    portRow.nativeId = portRow.name;
    portRow.bandwidth = portIdx === 3 ? 10000000000 : 1000000000;
    if (Object.hasOwn(portRow, 'interfaceType')) portRow.interfaceType = '2';
    portRow.ifType = 2;
    if (Object.hasOwn(portRow, 'isPort')) portRow.isPort = 1;
    const active = metricValue('NetworkDeviceKPI', 'operStatusCount', waveIndex,
      samples - 1, interval, () => 0.5, samples, startMs, waves);
    portRow.operState = portIdx < active ? 'active' : 'inactive';
    if ('derivedOccupied' in portRow) portRow.derivedOccupied = portRow.operState === 'active' ? 0 : [0, 1, null][portIdx % 3];
  }

  netRows.forEach((device, devIdx) => {
    const isNonEthernet = examProfile && (
      ['ne.category.ups', 'ne.category.printer', 'UPS', 'Printer'].includes(device.classification)
      || ['Ups', 'Printer'].includes(device.typeId)
    );
    const portCount = hooks.devicePorts.has(device.id)
      ? hooks.devicePorts.get(device.id)
      : (isNonEthernet ? 0 : 4);
    const waveIndex = devIdx < t0NetCount ? devIdx : (hash32(device.id) & 0x7fffffff);
    for (let p = 0; p < portCount; p++) {
      let portRow;
      if (devIdx < t0NetCount && p < 4) {
        portRow = tier0LtpTemplate[devIdx * 4 + p];
      } else {
        const idx = nextLtp.length;
        portRow = schemaCtx.createDefaultRow('EnterpriseNetworkLTP', idx, {
          id: `EnterpriseNetworkLTP-${device.id}-p${p + 1}`,
          ipAddress: `10.${200 + (Math.floor(idx / (254 * 256)) % 16)}.${Math.floor(idx / 254) % 256}.${(idx % 254) + 1}`,
        });
      }
      populatePortFields(portRow, device, p, waveIndex);
      nextLtp.push(portRow);
    }
  });
  rows.set('EnterpriseNetworkLTP', nextLtp);

  // 绑定网络光模块（跳过显式绑定的行，并避免同一端口被重复占用引发 Optional/One 基数越界）
  const portsByDevice = Map.groupBy(nextLtp, port => port.refParentNE);
  const usedOpticPorts = new Set();
  for (const row of rows.get('EnterpriseOpticalModule')) {
    if (!isExplicit('EnterpriseOpticalModule', row)) continue;
    const firstPort = portsByDevice.get(row.neResId)?.[0];
    if (firstPort && !row.ifName) row.ifName = firstPort.name;
    usedOpticPorts.add(`${row.neResId}\0${row.ifName}`);
  }
  let opticCursor = 0;
  rows.get('EnterpriseOpticalModule').forEach((row, index) => {
    if (isExplicit('EnterpriseOpticalModule', row)) return;
    let port = nextLtp[(index * 4) % nextLtp.length];
    if (usedOpticPorts.has(`${port.refParentNE}\0${port.name}`)) {
      while (opticCursor < nextLtp.length && usedOpticPorts.has(`${nextLtp[opticCursor].refParentNE}\0${nextLtp[opticCursor].name}`)) {
        opticCursor++;
      }
      if (opticCursor < nextLtp.length) port = nextLtp[opticCursor++];
    }
    usedOpticPorts.add(`${port.refParentNE}\0${port.name}`);
    row.neResId = port.refParentNE;
    row.ifName = port.name;
    row.tenantId = port.tenantId;
    row.projectId = port.projectId;
  });

  // 存储设备 parentResId 默认同步至 projectId
  for (const storage of rows.get('HuaweiStorageDevice')) {
    if (!isPinned('HuaweiStorageDevice', storage, 'parentResId')) {
      storage.parentResId = storage.projectId;
    }
  }

  // 子资源统一继承宿主 tenantId 与 projectId（含 Tier-0、Tier-1、Tier-2）
  const parentColumns = new Set(['parentResId', 'refParentNE', 'neResId', 'cardResId', 'portResId', 'accessDeviceId']);
  const syncChildOwnership = () => {
    for (let pass = 0; pass < 3; pass++) {
      for (const group of groups.values()) {
        if (!parentColumns.has(group.column)) continue;
        if (group.table === 'HuaweiStorageDevice') continue;
        const pk = schemaCtx.primaryKey(group.table);
        const targetIndex = new Map();
        for (const target of group.targets) {
          for (const candidate of rows.get(target.table)) {
            const key = candidate[target.column];
            if (key !== undefined && key !== null) targetIndex.set(`${target.table}:${key}`, candidate);
          }
        }
        for (const row of rows.get(group.table)) {
          const fkVal = row[group.column];
          if (fkVal === undefined || fkVal === null || fkVal === '') continue;
          let parent = null;
          for (const target of group.targets) {
            parent = targetIndex.get(`${target.table}:${fkVal}`);
            if (parent) break;
          }
          if (!parent) continue;
          const rowKey = row[pk];
          const tenant = parent.tenantId ?? parent.TENANT_ID;
          if (tenant !== undefined && 'tenantId' in row && !ledger?.isPinned(group.table, rowKey, 'tenantId')) {
            row.tenantId = tenant;
          }
          if (parent.projectId !== undefined) {
            for (const col of ['projectId', 'refParentSubnet', 'siteId']) {
              if (col in row && !ledger?.isPinned(group.table, rowKey, col)) {
                row[col] = parent.projectId;
              }
            }
          }
        }
      }
    }
  };
  syncChildOwnership();

  // 构造并校验链路冗余字段与端口字段
  const deviceLookup = buildDeviceLookup(rows);
  const serverPortsByHost = Map.groupBy(rows.get('PhysicalServerPort'), p => p.parentResId);

  function bindLinkEndpoints(linkRow, aDev, zDev, status) {
    Object.assign(linkRow, {
      aNeResId: aDev.id,
      zNeResId: zDev.id,
      aNeName: aDev.name,
      zNeName: zDev.name,
      aNeIp: aDev.ipAddress ?? '',
      zNeIp: zDev.ipAddress ?? '',
      tenantId: aDev.tenantId,
      projectId: aDev.projectId,
      ...(status !== undefined ? { linkStatus: status } : {}),
    });
    const endPorts = [aDev, zDev].map(dev => {
      const ltpList = portsByDevice.get(dev.id);
      if (ltpList?.length) {
        return { kind: 'ltp', port: ltpList[0], bandwidth: ltpList[0].bandwidth };
      }
      if (dev.oriResId) {
        const srvPorts = serverPortsByHost.get(dev.oriResId);
        if (srvPorts?.length) {
          return { kind: 'server', port: srvPorts[0], bandwidth: 10000000000 };
        }
      }
      return { kind: 'none', port: null, bandwidth: null };
    });
    const speeds = endPorts.map(e => e.bandwidth).filter(Boolean);
    linkRow.speed = String((speeds.length ? Math.min(...speeds) : 1000000000) / 1000000);
    for (const [idx, prefix] of ['a', 'z'].entries()) {
      const info = endPorts[idx];
      if (info.kind === 'ltp') {
        Object.assign(linkRow, {
          [`${prefix}PortDn`]: info.port.id,
          [`${prefix}PortName`]: info.port.name,
          [`${prefix}PortAlias`]: info.port.alias,
          [`${prefix}PortIp`]: info.port.ipAddress,
        });
      } else if (info.kind === 'server') {
        Object.assign(linkRow, {
          [`${prefix}PortDn`]: info.port.id,
          [`${prefix}PortName`]: info.port.name,
          [`${prefix}PortAlias`]: '',
          [`${prefix}PortIp`]: '',
        });
      } else {
        Object.assign(linkRow, {
          [`${prefix}PortDn`]: '',
          [`${prefix}PortName`]: '',
          [`${prefix}PortAlias`]: '',
          [`${prefix}PortIp`]: '',
        });
      }
    }
  }

  const linkRows = rows.get('EnterprisePhysicalLink');
  if (examProfile) {
    const eligibleNet = netRows.filter(d => (portsByDevice.get(d.id)?.length ?? 0) > 0);
    const bySite = Map.groupBy(eligibleNet, d => d.projectId);
    const byTenant = Map.groupBy(eligibleNet, d => d.tenantId);
    // 背景链路 source 取同租户设备数 >1 的设备；每 5 条取一条跨站点远端，其余取同站点本端。
    const linkedDevices = eligibleNet.filter(d => (byTenant.get(d.tenantId)?.length ?? 0) > 1);
    for (const [index, row] of linkRows.entries()) {
      const source = linkedDevices[index % linkedDevices.length];
      const peers = byTenant.get(source.tenantId);
      const local = (bySite.get(source.projectId) ?? []).filter(d => d !== source);
      const remote = peers.filter(d => d.projectId !== source.projectId);
      const candidates = (index % 5 === 0 || !local.length) && remote.length ? remote : local;
      const target = candidates[index % candidates.length];
      bindLinkEndpoints(row, source, target, row.linkStatus);
    }
    for (const spec of hooks.addedLinks) {
      const row = schemaCtx.createDefaultRow('EnterprisePhysicalLink', linkRows.length, { id: spec.id, ...spec.props });
      bindLinkEndpoints(row, spec.aHandle, spec.zHandle, spec.props.linkStatus);
      Object.assign(row, spec.props);
      schemaCtx.validateRow('EnterprisePhysicalLink', row);
      linkRows.push(row);
    }
  } else {
    // 非考卷模式保持 5 族多态端点以覆盖全部 model.relations，并同步端点名称/IP/端口冗余字段
    for (const row of linkRows) {
      const a = deviceLookup.get(row.aNeResId)?.row;
      const z = deviceLookup.get(row.zNeResId)?.row;
      if (a && z) {
        bindLinkEndpoints(row, a, z, row.linkStatus);
      }
    }
  }
}

export function generate(options, model = loadModel(options.contract, options.catalog)) {
  const { output, seed, resources, days, intervalMinutes, anchor: inputAnchor, storageGapHours = 0, alarmsPerResourcePerDay = 2 } = options;

  // 阶段 1：契约加载与参数校验
  const { anchor, anchorMs, interval, samples, startMs } = validateOptions(options);
  const { catalogBytes, catalog } = loadCatalog(options.catalog ?? process.env.IC_SOURCE_CATALOG);
  const schemaCtx = createSchemaContext(model, catalog, { seed, resources, tenants: options.tenants, anchorMs });
  const resolved = options.examProfile ? resolveVolumes(options.volumes) : { includeSharedBaseline: false, volumes: [] };

  // 阶段 2：生成 Tier-0 背景世界
  const waves = createKpiWaves(seed);
  const availability = createAvailability(seed);
  const bg = generateBackground(schemaCtx, { seed, resources, anchorMs, availability });
  const { rows, tier0Counts, namedSites, namedSiteRefs } = bg;

  const ledger = options.examProfile ? new OwnershipLedger() : null;
  const hooks = {
    explicitComponents: new Map(),
    devicePorts: new Map(),
    pinnedStatus: new Set(),
    addedLinks: [],
    addedAlarms: [],
    metricOverrides: [],
    customMetrics: [],
    extraTimes: [],
  };

  let shared = null;
  if (options.examProfile) {
    // 阶段 3：构建 Tier-1 共享基座并冻结锁定
    if (resolved.includeSharedBaseline) {
      const baselineBuilder = new ScenarioBuilder({
        owner: sharedBaseline.id,
        schemaCtx,
        rows,
        ledger,
        hooks,
        availability,
      });
      shared = sharedBaseline.build({
        builder: baselineBuilder,
        rows,
        anchorMs,
        anchor,
        namedSiteRefs,
        schemaCtx,
        ledger,
        availability,
        options,
      });
      ledger.freezeOwner(sharedBaseline.id);
    }

    // 阶段 4：按拓扑依赖顺序执行各卷 build(ctx)，实施快照防篡改校验
    for (const volume of resolved.volumes) {
      if (!volume.build) continue;
      const before = ledger.snapshotNonOwned(rows, volume.id, schemaCtx.primaryKey);
      const volBuilder = new ScenarioBuilder({
        owner: volume.id,
        schemaCtx,
        rows,
        ledger,
        hooks,
        availability,
      });
      try {
        volume.build({
          builder: volBuilder,
          shared,
          rows,
          anchorMs,
          anchor,
          namedSiteRefs,
          schemaCtx,
          ledger,
          availability,
          options,
        });
        ledger.assertNoUnauthorizedMutations(rows, volume.id, before, schemaCtx.primaryKey);
      } catch (err) {
        if (err instanceof OwnershipConflictError) throw err;
        err.message = `[volume=${volume.id}, stage=build] ${err.message}`;
        throw err;
      }
    }

    // 根据 availability 收口未显式钉死的网络设备在线状态
    for (const [index, row] of rows.get('EntNetworkElementView').entries()) {
      if (hooks.pinnedStatus.has(row.id) || ledger.isPinned('EntNetworkElementView', row.id, 'unifiedStatus')) continue;
      const identity = { id: row.id ?? `EntNetworkElementView:${index}`, classification: row.classification ?? '' };
      row.unifiedStatus = availability.rate(identity, anchorMs - 1, 1) === 0 ? '1' : '0';
    }
  }

  // 阶段 5：统一派生关系、端口、光模块、链路冗余与父子归属
  deriveRelationsAndPorts({
    model,
    schemaCtx,
    rows,
    tier0Counts,
    hooks,
    ledger,
    examProfile: Boolean(options.examProfile),
    waves,
    samples,
    interval,
    startMs,
  });

  // 构建 KPI 序列与稳定 seriesIndex（保证 Tier-0 与他卷下标零漂移）
  const { tables } = schemaCtx;
  const pon = rows.get('EntPonElement');
  const kpiSeriesIndex = new Map();
  const ownerTables = {
    NetworkDeviceInterfaceKPI: 'EnterpriseNetworkLTP',
    NetworkDeviceBoardKPI: 'EnterpriseSlot',
    LinkOnlineKPI: 'EntPonElement',
    ServerDeviceKPI: 'PhysicalServerView',
    StorageDeviceKPI: 'HuaweiStorageDevice',
    StorageHardDriveKPI: 'SYS_StorageDisk',
  };

  for (const [table, dataset] of tables) {
    if (!dataset.fields.some(field => field.column === 'ts')) continue;
    const ownerTable = ownerTables[table] ?? (table.startsWith('Pon') ? 'EntPonElement' : 'EntNetworkElementView');
    const apSeries = { NetworkAPKPI: 1, NetworkApRadioKPI: 2, NetworkApRadioSsidKPI: 3 }[table];
    const ponPorts = table === 'PonDevicePonPortKPI';
    const owners = apSeries
      ? rows.get('EntNetworkElementView').filter(row => ['ne.category.fatap', 'AP'].includes(row.classification))
      : ponPorts
        ? pon.filter(row => row.classification === 'ne.category.olt')
        : rows.get(ownerTable);
    if (!owners.length) throw new Error(`No eligible resource owners for ${table}`);

    const t0OwnerCount = tier0Counts.get(ownerTable) ?? 0;
    const ownerTier0Index = new Map(rows.get(ownerTable).map((r, i) => [r, i]));
    const baseTemplate = rows.get(table)[0];
    const seriesIdxMap = new Map();
    kpiSeriesIndex.set(table, seriesIdxMap);

    if (apSeries || ponPorts) {
      const perOwner = apSeries || 4;
      const list = [];
      let apCounter = 0;
      owners.forEach(owner => {
        const rawIdx = ownerTier0Index.get(owner) ?? -1;
        const isTier0 = rawIdx >= 0 && rawIdx < t0OwnerCount;
        const baseSeq = isTier0 ? apCounter++ : (hash32(owner.id) & 0x0fffffff);
        for (let part = 0; part < perOwner; part++) {
          const index = baseSeq * perOwner + part;
          const resId = table === 'NetworkAPKPI' ? owner.id : schemaCtx.id(table, list.length);
          const row = {
            ...baseTemplate,
            resId,
            parentId: owner.id,
            tenantId: owner.tenantId,
            projectId: owner.projectId,
            ...(table === 'NetworkApRadioKPI' ? { radioName: `Radio${part + 1}` } : {}),
            ...(table === 'NetworkApRadioSsidKPI' ? { ssidName: ['Campus-Office', 'Campus-Guest', 'Campus-IoT'][part] } : {}),
            ...(ponPorts ? { portName: `GPON0/0/${part + 1}` } : {}),
          };
          list.push(row);
          seriesIdxMap.set(row, index);
        }
      });
      rows.set(table, list);
      continue;
    }

    if (table === 'PonDeviceOnuKPI') {
      const onus = pon.filter(entry => entry.classification === 'ne.category.pon.onu');
      const t0PonCount = tier0Counts.get('EntPonElement') ?? 0;
      const list = onus.map((onu, idx) => {
        const rawIdx = ownerTier0Index.get(onu) ?? -1;
        const stableIdx = rawIdx >= 0 && rawIdx < t0PonCount ? idx : (hash32(onu.id) & 0x7fffffff);
        const row = {
          ...baseTemplate,
          resId: onu.id,
          tenantId: onu.tenantId,
          parentId: onu.parentOltResId,
          ...('projectId' in baseTemplate ? { projectId: onu.projectId } : {}),
        };
        seriesIdxMap.set(row, stableIdx);
        return row;
      });
      rows.set(table, list);
      continue;
    }

    const combinedOwners = table === 'StorageDeviceKPI'
      ? [...owners.map((o, i) => ({ owner: o, t0: i < t0OwnerCount, stableIdx: i < t0OwnerCount ? i : (hash32(o.id) & 0x7fffffff) })),
        ...rows.get('FCSwitchDevice').map((o, i) => ({
          owner: o,
          t0: i < (tier0Counts.get('FCSwitchDevice') ?? 0),
          stableIdx: i < (tier0Counts.get('FCSwitchDevice') ?? 0) ? (t0OwnerCount + i) : (hash32(o.id) & 0x7fffffff),
        }))]
      : owners.map((o, i) => ({
        owner: o,
        t0: i < t0OwnerCount,
        stableIdx: i < t0OwnerCount ? i : (hash32(o.id ?? o.resId ?? o.slotNativeId ?? String(i)) & 0x7fffffff),
      }));

    const baseRows = rows.get(table);
    const list = combinedOwners.map(({ owner, stableIdx }, idx) => {
      const row = { ...(baseRows[idx] ?? baseTemplate) };
      row.resId = (table === 'NetworkDeviceBoardKPI' ? owner.slotNativeId : owner.id)
        ?? owner.resId ?? owner.diskId ?? schemaCtx.id(ownerTable, idx);
      if ('tenantId' in row) row.tenantId = owner.tenantId ?? schemaCtx.id('V_TENANT', schemaCtx.tenants.assignments[idx % resources]);
      if ('parentId' in row) {
        row.parentId = table === 'StorageDeviceKPI'
          ? owner.id
          : owner.refParentNE ?? owner.parentResId ?? owner.id ?? row.resId;
      }
      if ('projectId' in row) row.projectId = owner.projectId ?? row.projectId;
      if ('deviceName' in row) row.deviceName = owner.name;
      if ('interfaceName' in row) row.interfaceName = owner.name;
      if ('classification' in row) row.classification = owner.classification;
      seriesIdxMap.set(row, stableIdx);
      return row;
    });
    rows.set(table, list);
  }

  const seriesGaps = [];
  if (storageGapHours) {
    rows.get('StorageDeviceKPI').forEach((row, index) => {
      if (index < (tier0Counts.get('HuaweiStorageDevice') ?? resources) && [2, 11].includes(index)) {
        seriesGaps.push({
          table: 'StorageDeviceKPI',
          resId: row.resId,
          endExclusive: iso(anchorMs - storageGapHours * 3600000),
        });
      }
    });
  }
  const gapEnds = new Map(seriesGaps.map(gap => [gap.resId, Date.parse(gap.endExclusive)]));

  // 阶段 6：生成告警（Tier-0 背景告警仅遍历 Tier-0 资产集合 + 统一告警工厂物化 Tier-1/Tier-2）
  const identities = new Map();
  for (const family of deviceFamilies) {
    for (const row of rows.get(family)) identities.set(row.id, row);
  }
  const availabilityIdentity = (row, table, index) => {
    const owner = identities.get(row.resId ?? row.id) ?? row;
    return { id: owner.id ?? row.resId ?? `${table}:${index}`, classification: owner.classification ?? '' };
  };

  let alarmRngState = (seed ^ 0x5f3759df) >>> 0;
  const alarmRandom = () => {
    alarmRngState = (Math.imul(alarmRngState, 1664525) + 1013904223) >>> 0;
    return alarmRngState / 4294967296;
  };

  const ltpRows = rows.get('EnterpriseNetworkLTP');
  const alarmTemplates = rows.get('T_CURRENT_ALARM');
  const alarmAssets = new Map(Object.keys(alarmFamilies).map(family => [
    family,
    rows.get(family).slice(0, tier0Counts.get(family)).map(owner => alarmProfile(family, owner, ltpRows)),
  ]));

  const alarms = [];
  for (let day = Math.floor(startMs / 86400000) * 86400000, dayIndex = 0; day < anchorMs; day += 86400000, dayIndex++) {
    const begin = Math.max(startMs, day);
    const end = Math.min(anchorMs, day + 86400000);
    const weekday = ![0, 6].includes(new Date(day).getUTCDay());
    const volume = resources * alarmsPerResourcePerDay;
    const count = Math.max(6, Math.round(volume * (weekday ? 1.1 : 0.8)
      * (1 + 0.18 * Math.sin(dayIndex * 0.8) + (dayIndex % 13 === 4 ? 0.35 : 0))));
    for (let slot = 0; slot < count; slot++) {
      const row = { ...alarmTemplates[slot % alarmTemplates.length] };
      const index = (Math.floor(slot / 6) + dayIndex * 5) % resources;
      const eventIndex = alarms.length;
      const family = ['EntNetworkElementView', 'PhysicalServerView', 'HuaweiStorageDevice', 'EntPonElement', 'FCSwitchDevice', 'EntCollaborationElement'][slot % 6];
      const owner = rows.get(family)[index];
      const { ports, ...profile } = alarmAssets.get(family)[index];
      Object.assign(row, profile);
      row.STREXT13 = owner.projectId ?? schemaCtx.id('V_SITE', index);
      row.STREXT8 = slot % 2 === 0 ? row.STREXT13 : null;
      row.MENAME = owner.name;
      row.MANUFACTURER = owner.manufacturer ?? '';
      row.PRODUCTNAME = owner.productName ?? owner.productmodel ?? '';
      row.TENANT = rows.get('V_TENANT').find(tenant => tenant.REL_TENANT_ID === owner.tenantId)?.TENANT_NAME ?? '';
      row.CSN = eventIndex + 1;
      const severity = categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'SEVERITY');
      row.SEVERITY = severity < 0.10 ? 1 : severity < 0.28 ? 2 : severity < 0.60 ? 3 : 4;
      const recent = dayIndex >= days - 2;
      row.ACKED = (slot + dayIndex) % 5 === 0 ? 0 : 1;
      row.CLEARED = (slot + dayIndex) % (recent ? 3 : 13) === 0 ? 0 : 1;
      row.LOCATION = owner.projectId ?? owner.name;
      const duration = Math.min(120000, Math.max(0, end - begin - 1));
      const occur = Math.max(startMs, Math.min((gapEnds.get(owner.id) ?? anchorMs) - duration - 1,
        Math.floor(begin + (slot + 0.2 + alarmRandom() * 0.6) / count * Math.max(1, end - begin - duration))));
      const metricTable = {
        PhysicalServerView: 'ServerDeviceKPI',
        HuaweiStorageDevice: 'StorageDeviceKPI',
        FCSwitchDevice: 'StorageDeviceKPI',
        EntPonElement: 'PonDeviceKPI',
      }[family] ?? 'NetworkDeviceKPI';
      const load = waves(metricTable, metricTable === 'StorageDeviceKPI' ? 'cpuusage' : 'cpuUsage', index).at(occur).load;
      Object.assign(row, alarmFields(alarmEvent(
        { ...profile, ports },
        load,
        availability.rate(availabilityIdentity(owner, family, index), occur, 60000) < 100,
        categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'event'),
        categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'event-variant'),
      )));
      const port = ports[Math.floor(categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'port') * ports.length)];
      row.MOI = ['链路质量下降', '端口错误率升高'].includes(row.ALARMNAME) ? `Port ID=${port.portIndex}` : '';
      for (const column of ['OCCURUTC', 'OCCURTIME', 'LATESTOCCURUTC', 'LATESTOCCURTIME']) row[column] = occur;
      row.ARRIVEUTC = occur + Math.min(1000, duration);
      row.ACKUTC = row.ACKED ? occur + Math.floor(duration / 2) : 0;
      row.CLEARUTC = row.CLEARED ? occur + duration : 0;
      row.CLEARTIME = row.CLEARUTC;
      row.ENDUTC = row.CLEARUTC;
      row.COMMENTUTC = row.ACKUTC;
      alarms.push(row);
    }
  }

  // 统一告警工厂物化 Tier-1 / Tier-2 增量告警
  const familyByOwner = new Map();
  for (const family of Object.keys(alarmFamilies)) {
    for (const owner of rows.get(family)) familyByOwner.set(owner, family);
  }
  const tenantNameById = new Map(rows.get('V_TENANT').map(t => [t.REL_TENANT_ID, t.TENANT_NAME]));
  const siteNameById = new Map(rows.get('V_SITE').map(s => [s.SITE_ID, s.NAME]));
  for (const spec of hooks.addedAlarms) {
    const family = familyByOwner.get(spec.ownerHandle);
    if (!family) throw new Error(`[${spec.owner}] Unknown alarm owner handle`);
    const expectedCategory = alarmFamilies[family];
    const template = alarms.find(a => a.MECATEGORY === expectedCategory) ?? alarmTemplates[0];
    const { ports, ...profile } = alarmProfile(family, spec.ownerHandle, ltpRows);
    const occur = anchorMs + spec.occurOffsetMs;
    const clear = spec.cleared ? anchorMs + (spec.clearOffsetMs ?? (spec.occurOffsetMs + 2000)) : 0;
    const acked = spec.acked ?? 1;
    const cleared = spec.cleared ?? 0;
    const row = {
      ...template,
      ...profile,
      CSN: alarms.length + 1,
      ...alarmFields(spec.name),
      SEVERITY: spec.severity ?? 2,
      ACKED: acked,
      CLEARED: cleared,
      STREXT8: null,
      MOI: '',
      OCCURUTC: occur,
      OCCURTIME: occur,
      LATESTOCCURUTC: occur,
      LATESTOCCURTIME: occur,
      ARRIVEUTC: Math.min(anchorMs - 1, occur + 1000),
      ACKUTC: acked ? Math.min(anchorMs - 1, occur + 1000) : 0,
      CLEARUTC: clear,
      CLEARTIME: clear,
      ENDUTC: clear,
      COMMENTUTC: acked ? Math.min(anchorMs - 1, occur + 1000) : 0,
      TENANT: tenantNameById.get(spec.ownerHandle.tenantId) ?? '',
      LOCATION: siteNameById.get(spec.ownerHandle.projectId) ?? spec.ownerHandle.name,
    };
    if (spec.name === 'Route Change') row.PROBABLECAUSE = '路由配置发生变更';
    if (spec.serial) row.MEDN = spec.ownerHandle.sn;
    if (spec.moi && ports.length) row.MOI = spec.moi;
    alarms.push(row);
  }
  rows.set('T_CURRENT_ALARM', alarms);

  // 阶段 7 & 8：建表、键控哈希 RNG 流式 KPI 展开、校验、覆盖检查与原子发布
  const overrideIndex = new Map();
  for (const ov of hooks.metricOverrides) {
    const key = `${ov.table}\0${ov.column}\0${ov.ownerId}`;
    overrideIndex.set(key, ov.fn);
  }
  const applyMetricHooks = (table, column, ownerId, time, baseValue) => {
    let val = baseValue;
    for (const custom of hooks.customMetrics) {
      val = custom.fn(table, column, ownerId, time, val);
    }
    const fn = overrideIndex.get(`${table}\0${column}\0${ownerId}`);
    if (fn) val = fn(ownerId, time, val);
    return val;
  };
  const extraTimesForTable = table => {
    const set = new Set();
    for (const item of hooks.extraTimes) {
      if (item.table === table) {
        for (const t of item.timesFn(anchorMs)) set.add(t);
      }
    }
    return [...set].sort((a, b) => a - b);
  };

  mkdirSync(dirname(output), { recursive: true });
  const staging = mkdtempSync(join(dirname(output), '.icloud-data-'));
  const databasePath = join(staging, 'icloud.sqlite');
  let db;
  try {
    db = new DatabaseSync(databasePath);
    db.exec('PRAGMA journal_mode=DELETE; BEGIN');
    const counts = {};
    const indices = new Set();

    for (const [table, dataset] of tables) {
      const columns = dataset.fields.map(field =>
        `${quote(field.column)} ${field.scalar === 'String' ? 'TEXT' : field.scalar === 'Float' ? 'REAL' : 'INTEGER'}${field.nullable ? '' : ' NOT NULL'}`);
      db.exec(`CREATE TABLE ${quote(table)} (${columns.join(',')}) STRICT`);
      const insert = db.prepare(`INSERT INTO ${quote(table)} VALUES (${columns.map(() => '?').join(',')})`);
      const metric = dataset.fields.some(field => field.column === 'ts');
      counts[table] = 0;
      const sourceFields = catalog.datasets.find(entry => entry.table === table).fields;
      const metricColumns = new Set(sourceFields.filter(field => field.columnType === 'measure').map(field => field.name));
      const seriesIdxMap = kpiSeriesIndex.get(table);

      for (const [index, base] of rows.get(table).entries()) {
        const seriesIdx = seriesIdxMap?.get(base) ?? index;
        const resource = availabilityIdentity(base, table, seriesIdx);
        const online = (time, span) => availability.rate(resource, time, span);
        const optics = table === 'PonDeviceOnuKPI' ? createPonOptics(seed, base.resId, base.parentId) : null;
        const phase = Math.floor(categoryRandom(seed, table, base.resId ?? index, 'sampling-phase') * 101);
        const missing = 2 + Math.floor(categoryRandom(seed, table, base.resId ?? index, 'sampling-missing') * 7);

        for (let sample = 0; sample < (metric ? samples : 1); sample++) {
          if (metric && table === 'StorageDeviceKPI' && startMs + sample * interval >= (gapEnds.get(base.resId) ?? anchorMs)) continue;
          if (metric && intervalMinutes < 360 && sample > 0 && sample < samples - 1 && (sample * 37 + phase) % 101 < missing) continue;
          const row = { ...base };
          if (metric) {
            const jitter = sample === 0 || sample === samples - 1 ? 0
              : Math.floor(((sample * 7919 + phase * 104729) % 1009) / 1009 * Math.min(180000, interval * 0.04));
            row.ts = iso(startMs + sample * interval + jitter);
            const sampleTime = Date.parse(row.ts);
            const opticalValues = optics?.(sampleTime);
            for (const field of dataset.fields) {
              if (!metricColumns.has(field.column)) continue;
              const rng = () => keyedRandom(seed, table, base.resId, sampleTime, field.column);
              let number = opticalValues?.[field.column] ?? metricValue(
                table, field.column, seriesIdx, sample, interval, rng, samples, startMs, waves, online, sampleTime,
              );
              if (options.examProfile) number = applyMetricHooks(table, field.column, row.resId, sampleTime, number);
              if (field.scalar === 'Int') number = Math.round(number);
              if (field.scalar === 'Float') number = Number(number.toFixed(3));
              if (field.scalar === 'Int' || field.scalar === 'Float') row[field.column] = number;
            }
          }
          if (table === 'ServerDeviceKPI') {
            row.peakPower = Math.max(row.peakPower, Number((Math.max(row.averagePower * 1.12, row.systemPower * 1.05)).toFixed(3)));
          }
          insert.run(...dataset.fields.map(field => row[field.column]));
          counts[table]++;
        }
      }

      const identity = grain(dataset);
      if (identity.length) {
        db.exec(`CREATE UNIQUE INDEX ${quote(`grain_${table}`)} ON ${quote(table)} (${identity.map(quote)})`);
        indices.add(`${table}:${identity.join(',')}`);
      }

      if (options.examProfile && metric) {
        const extraTimes = extraTimesForTable(table);
        if (extraTimes.length) {
          const extraInsert = db.prepare(`INSERT OR IGNORE INTO ${quote(table)} VALUES (${columns.map(() => '?').join(',')})`);
          for (const [ownerIndex, base] of rows.get(table).entries()) {
            const seriesIdx = seriesIdxMap?.get(base) ?? ownerIndex;
            const resource = availabilityIdentity(base, table, seriesIdx);
            const online = (time, span) => availability.rate(resource, time, span);
            const optics = table === 'PonDeviceOnuKPI' ? createPonOptics(seed, base.resId, base.parentId) : null;
            for (const time of extraTimes) {
              if (time >= anchorMs) continue;
              const row = { ...base, ts: iso(time) };
              const opticalValues = optics?.(time);
              for (const field of dataset.fields) {
                if (!metricColumns.has(field.column)) continue;
                const rng = () => keyedRandom(seed, table, base.resId, time, field.column);
                let n = opticalValues?.[field.column] ?? metricValue(
                  table, field.column, seriesIdx, Math.floor((time - startMs) / interval), interval, rng, samples, startMs, waves, online, time,
                );
                n = applyMetricHooks(table, field.column, row.resId, time, n);
                if (field.scalar === 'Int') row[field.column] = Math.round(n);
                if (field.scalar === 'Float') row[field.column] = Number(n.toFixed(3));
              }
              if (table === 'ServerDeviceKPI') {
                row.peakPower = Math.max(row.peakPower, Number((Math.max(row.averagePower * 1.12, row.systemPower * 1.05)).toFixed(3)));
              }
              counts[table] += Number(extraInsert.run(...dataset.fields.map(f => row[f.column])).changes);
            }
          }
        }
      }
    }

    function index(table, columns) {
      const key = `${table}:${columns.join(',')}`;
      if (indices.has(key)) return;
      indices.add(key);
      db.exec(`CREATE INDEX ${quote(`join_${indices.size}`)} ON ${quote(table)} (${columns.map(quote)})`);
    }
    for (const relation of model.relations) {
      for (const pair of leaves(relation.key)) {
        index(relation.from_table, [pair.from_column]);
        index(relation.to_table, [pair.to_column]);
      }
    }
    for (const [table, dataset] of tables) {
      if (dataset.fields.some(field => field.column === 'ts')) {
        index(table, ['ts']);
        for (const owner of ['resId', 'parentId']) {
          if (dataset.fields.some(field => field.column === owner)) index(table, [owner, 'ts']);
        }
      }
    }

    db.exec('COMMIT; ANALYZE');

    const checks = validate(db, model, counts, {
      anchor,
      start: iso(startMs),
      examProfile: Boolean(options.examProfile),
      anomalies: ledger?.getAnomalies() ?? [],
    });
    if (hasValidationFailures(checks)) {
      throw new Error(`Validation failed: ${JSON.stringify(checks)}`);
    }

    const examCoverage = options.examProfile
      ? checkExamCoverage(db, options.examQuestions ?? defaultQuestions, { anchor, volumes: options.volumes })
      : null;

    const alarmDays = db.prepare("SELECT date(OCCURUTC / 1000,'unixepoch') day, count(*) alarms, sum(SEVERITY='1') critical, sum(CLEARED=0) uncleared FROM T_CURRENT_ALARM GROUP BY day ORDER BY day").all();
    db.close();
    db = undefined;

    const manifest = {
      format: 'icloud-synthetic-data/v1',
      revision: model.revision,
      options: {
        seed,
        resources,
        tenants: schemaCtx.tenants.count,
        days,
        intervalMinutes,
        anchor: inputAnchor,
        storageGapHours,
        alarmsPerResourcePerDay,
        ...(options.volumes?.length ? { volumes: options.volumes } : {}),
      },
      generation: {
        revision: 17,
        examProfile: options.examProfile ? 'ic-exam/v2' : null,
        examVolumes: options.examProfile ? resolved.volumes.map(v => v.id) : [],
        namedSiteProfile: 'named-business-sites/v1',
        namedSites,
        resourceRoleProfile: 'ap-olt-storage-ownership/v1',
        ponOpticsProfile: 'hierarchical-path-loss/v1',
        alarmProfile: 'asset-derived-conditional-events/v3',
        capacityUtilizationProfile: 'conserved-capacity-mb/v2',
        samplingProfile: 'seeded-missing-jitter/v1',
        topologyProfile: 'multi-port-multi-onu/v1',
        availabilityProfile: 'seeded-device-events/v2',
        devicePresentationProfile: 'canonical-device-class/v1',
        waveformProfile: 'business-envelope-seeded-jitter/v2',
        waveformSha256: hash(readFileSync(new URL('./kpi-waveforms.mjs', import.meta.url))),
        categoryProfile: 'seeded-weighted-categories/v1',
        tenantDistribution: { tenants: schemaCtx.tenants.count, tiers: schemaCtx.tenants.tiers },
        alarmSeverityWeights: { critical: 1, major: 1.8, minor: 3.2, warning: 4 },
        profile: 'daily-business-demo',
        seriesGaps,
        alarmDays,
        metricBusinessUtcOffsetHours: 8,
      },
      window: { start: iso(startMs), endExclusive: anchor, samplesPerSeries: samples },
      catalogSha256: hash(catalogBytes),
      modelSha256: hash(JSON.stringify(model)),
      database: { file: 'icloud.sqlite', sha256: hashFile(databasePath) },
      tables: counts,
      columns: [...tables.values()].reduce((sum, dataset) => sum + dataset.fields.length, 0),
      indices: indices.size,
      checks,
      ...(examCoverage ? { examCoverage } : {}),
      assumptions: [
        'All values are synthetic; generic source fields are deterministic placeholders.',
        'Source-only KPI identity is resId + tenantId (when present) + ts; this is a generation assumption.',
        'Polymorphic references select one resource family per row; unmatched alternative relations are reported.',
        'EpochMillis fields use millisecond values; unresolved source semantics remain subject to model TODOs.',
        'Absent alarm acknowledgement/clear times use zero; Local integer times use the same synthetic clock as UTC.',
        'Relationship cardinality exceptions are reported and are not represented as SQLite foreign keys.',
      ],
    };
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(staging, 'model.json'), `${JSON.stringify(model, null, 2)}\n`);
    renameSync(staging, output);
    return manifest;
  } finally {
    db?.close();
    if (existsSync(staging)) rmSync(staging, { recursive: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      output: { type: 'string', default: 'bin/icloud-data' },
      seed: { type: 'string', default: '20260926' },
      resources: { type: 'string', default: '12' },
      days: { type: 'string', default: '32' },
      tenants: { type: 'string' },
      'interval-minutes': { type: 'string', default: '60' },
      'storage-gap-hours': { type: 'string', default: '0' },
      'alarms-per-resource-per-day': { type: 'string', default: '2' },
      contract: { type: 'string' },
      catalog: { type: 'string' },
      'exam-profile': { type: 'boolean', default: false },
      'exam-questions': { type: 'string' },
      volumes: { type: 'string' },
      'anchor-utc': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('Usage: node data/ic/generate.mjs --contract FILE --catalog FILE [--output DIR] [--seed N] [--resources N>=6]\n  [--tenants N] [--days N] [--interval-minutes N] [--storage-gap-hours N] [--alarms-per-resource-per-day N]\n  [--anchor-utc YYYY-MM-DDTHH:MM:SSZ]\n  [--exam-profile --exam-questions DIR --volumes C6,C7] (>=120 resources, >=93 days)\nRequires Node.js 22.13+; reads the static JSON generation contract. Creates icloud.sqlite, manifest.json and model.json.\nExisting output directories are preserved. Default: 12 resources/table, 32 days, hourly samples, alarms every day.');
  } else {
    const volumesList = values.volumes
      ? values.volumes.split(',').map(s => s.trim()).filter(Boolean)
      : undefined;
    const manifest = generate({
      output: resolve(values.output),
      seed: Number(values.seed),
      resources: Number(values.resources),
      ...(values.tenants === undefined ? {} : { tenants: Number(values.tenants) }),
      days: Number(values.days),
      intervalMinutes: Number(values['interval-minutes']),
      storageGapHours: Number(values['storage-gap-hours']),
      alarmsPerResourcePerDay: Number(values['alarms-per-resource-per-day']),
      contract: values.contract,
      catalog: values.catalog,
      examProfile: values['exam-profile'],
      examQuestions: values['exam-questions'],
      volumes: volumesList,
      anchor: values['anchor-utc'] ?? iso(Math.floor(Date.now() / 60000) * 60000),
    });
    console.log(JSON.stringify({
      output: resolve(values.output),
      tables: Object.keys(manifest.tables).length,
      rows: Object.values(manifest.tables).reduce((sum, count) => sum + count, 0),
      relationsCovered: manifest.checks.relations.filter(relation => relation.pairs > 0).length,
      cardinalityExceptions: manifest.checks.relations.filter(relation => relation.upperBoundExceeded).length,
    }));
  }
}
