import {prepareExamAssets,finishExamAssets,appendExamAlarms,examMetric,examExtraTimes} from './icloud-exam-profile.mjs';
import * as examC6 from './exam-c6.mjs';
import * as examC7 from './exam-c7.mjs';
import * as examC8 from './exam-c8.mjs';
import {checkExamCoverage} from './coverage.mjs';
import { createAvailability } from './icloud-availability.mjs';
import { createKpiWaves } from './kpi-waveforms.mjs';
import { createPonOptics } from './pon-optics.mjs';
import { alarmFamilies, alarmProfile, alarmEvent, alarmFields } from './icloud-alarm-profiles.mjs';
import { categoryRandom, categoryValue, enumCategoryValue, tenantLayout, networkDevicePresentation, networkDeviceClass } from './icloud-category-profiles.mjs';
import { normalizeUtcMillis } from './utc-milliseconds.mjs';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const defaultQuestions = fileURLToPath(new URL('../../questions/', import.meta.url));
const ipv4Fields = new Set(['ip', 'IP', 'ipAddress', 'IP_ADDRESS', 'mgmtIp', 'ipv4Gateway', 'aNeIp', 'zNeIp', 'aPortIp', 'zPortIp']);
const ipv6Fields = new Set(['ipv6', 'mgmtIpv6', 'ipv6Gateway']);

const quote = name => `"${name.replaceAll('"', '""')}"`;
const iso = ms => new Date(ms).toISOString();
const hash = data => createHash('sha256').update(data).digest('hex');
function hashFile(path) {
  const digest = createHash('sha256');
  const fd = openSync(path, 'r'), chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (let size; (size = readSync(fd, chunk, 0, chunk.length, null)) > 0;) digest.update(chunk.subarray(0, size));
    return digest.digest('hex');
  } finally { closeSync(fd); }
}
// Compress exceptional peaks smoothly instead of clipping many samples to 100.
const utilization = value => value <= 92 ? Math.max(0, value) : 92 + 8 * (1 - Math.exp(-(value - 92) / 8));
const wire = value => Object.values(value)[0];
const leaves = key => key.Eq ? [key.Eq] : Object.values(key).flatMap(parts => parts.flatMap(leaves));

// Synthetic profiles adapted from icloud-corpus/pack/tables.py. These are
// generation scenarios, not additional model capabilities or source facts.
const profiles = {
  ServerDeviceKPI: {
    cpuUsage: [[78, 16], [45, 10], [12, 7]], memUsage: [[66, 15], [48, 9], [22, 8]],
    systemPower: [[860, 160], [540, 80], [300, 40]],
    averagePower: [[820, 140], [510, 70], [280, 35]],
    peakPower: [[1180, 190], [760, 95], [420, 50]],
  },
  StorageDeviceKPI: {
    cpuusage: [[86, 10], [40, 10], [10, 6]], memoryusage: [[78, 10], [45, 8], [20, 8]],
  },
  StorageHardDriveKPI: {
    utility: [[85, 8], [45, 12], [12, 8]],
    avgreadiosize: [[512, 96], [256, 64], [64, 32]],
    avgwriteiosize: [[410, 80], [200, 48], [48, 24]],
  },
};
const resourceNames = {
  V_TENANT: '企业租户', V_SITE: '园区站点', EntNetworkElementView: '园区交换机',
  PhysicalServerView: '业务服务器', HuaweiStorageDevice: '存储阵列', FCSwitchDevice: '存储交换机',
  EntPonElement: '光接入设备', EntCollaborationElement: '会议终端',
  EnterpriseNetworkLTP: '网络接口', EnterpriseSlot: '设备板卡', SYS_StorageDisk: '存储磁盘',
};

const defaultWaves = createKpiWaves(20261031);
const defaultAvailability = createAvailability(20261031);
export function metricValue(table, column, index, sample, interval, random, samples = 1, startMs = 0, waves = defaultWaves, online = null, sampleTime = startMs + sample * interval) {
  const elapsed = sample * interval;
  // A synthetic UTC+08 business clock: peaks around afternoon, quiet nights,
  // lower weekends and occasional resource-specific incidents.
  const clock = new Date(startMs + elapsed + 8 * 3600000);
  const hour = clock.getUTCHours() + clock.getUTCMinutes() / 60;
  const shape = waves(table,column,index);
  const {daily,load:dayLoad,jitter} = shape.at(startMs+elapsed);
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
    // A rate is the online fraction of this interval, not a missing sample.
    return (online ?? ((time, span) => defaultAvailability.rate({id: `${table}:${index}`}, time, span)))(sampleTime, interval);
  }
  if (/optics.*power/i.test(column)) return (/tx/i.test(column) ? -4 : -20) + daily * 1.5 - incident * 3;
  if (/rssi/i.test(column)) return -65 + daily * 7 - incident * 8;
  if (/noise/i.test(column)) return -96 + daily * 3 + incident * 7;
  if (/temperature/i.test(column)) return 33 + load * 25 + index % 5 + incident * 20 + noise;
  if (/loss|retry.*rate|PortPER/i.test(column)) return Math.max(0, 0.08 + load * 0.15 + incident * 3 + noise * 0.03);
  if (/errors?|BipError/i.test(column)) return Math.round(load * 2 + incident * (20 + index % 5));
  if (/jitter/i.test(column)) return 0.3 + load * 2 + incident * 12;
  if (/PingRespTime/i.test(column)) return Math.max(1, [24,55,82][index % 3] * shape.baseline + daily * 8 + variation + incident * 45 + noise);
  if (/delay/i.test(column)) return 2 + load * 12 + incident * 80;
  if (/^(portCount|adminStatusCount)$/i.test(column)) return table === 'NetworkDeviceKPI' ? 4 : 48;
  if (/^(portUsedCount|operStatusCount)$/i.test(column)) return Math.round((table === 'NetworkDeviceKPI' ? 4 : 48) * load);
  if (/count|Terminals/i.test(column)) return Math.round(8 + (20 + index % 8 * 8) * load + incident * 10);
  if (/speed|traffic|octets|bytes|Ethport.*Rate/i.test(column)) {
    const scale = /bytes|octets(?!speed)/i.test(column) ? 100000000 : 100000;
    return Math.max(0, scale * (1 + index % 6 * 0.35) * (load + incident * 0.25 + noise * 0.005));
  }
  if (/power/i.test(column)) return 150 + index * 10 + daily * 20;
  // High/mid/low populations make both sides of CPU/utilization thresholds reachable.
  return utilization([68, 45, 18][index % 3] * shape.baseline + daily * 9 + trend
    + (index % 7 - 3) * 0.8 + variation + noise + incident * 18);
}

export function loadModel(contractPath = process.env.IC_GENERATION_CONTRACT, catalogPath = process.env.IC_SOURCE_CATALOG) {
  if (!contractPath || !catalogPath) throw Error('Provide --contract and --catalog (API: contract/catalog or IC_GENERATION_CONTRACT/IC_SOURCE_CATALOG)');
  const contract = JSON.parse(readFileSync(contractPath));
  if (contract.format !== 'icloud-generation-contract/v1') throw new Error('Unsupported IC generation contract');
  if (contract.catalogSha256 !== hash(readFileSync(catalogPath))) {
    throw new Error('Stale IC generation contract: update generation-contract.json with source_catalog.json');
  }
  return contract.model;
}

function grain(dataset) {
  if (dataset.dataset?.grain.length) return dataset.dataset.grain.map(name => {
    const field = dataset.fields.find(field => field.name === name);
    if (!field) throw new Error(`Unknown grain field ${dataset.id}.${name}`);
    return field.column;
  });
  // Source-only KPI carriers do not declare a DatasetSpec. This is a synthetic sample identity.
  if (dataset.fields.some(field => field.column === 'ts')) {
    return ['resId', 'tenantId', 'ts'].filter(column => dataset.fields.some(field => field.column === column));
  }
  return dataset.fields.filter(field => field.is_key).map(field => field.column);
}

export function generate(options, model = loadModel(options.contract, options.catalog)) {
  const { output, seed, resources, days, intervalMinutes, anchor: inputAnchor, storageGapHours = 0, alarmsPerResourcePerDay = 2 } = options;
  const anchor = normalizeUtcMillis(inputAnchor);
  const anchorMs = Date.parse(anchor);
  for (const [name, value] of Object.entries({ seed, resources, days, intervalMinutes, alarmsPerResourcePerDay })) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive safe integer`);
  }
  if (seed > 0xffffffff) throw new Error('seed must fit an unsigned 32-bit integer');
  if (!Number.isSafeInteger(storageGapHours) || storageGapHours < 0 || storageGapHours >= days * 24) {
    throw new Error('storageGapHours must be a nonnegative safe integer smaller than the KPI window in hours');
  }
  if(options.examProfile && days<93)throw Error('Exam profile requires --days >= 93');
  const interval = intervalMinutes * 60000;
  const samples = Math.ceil(days * 86400000 / interval);
  if (resources < 6) throw new Error('resources must be at least 6 to cover PON and polymorphic scenarios');
  if (samples * resources * 18 > 10000000) throw new Error('Requested data exceeds 10 million KPI rows');
  if ((days + 1) * resources * alarmsPerResourcePerDay * 1.6 > 1000000) throw new Error('Requested data exceeds 1 million alarm rows');
  if (existsSync(output)) throw new Error(`Output already exists: ${output}`);
  const catalogPath = options.catalog ?? process.env.IC_SOURCE_CATALOG;
  if (!catalogPath) throw Error('Provide a catalog input');
  const catalogBytes = readFileSync(catalogPath);
  const catalog = JSON.parse(catalogBytes);
  const tables = new Map();
  for (const dataset of model.datasets) if (!tables.has(dataset.table)) tables.set(dataset.table, dataset);

  const byId = new Map(model.datasets.map(dataset => [dataset.id, dataset]));
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const waves = createKpiWaves(seed);
  const availability = createAvailability(seed);
  const rows = new Map();
  const enums = new Map();
  const enumDefinitions = new Map();
  for (const dimension of model.dimensions) {
    const dataset = byId.get(dimension.dataset);
    const key = `${dataset.table}.${dimension.column}`;
    if (dimension.values.length && !dataset.scope.length && !enums.has(key)) {
      enums.set(key, dimension.values.map(value => wire(value.wires[0])));
      enumDefinitions.set(key, dimension.values);
    }
  }
  const tenants = tenantLayout(resources, seed, options.tenants);
  const id = (table, index) => `${table}-${String(index + 1).padStart(4, '0')}`;
  let nextIpv4 = 0;
  let nextIpv6 = 2;
  let nextMac = 0;
  function value(dataset, field, index) {
    const column = field.column;
    if (dataset.table === 'EntNetworkElementView' && column === 'refParentNE') return null;
    if (field.time) {
      const ms = anchorMs - (45 + index) * 86400000;
      if (field.time.encoding === 'EpochMillis') return ms;
      if (field.time.encoding === 'DateText') return iso(ms).slice(0, 10);
      if (field.time.encoding === 'Rfc3339Text') return iso(ms);
      throw new Error(`Unsupported time encoding ${dataset.table}.${column}`);
    }
    const values = enums.get(`${dataset.table}.${column}`);
    if (dataset.table === 'EntNetworkElementView' && column === 'classification') return networkDeviceClass(index,seed,dataset.table,enumDefinitions.get(`${dataset.table}.${column}`));
    if (values) return enumCategoryValue(dataset.table, column, index, seed, enumDefinitions.get(`${dataset.table}.${column}`)) ?? values[index % values.length];
    const category = categoryValue(dataset.table, column, index, seed);
    if (category !== undefined) return field.scalar === 'String' ? String(category) : category;
    if (dataset.table === 'PhysicalServerProcessor' && column === 'frequency') {
      return [2400,2800,3200,-1,null][index % 5];
    }
    if (field.scalar === 'Int') return index + 1;
    if (field.scalar === 'Float') {
      const number = 10 + random() * 80;
      // Both source catalogs declare capacity utilization as a 0..1 ratio.
      if (column === 'usedCapacityRate' && ['HuaweiStorageDevice', 'FCSwitchDevice'].includes(dataset.table)) {
        return Number((number / 100).toFixed(5));
      }
      return Number(number.toFixed(3));
    }
    if (field.scalar === 'Bool') return index % 2;
    if (field.scalar !== 'String') throw new Error(`Unsupported scalar ${field.scalar}`);
    if (/tenant_?id/i.test(column)) return id('V_TENANT', dataset.table === 'V_TENANT' ? index : tenants.assignments[index % resources]);
    if (/^(projectId|refParentSubnet|siteId|SITE_ID|STREXT13|srcSiteId|destSiteId)$/.test(column)) return id('V_SITE', index % resources);
    if (/^(id|resId|CSN|TENANT_ID|oriResId|frameDn)$/i.test(column)) return id(dataset.table, index);
    if (column === 'sn' && Object.hasOwn(alarmFamilies, dataset.table)) return id(dataset.table + '-SN', index);
    if (column === 'ipv4Mask') return '255.255.255.0';
    if (column === 'ipv6Mask') return field.nullable ? null : '64';
    if (ipv6Fields.has(column)) {
      if (column === 'ipv6Gateway') return '2001:db8::1';
      return `2001:db8::${(nextIpv6++).toString(16)}`;
    }
    if (ipv4Fields.has(column)) {
      if (column === 'ipv4Gateway') return '192.0.2.254';
      if (dataset.table === 'EnterpriseNetworkLTP') {
        return `10.${200 + (Math.floor(index / (254 * 256)) % 16)}.${Math.floor(index / 254) % 256}.${index % 254 + 1}`;
      }
      if (dataset.table === 'EntNetworkElementView' && column === 'ipAddress' && index < 252) {
        return `192.0.2.${index + 2}`;
      }
      if (nextIpv4 >= 2 * 256 * 254) throw Error('Synthetic IPv4 pool exhausted');
      const address = nextIpv4++;
      return `198.${18 + Math.floor(address / (256 * 254))}.${Math.floor(address / 254) % 256}.${address % 254 + 1}`;
    }
    if (/mac/i.test(column)) {
      const suffix = (nextMac++).toString(16).padStart(10, '0');
      return '02:' + suffix.match(/../g).join(':');
    }
    if (/name/i.test(column)) return `${resourceNames[dataset.table] ?? dataset.table}-${String(index + 1).padStart(2, '0')}`;
    return `${column}-${index + 1}`;
  }
  for (const [table, dataset] of tables) {
    const source = catalog.datasets.find(entry => entry.table === table);
    if (!source || dataset.fields.some(field => !source.fields.some(entry => entry.name === field.column))) {
      throw new Error(`Catalog/model columns differ: ${table}`);
    }
    const rowsPerDevice = {EnterpriseNetworkLTP: 4, PhysicalServerDisk: 4, PhysicalServerMemory: 4, PhysicalServerPSU: 2};
    const count = table === 'V_TENANT' ? tenants.count : resources * (rowsPerDevice[table] ?? 1);
    rows.set(table, Array.from({ length: count }, (_, index) => Object.fromEntries(dataset.fields.map(field => [field.column, value(dataset, field, index)]))));
  }
  const identities = new Map();
  for (const entries of rows.values()) for (const row of entries) if (row.id) {
    identities.set(row.id, row);
  }
  const availabilityIdentity = (row, table, index) => {
    const owner = identities.get(row.resId ?? row.id) ?? row;
    return {id: owner.id ?? row.resId ?? `${table}:${index}`, classification: owner.classification ?? ''};
  };
  const networkClasses = enumDefinitions.get('EntNetworkElementView.classification');
  // Stable business locations are shared across inventories and their observations.
  // Reassign network witnesses by swapping tenant ownership, preserving tier totals.
  const sites = rows.get('V_SITE');
  const company = rows.get('V_TENANT')[0];
  const companySites = sites.filter(site => site.TENANT_ID === company.REL_TENANT_ID);
  const selectedSites = [];
  function location(name, preferred) {
    const site = preferred?.find(site => !selectedSites.includes(site))
      ?? sites.find(site => !selectedSites.includes(site));
    site.NAME = name;
    site.ALIAS = name;
    selectedSites.push(site);
    return site;
  }
  const headquarters = location('江州总部', companySites);
  const manufacturing = location('江州智造园区', companySites);
  const manufacturingEast = location('江州智造园区东区', companySites);
  const network = rows.get('EntNetworkElementView');
  const routerCodes = networkClasses.find(member => member.id === 'Router').wires.map(wire);
  if (network.filter(row => routerCodes.includes(row.classification)).length < 2 && resources > networkClasses.length) {
    network[networkClasses.length].classification = routerCodes[0];
  }
  const switches = network.filter(row => ['ne.category.switch','LSW'].includes(row.classification));
  const routers = network.filter(row => routerCodes.includes(row.classification));
  const placements = [[switches[0],manufacturing],[routers[0],manufacturing],[routers[1],manufacturingEast]]
    .filter(([row]) => row);
  const reserved = new Set(placements.map(([row]) => row));
  for (const [row,site] of placements) {
    if (row.tenantId !== site.TENANT_ID) {
      const donor = network.find(other => !reserved.has(other) && other.tenantId === site.TENANT_ID);
      if (!donor) continue; // Small custom populations may not support every combination.
      [row.tenantId,donor.tenantId] = [donor.tenantId,row.tenantId];
    }
    row.projectId = site.SITE_ID;
    row.refParentSubnet = site.SITE_ID;
  }
  // Repair the swapped donor's location within its unchanged tenant population.
  for (const row of network) {
    const current = sites.find(site => site.SITE_ID === row.projectId);
    if (current?.TENANT_ID !== row.tenantId) {
      const ownSite = sites.find(site => site.TENANT_ID === row.tenantId);
      row.projectId = ownSite.SITE_ID;
      row.refParentSubnet = ownSite.SITE_ID;
    }
  }
  const headquartersDevice = network.find(row => !reserved.has(row) && row.tenantId === headquarters.TENANT_ID);
  if (headquartersDevice) {
    reserved.add(headquartersDevice);
    headquartersDevice.projectId = headquarters.SITE_ID;
    headquartersDevice.refParentSubnet = headquarters.SITE_ID;
    headquartersDevice.ipAddress = `10.136.${Math.floor(network.indexOf(headquartersDevice)/254)%256}.${network.indexOf(headquartersDevice)%254+1}`;
  }
  const remainingByTenant = new Map();
  for (const row of network) if (!reserved.has(row)) {
    remainingByTenant.set(row.tenantId,(remainingByTenant.get(row.tenantId) ?? 0)+1);
  }
  const hightechCandidates = sites.filter(site => !selectedSites.includes(site))
    .sort((a,b) => (remainingByTenant.get(b.TENANT_ID) ?? 0)-(remainingByTenant.get(a.TENANT_ID) ?? 0));
  const hightech = location('江州高新园区', hightechCandidates);
  const hightechDevices = network.filter(row => !reserved.has(row) && row.tenantId === hightech.TENANT_ID).slice(0,4);
  hightechDevices.forEach((row,index) => {
    row.projectId = hightech.SITE_ID;
    row.refParentSubnet = hightech.SITE_ID;
    if (index % 2 === 0) row.ipAddress = `10.136.${Math.floor(network.indexOf(row)/254)%256}.${network.indexOf(row)%254+1}`;
  });
  const namedSites = {tenant:{id:company.REL_TENANT_ID,name:company.TENANT_NAME},
    sites:[headquarters,manufacturing,manufacturingEast,hightech].map(site => ({id:site.SITE_ID,name:site.NAME,tenantId:site.TENANT_ID}))};
  rows.get('EntNetworkElementView').forEach((row,index) => Object.assign(row,
    networkDevicePresentation(row.classification,networkClasses,row.manufacturer,index,row.productName),
    {unifiedStatus: availability.rate(availabilityIdentity(row, 'EntNetworkElementView', index), anchorMs - 1, 1) === 0 ? '1' : '0'}));
  const pon = rows.get('EntPonElement');
  const oltCount = Math.max(1, Math.floor(resources / 8));
  const splitterCount = Math.max(1, Math.floor(resources / 4));
  for (let i = 0; i < pon.length; i++) {
    const parent = i < oltCount ? i : (i - oltCount) % oltCount;
    pon[i].classification = i < oltCount ? 'ne.category.olt'
      : i < oltCount + splitterCount ? 'ne.category.pon.spl' : 'ne.category.pon.onu';
    pon[i].parentOltResId = i < oltCount ? '' : pon[parent].id;
    // OLT and its ONUs share a tenant and site in the synthetic hierarchy.
    for (const column of ['tenantId', 'projectId', 'refParentSubnet']) pon[i][column] = pon[parent][column];
  }
  for (const table of ['HuaweiStorageDevice', 'FCSwitchDevice']) rows.get(table).forEach((row, index) => {
    // One resource profile determines its parallel source categories.
    // HuaweiStorageDevice can carry FC switches; preserve that source space.
    const draw = categoryRandom(seed, table, index, 'storage-family');
    const classification = table === 'FCSwitchDevice' ? 'FcSwitch'
      : ['HuaweiStorage', 'ThirdPartyStorage', 'FcSwitch'][index]
        ?? (draw < 0.7 ? 'HuaweiStorage' : draw < 0.95 ? 'ThirdPartyStorage' : 'FcSwitch');
    const fc = classification === 'FcSwitch';
    row.unifiedStatus = index % 9 === 0 ? '1' : '0';
    row.deviceType = fc ? 'fcswitch' : 'storage';
    row.subClassName = fc ? 'FCSwitchDevice' : classification === 'HuaweiStorage'
      ? ['EnterpriseStorage', 'FusionStorageDevice', 'HuaweiSmisStorageDevice'][index % 3]
      : ['SmisStorageDevice', 'HPEStorageDevice', 'VSPStorageDevice'][index % 3];
    row.manufacturer = fc ? (index % 3 ? '博科' : '思科') : classification === 'HuaweiStorage'
      ? '华为' : {SmisStorageDevice: '联想', HPEStorageDevice: 'HPE', VSPStorageDevice: '日立'}[row.subClassName];
    row.name = `${fc ? '存储交换机' : '存储阵列'}-${String(index + 1).padStart(2, '0')}`;
    row.productmodel = `${row.manufacturer}-${fc ? 'FC' : '存储'}-系列${['A', 'B', 'C'][index % 3]}`;
    // Source catalog: all three capacities are MB, usedCapacityRate is 0..1.
    const total = Math.round((2 + categoryRandom(seed, table, index, 'capacity-total') * 62) * 1000000);
    const ratio = 0.1 + categoryRandom(seed, table, index, 'capacity-used') * 0.8;
    row.totalCapacity = total;
    row.totalStoragePoolCapacity = total;
    row.usedCapacity = Math.round(total * ratio);
    row.unUsedCapacity = total - row.usedCapacity;
    row.usedCapacityRate = row.usedCapacity / total;
  });
  // Share background sites within each tenant while preserving named scenarios.
  const namedSiteIds = new Set(selectedSites.map(site => site.SITE_ID));
  const backgroundByTenant = Map.groupBy(network.filter(row => !namedSiteIds.has(row.projectId)), row => row.tenantId);
  for (const [tenant, devices] of backgroundByTenant) {
    const locations = sites.filter(site => site.TENANT_ID === tenant && !namedSiteIds.has(site.SITE_ID));
    if (!locations.length) continue;
    for (const [index, device] of devices.entries()) {
      const site = locations[Math.floor(index / 6) % locations.length];
      device.projectId = site.SITE_ID;
      device.refParentSubnet = site.SITE_ID;
    }
  }
  const exam = options.examProfile ? prepareExamAssets(rows,{anchorMs,availability}) : null;
  if(exam)exam.startMs=anchorMs-days*86400000;
  // Group alternative owners by source column. Separate physical families keep distinct IDs.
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
      if (!targets.some(target => target.table === toTable && target.column === toColumn)) targets.push({ table: toTable, column: toColumn });
    }
  }
  // Multiple passes resolve component references whose target column is itself a reference.
  for (let pass = 0; pass < 3; pass++) for (const group of groups.values()) {
    rows.get(group.table).forEach((row, index) => {
      const target = group.targets[index % group.targets.length];
      const candidates = rows.get(target.table);
      const parentIndex = group.table === 'EnterpriseNetworkLTP' && group.column === 'refParentNE' ? Math.floor(index / 4) : index;
      row[group.column] = candidates[parentIndex % candidates.length][target.column];
    });
  }
  // Components inherit ownership through their actual parent, including PON
  // parents whose site/tenant was normalized to the OLT above.
  const parentColumns = new Set(['parentResId', 'refParentNE', 'neResId', 'cardResId', 'portResId', 'accessDeviceId']);
  for (let pass = 0; pass < 3; pass++) for (const group of groups.values()) {
    if (!parentColumns.has(group.column)) continue;
    rows.get(group.table).forEach((row,index) => {
      const target = group.targets[index % group.targets.length];
      const candidates = rows.get(target.table);
      const parentIndex = group.table === 'EnterpriseNetworkLTP' && group.column === 'refParentNE' ? Math.floor(index / 4) : index;
      const parent = candidates[parentIndex % candidates.length];
      const tenant = parent.tenantId ?? parent.TENANT_ID;
      if (tenant !== undefined && 'tenantId' in row) row.tenantId = tenant;
      if (parent.projectId !== undefined) for (const column of ['projectId','refParentSubnet','siteId']) {
        if (column in row) row[column] = parent.projectId;
      }
    });
  }
  rows.get('EnterpriseNetworkLTP').forEach((row, index) => {
    const device = rows.get('EntNetworkElementView')[Math.floor(index / 4)];
    row.refParentNE = device.id;
    row.tenantId = device.tenantId;
    row.name = `GigabitEthernet0/0/${index % 4 + 1}`;
    row.alias = row.name;
    row.portIndex = String(index % 4 + 1);
    row.nativeId = row.name;
    row.bandwidth = index % 4 === 3 ? 10000000000 : 1000000000;
    if (Object.hasOwn(row, 'interfaceType')) row.interfaceType = '2';
    row.ifType = 2;
    if (Object.hasOwn(row, 'isPort')) row.isPort = 1;
    const active = metricValue('NetworkDeviceKPI', 'operStatusCount', Math.floor(index / 4),
      samples - 1, interval, () => 0.5, samples, anchorMs - days * 86400000, waves);
    row.operState = index % 4 < active ? 'active' : 'inactive';
    if ('derivedOccupied' in row) row.derivedOccupied = row.operState === 'active' ? 0 : [0, 1, null][index % 3];
  });
  rows.get('EnterpriseOpticalModule').forEach((row, index) => {
    const port = rows.get('EnterpriseNetworkLTP')[index * 4];
    row.neResId = port.refParentNE;
    row.ifName = port.name;
    row.tenantId = port.tenantId;
  });
  if(exam)finishExamAssets(rows,exam);
  for (const storage of rows.get("HuaweiStorageDevice")) storage.parentResId = storage.projectId;
  if(exam){const assetCtx={anchorMs,anchor,exam,availability,rows};for(const m of [examC6,examC7,examC8])m.applyAssets?.(rows,assetCtx);}
  const ownerTables = {
    NetworkDeviceInterfaceKPI: 'EnterpriseNetworkLTP', NetworkDeviceBoardKPI: 'EnterpriseSlot',
    LinkOnlineKPI: 'EntPonElement', ServerDeviceKPI: 'PhysicalServerView', StorageDeviceKPI: 'HuaweiStorageDevice',
    StorageHardDriveKPI: 'SYS_StorageDisk',
  };
  for (const [table, dataset] of tables) if (dataset.fields.some(field => field.column === 'ts')) {
    const ownerTable = ownerTables[table] ?? (table.startsWith('Pon') ? 'EntPonElement' : 'EntNetworkElementView');
    const apSeries = {NetworkAPKPI: 1, NetworkApRadioKPI: 2, NetworkApRadioSsidKPI: 3}[table];
    const ponPorts = table === 'PonDevicePonPortKPI';
    const owners = apSeries ? rows.get('EntNetworkElementView').filter(row => ['ne.category.fatap', 'AP'].includes(row.classification))
      : ponPorts ? pon.filter(row => row.classification === 'ne.category.olt') : rows.get(ownerTable);
    if (!owners.length) throw new Error(`No eligible resource owners for ${table}`);
    if (apSeries || ponPorts) {
      const base = rows.get(table);
      const perOwner = apSeries || 4;
      rows.set(table, owners.flatMap((owner, ownerIndex) => Array.from({length: perOwner}, (_, part) => {
        const index = ownerIndex * perOwner + part;
        return {...base[index % base.length], resId: table === 'NetworkAPKPI' ? owner.id : id(table, index),
          parentId: owner.id, tenantId: owner.tenantId, projectId: owner.projectId,
          ...(table === 'NetworkApRadioKPI' ? {radioName: `Radio${part + 1}`} : {}),
          ...(table === 'NetworkApRadioSsidKPI' ? {ssidName: ['Campus-Office', 'Campus-Guest', 'Campus-IoT'][part]} : {}),
          ...(ponPorts ? {portName: `GPON0/0/${part + 1}`} : {})};
      })));
    }
    if (table === 'NetworkDeviceInterfaceKPI') {
      const base = rows.get(table);
      rows.set(table, owners.map((_, index) => ({...base[index % base.length]})));
    }
    if (table === 'StorageDeviceKPI') {
      const base = rows.get(table);
      rows.set(table, [...owners, ...rows.get('FCSwitchDevice')].map((owner, index) => ({ ...base[index % base.length], resId: owner.id })));
    }
    rows.get(table).forEach((row, index) => {
      if (apSeries || ponPorts) return; // Already assigned from an eligible owner role.
      const owner = table === 'StorageDeviceKPI'
        ? (index < owners.length ? owners[index] : rows.get('FCSwitchDevice')[index - owners.length]) : owners[index];
      if (table === 'PonDeviceOnuKPI') {
        const onus = pon.filter(entry => entry.classification === 'ne.category.pon.onu');
        const onu = onus[index % onus.length];
        // One series per declared ONU identity, rather than duplicate owner/time samples.
        row.resId = onu.id;
        row.tenantId = onu.tenantId;
        row.parentId = onu.parentOltResId;
        if ('projectId' in row) row.projectId = onu.projectId;
      } else {
        row.resId = (table === 'NetworkDeviceBoardKPI' ? owner.slotNativeId : owner.id) ?? owner.resId ?? owner.diskId ?? id(ownerTable, index);
        if ('tenantId' in row) row.tenantId = owner.tenantId ?? id('V_TENANT', tenants.assignments[index % resources]);
        if ('parentId' in row) row.parentId = table === 'StorageDeviceKPI' ? owner.id : ['NetworkApRadioKPI', 'NetworkApRadioSsidKPI'].includes(table)
          ? rows.get('EntNetworkElementView')[index].id
          : owner.refParentNE ?? owner.parentResId ?? owner.id ?? row.resId;
      }
      if ('projectId' in row && table !== 'PonDeviceOnuKPI') row.projectId = owner.projectId ?? row.projectId;
      if ('deviceName' in row) row.deviceName = owner.name;
      if ('interfaceName' in row) row.interfaceName = owner.name;
      if ('classification' in row) row.classification = owner.classification;
    });
    if (table === 'PonDeviceOnuKPI') rows.set(table, rows.get(table).filter((row, index, all) => all.findIndex(other => other.resId === row.resId) === index));
  }
  const seriesGaps = [];
  if (storageGapHours) rows.get('StorageDeviceKPI').forEach((row, index) => {
    if (index < resources && [2, 11].includes(index)) seriesGaps.push({
      table: 'StorageDeviceKPI', resId: row.resId,
      endExclusive: iso(anchorMs - storageGapHours * 3600000),
    });
  });
  const gapEnds = new Map(seriesGaps.map(gap => [gap.resId, Date.parse(gap.endExclusive)]));
  const alarmTemplates = rows.get('T_CURRENT_ALARM');
  const alarmAssets = new Map(Object.keys(alarmFamilies).map(family => [family,
    rows.get(family).map(owner => alarmProfile(family, owner, rows.get('EnterpriseNetworkLTP')))]));
  const alarms = [];
  const startMs = anchorMs - days * 86400000;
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
      const {ports, ...profile} = alarmAssets.get(family)[index];
      Object.assign(row, profile);
      row.STREXT13 = owner.projectId ?? id('V_SITE', index);
      row.STREXT8 = slot % 2 === 0 ? row.STREXT13 : null;
      row.MENAME = owner.name;
      row.MANUFACTURER = owner.manufacturer ?? '';
      row.PRODUCTNAME = owner.productName ?? owner.productmodel ?? '';
      row.TENANT = rows.get('V_TENANT').find(tenant => tenant.REL_TENANT_ID === owner.tenantId)?.TENANT_NAME ?? '';
      row.CSN = eventIndex + 1;
      // critical / major / minor / warning: 1 / 1.8 / 3.2 / 4.
      const severity = categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'SEVERITY');
      row.SEVERITY = severity < 0.10 ? 1 : severity < 0.28 ? 2 : severity < 0.60 ? 3 : 4;
      const recent = dayIndex >= days - 2;
      row.ACKED = (slot + dayIndex) % 5 === 0 ? 0 : 1;
      row.CLEARED = (slot + dayIndex) % (recent ? 3 : 13) === 0 ? 0 : 1;
      row.LOCATION = owner.projectId ?? owner.name;
      const duration = Math.min(120000, Math.max(0, end - begin - 1));
      const occur = Math.max(startMs, Math.min((gapEnds.get(owner.id) ?? anchorMs) - duration - 1,
        Math.floor(begin + (slot + 0.2 + random() * 0.6) / count * Math.max(1, end - begin - duration))));
      const metricTable = {PhysicalServerView:'ServerDeviceKPI', HuaweiStorageDevice:'StorageDeviceKPI',
        FCSwitchDevice:'StorageDeviceKPI', EntPonElement:'PonDeviceKPI'}[family] ?? 'NetworkDeviceKPI';
      const load = waves(metricTable, metricTable === 'StorageDeviceKPI' ? 'cpuusage' : 'cpuUsage', index).at(occur).load;
      Object.assign(row, alarmFields(alarmEvent({...profile, ports}, load, availability.rate(availabilityIdentity(owner, family, index), occur, 60000) < 100,
        categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'event'),
        categoryRandom(seed, 'T_CURRENT_ALARM', eventIndex, 'event-variant'))));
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
  if(exam)appendExamAlarms(alarms,rows,exam,alarmProfile);
  if(exam){const assetCtx={anchorMs,anchor,exam,availability,rows};for(const m of [examC6,examC7,examC8])m.applyAlarms?.(alarms,rows,assetCtx);}
  rows.set('T_CURRENT_ALARM', alarms);
  rows.get('EnterpriseFrame').at(-1).remark = null;
  mkdirSync(dirname(output), { recursive: true });
  const staging = mkdtempSync(join(dirname(output), '.icloud-data-'));
  const databasePath = join(staging, 'icloud.sqlite');
  let db;
  try {
    db = new DatabaseSync(databasePath);
    db.exec('PRAGMA journal_mode=DELETE; BEGIN');
    const counts = {};
    const indices = new Set();
    const startMs = anchorMs - days * 86400000;
    for (const [table, dataset] of tables) {
      const columns = dataset.fields.map(field => `${quote(field.column)} ${field.scalar === 'String' ? 'TEXT' : field.scalar === 'Float' ? 'REAL' : 'INTEGER'}${field.nullable ? '' : ' NOT NULL'}`);
      db.exec(`CREATE TABLE ${quote(table)} (${columns.join(',')}) STRICT`);
      const insert = db.prepare(`INSERT INTO ${quote(table)} VALUES (${columns.map(() => '?').join(',')})`);
      const metric = dataset.fields.some(field => field.column === 'ts');
      counts[table] = 0;
      const sourceFields = catalog.datasets.find(entry => entry.table === table).fields;
      const metricColumns = new Set(sourceFields.filter(field => field.columnType === 'measure').map(field => field.name));
      for (const [index, base] of rows.get(table).entries()) {
        const resource = availabilityIdentity(base, table, index);
        const online = (time, span) => availability.rate(resource, time, span);
        const optics = table === 'PonDeviceOnuKPI' ? createPonOptics(seed, base.resId, base.parentId) : null;
        const phase = Math.floor(categoryRandom(seed, table, index, 'sampling-phase') * 101);
        const missing = 2 + Math.floor(categoryRandom(seed, table, index, 'sampling-missing') * 7);
        for (let sample = 0; sample < (metric ? samples : 1); sample++) {
          if (metric && table === 'StorageDeviceKPI' && startMs + sample * interval >= (gapEnds.get(base.resId) ?? anchorMs)) continue;
          // Missing observations are absent rows. Retain boundary observations;
          // coarse (>=6h) scenarios retain daily coverage for alarm examples.
          if (metric && intervalMinutes < 360 && sample > 0 && sample < samples - 1 && (sample * 37 + phase) % 101 < missing) continue;
          const row = { ...base };
          if (metric) {
            const jitter = sample === 0 || sample === samples - 1 ? 0
              : Math.floor(((sample * 7919 + phase * 104729) % 1009) / 1009 * Math.min(180000, interval * 0.04));
            row.ts = iso(startMs + sample * interval + jitter);
            const sampleTime = Date.parse(row.ts);
            const opticalValues = optics?.(sampleTime);
            for (const field of dataset.fields) if (metricColumns.has(field.column)) {
              let number = opticalValues?.[field.column] ?? metricValue(table, field.column, index, sample, interval, random, samples, startMs, waves, online, sampleTime);
              if(exam)number=examMetric(exam,table,field.column,row.resId,sampleTime,number);
              if (field.scalar === 'Int') number = Math.round(number);
              if (field.scalar === 'Float') number = Number(number.toFixed(3));
              if (field.scalar === 'Int' || field.scalar === 'Float') row[field.column] = number;
            }
          }
          if (table === 'NetworkDeviceKPI') row.ifUtilizationRate = 100 * row.operStatusCount / row.portCount;
          if (table === 'ServerDeviceKPI') row.peakPower = Math.max(row.peakPower, Number((Math.max(row.averagePower*1.12,row.systemPower*1.05)).toFixed(3)));
          insert.run(...dataset.fields.map(field => row[field.column]));
          counts[table]++;
        }
      }
      const identity = grain(dataset);
      if (identity.length) {
        db.exec(`CREATE UNIQUE INDEX ${quote(`grain_${table}`)} ON ${quote(table)} (${identity.map(quote)})`);
        indices.add(`${table}:${identity.join(',')}`);
      }
      if(exam && metric){
        const extraInsert=db.prepare(`INSERT OR IGNORE INTO ${quote(table)} VALUES (${columns.map(()=>'?').join(',')})`);
        for(const [ownerIndex,base]of rows.get(table).entries())for(const time of examExtraTimes(table,anchorMs)){
          if(time>=anchorMs)continue;
          const row={...base,ts:iso(time)};
          for(const field of dataset.fields)if(metricColumns.has(field.column)){
            let n=metricValue(table,field.column,ownerIndex,Math.floor((time-startMs)/interval),interval,random,samples,startMs,waves,null,time);
            n=examMetric(exam,table,field.column,row.resId,time,n);
            if(field.scalar==='Int')row[field.column]=Math.round(n);
            if(field.scalar==='Float')row[field.column]=Number(n.toFixed(3));
          }
          if(table==='NetworkDeviceKPI')row.ifUtilizationRate=100*row.operStatusCount/row.portCount;
          if(table==='ServerDeviceKPI')row.peakPower=Math.max(row.peakPower,row.averagePower*1.12,row.systemPower*1.05);
          counts[table]+=Number(extraInsert.run(...dataset.fields.map(f=>row[f.column])).changes);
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
    for (const [table, dataset] of tables) if (dataset.fields.some(field => field.column === 'ts')) {
      index(table, ['ts']);
      for (const owner of ['resId', 'parentId']) if (dataset.fields.some(field => field.column === owner)) index(table, [owner, 'ts']);
    }
    db.exec('COMMIT; ANALYZE');
    const checks = validate(db, model, counts, { anchor, start: iso(startMs) });
    if (checks.integrity !== 'ok' || checks.emptyTables.length || checks.emptyCarriers.length || checks.invalidTimes.length || checks.invalidEnums.length || checks.invalidAddresses.length || checks.missingCpuSeries.length || checks.alarmsWithoutCpuSamples.length || checks.invalidMetricScenarios.length || checks.invalidAlarmTimes.length || checks.invalidAlarmProfiles.length || checks.missingAlarmDays.length || checks.invalidResourceRoles.length) throw new Error(`Validation failed: ${JSON.stringify(checks)}`);
    const examCoverage=exam?checkExamCoverage(db,options.examQuestions ?? defaultQuestions,{anchor}):null;
    const alarmDays = db.prepare("SELECT date(OCCURUTC / 1000,'unixepoch') day, count(*) alarms, sum(SEVERITY='1') critical, sum(CLEARED=0) uncleared FROM T_CURRENT_ALARM GROUP BY day ORDER BY day").all();
    db.close();
    db = undefined;
    const manifest = {
      format: 'icloud-synthetic-data/v1', revision: model.revision,
      options: { seed, resources, tenants: tenants.count, days, intervalMinutes, anchor: inputAnchor, storageGapHours, alarmsPerResourcePerDay },
      generation: { revision: 17, examProfile:exam?'ic-exam/v1':null, namedSiteProfile: 'named-business-sites/v1', namedSites, resourceRoleProfile: 'ap-olt-storage-ownership/v1', ponOpticsProfile: 'hierarchical-path-loss/v1', alarmProfile: 'asset-derived-conditional-events/v3', capacityUtilizationProfile: 'conserved-capacity-mb/v2', samplingProfile: 'seeded-missing-jitter/v1', topologyProfile: 'multi-port-multi-onu/v1', availabilityProfile: 'seeded-device-events/v2', devicePresentationProfile: 'canonical-device-class/v1', waveformProfile: 'business-envelope-seeded-jitter/v2', waveformSha256: hash(readFileSync(new URL('./kpi-waveforms.mjs', import.meta.url))), categoryProfile: 'seeded-weighted-categories/v1', tenantDistribution: { tenants: tenants.count, tiers: tenants.tiers }, alarmSeverityWeights: { critical: 1, major: 1.8, minor: 3.2, warning: 4 }, profile: 'daily-business-demo', seriesGaps, alarmDays, metricBusinessUtcOffsetHours: 8 },
      window: { start: iso(startMs), endExclusive: anchor, samplesPerSeries: samples },
      catalogSha256: hash(catalogBytes), modelSha256: hash(JSON.stringify(model)),
      database: { file: 'icloud.sqlite', sha256: hashFile(databasePath) },
      tables: counts, columns: [...tables.values()].reduce((sum, dataset) => sum + dataset.fields.length, 0),
      indices: indices.size, checks, ...(examCoverage?{examCoverage}:{}),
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

function scopeSQL(dataset, alias, bindings, model) {
  return dataset.scope.map(predicate => {
    if (predicate.op !== 'Eq') throw new Error(`Unsupported scope: ${dataset.id}`);
    const dimension = model.dimensions.find(entry => entry.dataset === dataset.id && entry.id === predicate.field)
      ?? model.dimensions.find(entry => entry.dataset === dataset.id && !entry.computed &&
        entry.column === dataset.fields.find(field => field.name === predicate.field)?.column);
    const column = dimension?.column ?? dataset.fields.find(field => field.name === predicate.field)?.column;
    if (!column) throw new Error(`Unknown scope field ${dataset.id}.${predicate.field}`);
    const input = wire(predicate.input);
    const canonical = dimension?.values.find(value => value.id === input);
    const values = canonical ? canonical.wires.map(wire) : [input];
    bindings.push(...values);
    return `${alias}.${quote(column)} IN (${values.map(() => '?')})`;
  });
}

function relationSQL(key) {
  if (key.Eq) return `f.${quote(key.Eq.from_column)} = t.${quote(key.Eq.to_column)}`;
  const [operator, parts] = Object.entries(key)[0];
  return `(${parts.map(relationSQL).join(operator === 'And' ? ' AND ' : ' OR ')})`;
}

export function validate(db, model, counts, { anchor, start } = {}) {
  const checks = { integrity: db.prepare('PRAGMA integrity_check').get().integrity_check,
    emptyTables: [], emptyCarriers: [], invalidTimes: [], invalidEnums: [], invalidAddresses: [], relations: [],
    missingCpuSeries: [], alarmsWithoutCpuSamples: [], unsupportedAlarmCpuResources: [],
    invalidMetricScenarios: [], invalidAlarmTimes: [], invalidAlarmProfiles: [], missingAlarmDays: [], invalidResourceRoles: [] };
  for (const [table, parentTable, key, predicate] of [
    ...['NetworkAPKPI', 'NetworkApRadioKPI', 'NetworkApRadioSsidKPI'].map(table =>
      [table, 'EntNetworkElementView', table === 'NetworkAPKPI' ? 'resId' : 'parentId', "p.classification IN ('ne.category.fatap','AP')"]),
    ['PonDevicePonPortKPI', 'EntPonElement', 'parentId', "p.classification='ne.category.olt'"],
  ]) {
    const invalid = db.prepare(`SELECT count(*) n FROM ${quote(table)} k LEFT JOIN ${quote(parentTable)} p ON k.${quote(key)}=p.id
      WHERE p.id IS NULL OR NOT (${predicate}) OR k.tenantId IS NOT p.tenantId OR k.projectId IS NOT p.projectId`).get().n;
    if (invalid) checks.invalidResourceRoles.push({table, invalid});
  }
  const addressColumns = new Set();
  for (const dataset of model.datasets) {
    for (const {column} of dataset.fields) {
      const family = ipv4Fields.has(column) ? 4 : ipv6Fields.has(column) ? 6 : 0;
      const key = JSON.stringify([dataset.table, column]);
      if (!family || addressColumns.has(key)) continue;
      addressColumns.add(key);
      const values = db.prepare(`SELECT DISTINCT ${quote(column)} AS value FROM ${quote(dataset.table)}
        WHERE ${quote(column)} IS NOT NULL AND ${quote(column)} <> ''`).all();
      for (const {value} of values) {
        if (isIP(value) !== family) checks.invalidAddresses.push({table: dataset.table, column, value});
      }
    }
  }
  const ports = db.prepare('SELECT * FROM EnterpriseNetworkLTP').all();
  const assetKey = (category, id) => JSON.stringify([category, id]);
  const assets = new Map(Object.keys(alarmFamilies).flatMap(family =>
    db.prepare(`SELECT * FROM ${quote(family)}`).all().flatMap(owner => {
      const profile = alarmProfile(family, owner, ports);
      const supportsSerial = ['EntNetworkElementView', 'PhysicalServerView', 'HuaweiStorageDevice'].includes(family);
      return supportsSerial ? [[assetKey(profile.MECATEGORY, profile.MEDN), profile], [assetKey(profile.MECATEGORY, owner.sn), {...profile, MEDN: owner.sn}]] : [[assetKey(profile.MECATEGORY, profile.MEDN), profile]];
    })));
  for (const alarm of db.prepare('SELECT * FROM T_CURRENT_ALARM').all()) {
    const expected = assets.get(assetKey(alarm.MECATEGORY, alarm.MEDN));
    if (alarm.EVENTTYPE !== alarmFields(alarm.ALARMNAME).EVENTTYPE || !expected || Object.entries(expected).some(([key, value]) => key !== 'ports' && value !== undefined && alarm[key] !== value)
      || (alarm.MOI && !expected.ports.some(port => alarm.MOI === `Port ID=${port.portIndex}`))
      || (['链路质量下降', '端口错误率升高'].includes(alarm.ALARMNAME) && !alarm.MOI)) checks.invalidAlarmProfiles.push(alarm.CSN);
  }
  if (start && anchor) {
    const present = new Set(db.prepare("SELECT DISTINCT date(OCCURUTC / 1000,'unixepoch') day FROM T_CURRENT_ALARM").all().map(row => row.day));
    for (let day = Math.floor(Date.parse(start) / 86400000) * 86400000; day < Date.parse(anchor); day += 86400000) {
      if (!present.has(iso(day).slice(0, 10))) checks.missingAlarmDays.push(iso(day).slice(0, 10));
    }
  }
  for (const [table, predicate] of [
    ...['HuaweiStorageDevice', 'FCSwitchDevice'].map(table => [table,
      'totalCapacity <= 0 OR usedCapacity < 0 OR unUsedCapacity < 0 OR abs(totalCapacity-usedCapacity-unUsedCapacity)>0.001 OR abs(usedCapacityRate-usedCapacity/totalCapacity)>0.000001 OR usedCapacityRate < 0 OR usedCapacityRate > 1']),
    ['ServerDeviceKPI', 'peakPower < averagePower OR systemPower < 0 OR averagePower < 0'],
    ['StorageHardDriveKPI', 'utility < 0 OR utility > 100 OR avgreadiosize < 0 OR avgwriteiosize < 0'],
    ['StorageDeviceKPI', 'cpuusage < 0 OR cpuusage > 100 OR memoryusage < 0 OR memoryusage > 100'],
    ['NetworkDeviceKPI', 'cpuUsage < 0 OR cpuUsage > 100 OR memUsage < 0 OR memUsage > 100'],
  ]) {
    const invalid = db.prepare(`SELECT count(*) n FROM ${quote(table)} WHERE ${predicate}`).get().n;
    if (invalid) checks.invalidMetricScenarios.push({ table, invalid });
  }
  const invalidAlarms = db.prepare(`SELECT CSN FROM T_CURRENT_ALARM WHERE ARRIVEUTC < OCCURUTC
    OR (ACKED=1 AND ACKUTC < OCCURUTC) OR (CLEARED=1 AND CLEARUTC < OCCURUTC)
    OR (ACKED=0 AND ACKUTC != 0) OR (CLEARED=0 AND CLEARUTC != 0)
    ${anchor ? 'OR max(OCCURUTC, ARRIVEUTC, LATESTOCCURUTC, ACKUTC, CLEARUTC) >= ?' : ''}
    ${start ? 'OR OCCURUTC < ?' : ''}`)
    .all(...(anchor ? [Date.parse(anchor)] : []), ...(start ? [Date.parse(start)] : []));
  checks.invalidAlarmTimes.push(...invalidAlarms.map(row => row.CSN));
  const cpuSources = {
    EntNetworkElementView: 'NetworkDeviceKPI', PhysicalServerView: 'ServerDeviceKPI',
    HuaweiStorageDevice: 'StorageDeviceKPI', FCSwitchDevice: 'StorageDeviceKPI', EntPonElement: 'PonDeviceKPI',
  };
  for (const [resource, metric] of Object.entries(cpuSources)) {
    const missing = db.prepare(`SELECT r.id FROM ${quote(resource)} r WHERE NOT EXISTS (SELECT 1 FROM ${quote(metric)} k WHERE k.resId=r.id)`).all();
    checks.missingCpuSeries.push(...missing.map(row => ({ resource, id: row.id, metric })));
    const missingAlarms = db.prepare(`SELECT a.CSN, a.MEDN FROM T_CURRENT_ALARM a JOIN ${quote(resource)} r ON (a.MEDN=r.id ${['EntNetworkElementView', 'PhysicalServerView', 'HuaweiStorageDevice'].includes(resource) ? 'OR a.MEDN=r.sn' : ''})
      WHERE a.MECATEGORY = ? AND NOT EXISTS (SELECT 1 FROM ${quote(metric)} k WHERE k.resId=r.id AND k.ts >= strftime('%Y-%m-%dT00:00:00.000Z', a.OCCURUTC / 1000, 'unixepoch')
        AND k.ts < strftime('%Y-%m-%dT00:00:00.000Z', a.OCCURUTC / 1000, 'unixepoch', '+1 day'))`).all(alarmFamilies[resource]);
    checks.alarmsWithoutCpuSamples.push(...missingAlarms.map(row => ({ resource, ...row, metric })));
  }
  checks.unsupportedAlarmCpuResources = db.prepare("SELECT a.CSN, a.MEDN FROM T_CURRENT_ALARM a JOIN EntCollaborationElement r ON a.MEDN=r.sn WHERE a.MECATEGORY='CollaborationElement'").all()
    .map(row => ({ resource: 'EntCollaborationElement', ...row, reason: 'No declared CPU sample source' }));
  for (const [table, expected] of Object.entries(counts)) {
    const actual = db.prepare(`SELECT count(*) AS n FROM ${quote(table)}`).get().n;
    if (actual !== expected) throw new Error(`Row count mismatch: ${table}`);
    if (!actual) checks.emptyTables.push(table);
  }
  const byId = new Map(model.datasets.map(dataset => [dataset.id, dataset]));
  for (const dataset of model.datasets) {
    const bindings = [];
    const scope = scopeSQL(dataset, 'f', bindings, model);
    const where = scope.length ? ` WHERE ${scope.join(' AND ')}` : '';
    if (!db.prepare(`SELECT count(*) AS n FROM ${quote(dataset.table)} f${where}`).get(...bindings).n) checks.emptyCarriers.push(dataset.id);
    for (const field of dataset.fields.filter(field => field.time)) {
      const column = quote(field.column);
      const test = field.time.encoding === 'EpochMillis' ? `typeof(${column}) != 'integer'`
        : field.time.encoding === 'DateText' ? `length(${column}) != 10 OR date(${column}) IS NULL`
        : `length(${column}) != 24 OR substr(${column},11,1) != 'T' OR substr(${column},20,1) != '.' OR substr(${column},21,3) GLOB '*[^0-9]*' OR substr(${column},24,1) != 'Z' OR datetime(${column}) IS NULL`;
      const invalid = db.prepare(`SELECT count(*) AS n FROM ${quote(dataset.table)} WHERE ${column} IS NOT NULL AND (${test})`).get().n;
      if (invalid) checks.invalidTimes.push({ table: dataset.table, column: field.column, invalid });
    }
  }
  const checkedEnums = new Set();
  for (const dimension of model.dimensions) {
    const dataset = byId.get(dimension.dataset);
    const key = `${dataset.table}.${dimension.column}`;
    if (!dimension.values.length || dataset.scope.length || checkedEnums.has(key)) continue;
    checkedEnums.add(key);
    const values = dimension.values.flatMap(value => value.wires.map(wire));
    const column = quote(dimension.column);
    const invalid = db.prepare(`SELECT count(*) AS n FROM ${quote(dataset.table)} WHERE ${column} IS NOT NULL AND ${column} NOT IN (${values.map(() => '?')})`).get(...values).n;
    if (invalid) checks.invalidEnums.push({ table: dataset.table, column: dimension.column, invalid });
  }
  for (const relation of model.relations) {
    const bindings = [];
    const fromScope = scopeSQL(byId.get(relation.from_dataset), 'f', bindings, model);
    const toScope = scopeSQL(byId.get(relation.to_dataset), 't', bindings, model);
    const condition = [relationSQL(relation.key), ...fromScope, ...toScope].join(' AND ');
    const pairs = `SELECT f.rowid AS fid, t.rowid AS tid FROM ${quote(relation.from_table)} f JOIN ${quote(relation.to_table)} t ON ${condition}`;
    const summary = db.prepare(`SELECT count(*) AS pairs, count(DISTINCT fid) AS fromMatched, count(DISTINCT tid) AS toMatched FROM (${pairs})`).get(...bindings);
    const maxima = `SELECT (SELECT coalesce(max(n),0) FROM (SELECT count(*) n FROM matches GROUP BY fid)) AS maxToPerFrom,
      (SELECT coalesce(max(n),0) FROM (SELECT count(*) n FROM matches GROUP BY tid)) AS maxFromPerTo
      FROM (SELECT 1)`;
    // CTE avoids materializing large KPI joins in JavaScript.
    const bounds = db.prepare(`WITH matches AS (${pairs}) ${maxima}`).get(...bindings);
    checks.relations.push({ id: relation.id, ...summary, ...bounds,
      upperBoundExceeded: (['One', 'Optional'].includes(relation.cardinality.to) && bounds.maxToPerFrom > 1)
        || (['One', 'Optional'].includes(relation.cardinality.from) && bounds.maxFromPerTo > 1) });
  }
  return checks;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    output: { type: 'string', default: 'bin/icloud-data' }, seed: { type: 'string', default: '20260926' },
    resources: { type: 'string', default: '12' }, days: { type: 'string', default: '32' },
    tenants: { type: 'string' },
    'interval-minutes': { type: 'string', default: '60' },
    'storage-gap-hours': { type: 'string', default: '0' },
    'alarms-per-resource-per-day': { type: 'string', default: '2' },
    contract:{type:'string'}, catalog:{type:'string'},
    'exam-profile': { type: 'boolean',default:false }, 'exam-questions':{type:'string'},
    'anchor-utc': { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: node data/ic/generate.mjs --contract FILE --catalog FILE [--output DIR] [--seed N] [--resources N>=6]\n  [--tenants N] [--days N] [--interval-minutes N] [--storage-gap-hours N] [--alarms-per-resource-per-day N]\n  [--anchor-utc YYYY-MM-DDTHH:MM:SSZ]\n  [--exam-profile --exam-questions DIR] (>=120 resources, >=93 days)\nRequires Node.js 22.13+; reads the static JSON generation contract. Creates icloud.sqlite, manifest.json and model.json.\nExisting output directories are preserved. Default: 12 resources/table, 32 days, hourly samples, alarms every day.');
  } else {
    const manifest = generate({ output: resolve(values.output), seed: Number(values.seed), resources: Number(values.resources),
      ...(values.tenants === undefined ? {} : {tenants: Number(values.tenants)}),
      days: Number(values.days), intervalMinutes: Number(values['interval-minutes']), storageGapHours: Number(values['storage-gap-hours']),
      alarmsPerResourcePerDay: Number(values['alarms-per-resource-per-day']),
      contract:values.contract,catalog:values.catalog,
      examProfile:values['exam-profile'],examQuestions:values['exam-questions'],
      anchor: values['anchor-utc'] ?? iso(Math.floor(Date.now() / 60000) * 60000) });
    console.log(JSON.stringify({ output: resolve(values.output), tables: Object.keys(manifest.tables).length,
      rows: Object.values(manifest.tables).reduce((sum, count) => sum + count, 0),
      relationsCovered: manifest.checks.relations.filter(relation => relation.pairs > 0).length,
      cardinalityExceptions: manifest.checks.relations.filter(relation => relation.upperBoundExceeded).length }));
  }
}
