import { networkDevicePresentation } from '../icloud-category-profiles.mjs';

/** 运行时所有权冲突错误，携带卷、表、主键与原归属信息。 */
export class OwnershipConflictError extends Error {
  constructor(message, { volume, table, rowKey, existingOwner, reason } = {}) {
    super(message);
    this.name = 'OwnershipConflictError';
    this.volume = volume;
    this.table = table;
    this.rowKey = rowKey;
    this.existingOwner = existingOwner;
    this.reason = reason;
  }
}

/** 运行时所有权账本，追踪行级归属、认领锁定、冻结状态与允许异常白名单。 */
export class OwnershipLedger {
  constructor() {
    this.entries = new Map();
    this.frozenOwners = new Set();
    this.anomalies = [];
    this.pinnedByRow = new Map();
  }

  #key(table, rowKey) {
    return `${table}\0${String(rowKey)}`;
  }

  getEntry(table, rowKey) {
    return this.entries.get(this.#key(table, rowKey)) ?? null;
  }

  register(table, rowKey, owner, mode = 'added', reason = '') {
    const key = this.#key(table, rowKey);
    const existing = this.entries.get(key);
    if (existing && existing.owner !== owner) {
      throw new OwnershipConflictError(
        `[${owner}] cannot write ${table}.${rowKey}: already owned by [${existing.owner}] (${existing.mode})`,
        { volume: owner, table, rowKey, existingOwner: existing.owner, reason },
      );
    }
    this.entries.set(key, { owner, mode, reason });
  }

  claim(table, rowKey, owner, reason = '') {
    const key = this.#key(table, rowKey);
    const existing = this.entries.get(key);
    if (existing) {
      throw new OwnershipConflictError(
        `[${owner}] cannot claim ${table}.${rowKey}: already owned by [${existing.owner}] (${existing.mode})`,
        { volume: owner, table, rowKey, existingOwner: existing.owner, reason },
      );
    }
    this.entries.set(key, { owner, mode: 'claimed', reason });
  }

  freezeOwner(owner) {
    this.frozenOwners.add(owner);
  }

  allowAnomaly(code, table, rowKey, owner, { pinnedFields = [], reason = '' } = {}) {
    const entry = { code, table, rowKey: String(rowKey), owner, pinnedFields: [...pinnedFields], reason };
    this.anomalies.push(entry);
    const key = this.#key(table, rowKey);
    const set = this.pinnedByRow.get(key) ?? new Set();
    for (const field of pinnedFields) set.add(field);
    this.pinnedByRow.set(key, set);
    return entry;
  }

  pinFields(table, rowKey, fields) {
    const key = this.#key(table, rowKey);
    const set = this.pinnedByRow.get(key) ?? new Set();
    for (const field of fields) set.add(field);
    this.pinnedByRow.set(key, set);
  }

  isPinned(table, rowKey, field) {
    return this.pinnedByRow.get(this.#key(table, rowKey))?.has(field) ?? false;
  }

  getAnomalies(code) {
    return code ? this.anomalies.filter(item => item.code === code) : [...this.anomalies];
  }

  snapshotNonOwned(rows, currentOwner, primaryKeyFn) {
    const snapshot = new Map();
    for (const [table, list] of rows) {
      const pk = primaryKeyFn(table);
      const tableSnap = new Map();
      for (const row of list) {
        const rowKey = row[pk];
        const entry = this.getEntry(table, rowKey);
        if (!entry || entry.owner !== currentOwner) {
          tableSnap.set(String(rowKey), JSON.stringify(row));
        }
      }
      snapshot.set(table, tableSnap);
    }
    return snapshot;
  }

  assertNoUnauthorizedMutations(rows, currentOwner, beforeSnapshot, primaryKeyFn) {
    for (const [table, tableSnap] of beforeSnapshot) {
      const pk = primaryKeyFn(table);
      const currentByKey = new Map();
      for (const row of rows.get(table) ?? []) {
        const key = String(row[pk]);
        currentByKey.set(key, row);
        const entry = this.getEntry(table, key);
        if (!tableSnap.has(key) && (!entry || entry.owner !== currentOwner)) {
          throw new OwnershipConflictError(
            `[${currentOwner}] inserted row ${table}.${key} bypassing ScenarioBuilder`,
            { volume: currentOwner, table, rowKey: key, existingOwner: entry?.owner ?? null },
          );
        }
      }
      for (const [key, beforeJson] of tableSnap) {
        const entry = this.getEntry(table, key);
        // 当前卷在本轮合法 claim 的 Tier-0 行允许在本轮修改。
        if (entry && entry.owner === currentOwner) continue;
        const currentRow = currentByKey.get(key);
        if (!currentRow || JSON.stringify(currentRow) !== beforeJson) {
          throw new OwnershipConflictError(
            `[${currentOwner}] modified or deleted non-owned row ${table}.${key} (owner=${entry?.owner ?? 'unclaimed-tier0'})`,
            { volume: currentOwner, table, rowKey: key, existingOwner: entry?.owner ?? 'unclaimed-tier0' },
          );
        }
      }
    }
  }
}

const day = 86400000;

/** Schema 感知的增量场景构造工厂，所有写入经 OwnershipLedger 登记。 */
export class ScenarioBuilder {
  constructor({ owner, schemaCtx, rows, ledger, hooks, availability }) {
    this.owner = owner;
    this.schemaCtx = schemaCtx;
    this.rows = rows;
    this.ledger = ledger;
    this.hooks = hooks;
    this.availability = availability;
    this.counters = new Map();
  }

  #nextIndex(table) {
    const n = (this.counters.get(table) ?? 0) + 1;
    this.counters.set(table, n);
    return (this.rows.get(table)?.length ?? 0) + n;
  }

  #normalizeKey(key) {
    return String(key).replaceAll(/[^A-Za-z0-9_-]/g, '-');
  }

  #markExplicit(table, row) {
    const pk = this.schemaCtx.primaryKey(table);
    let set = this.hooks.explicitComponents.get(table);
    if (!set) {
      set = new Set();
      this.hooks.explicitComponents.set(table, set);
    }
    set.add(String(row[pk]));
  }

  markExplicitComponent(table, row) {
    this.#markExplicit(table, row);
  }

  claim(table, predicateOrRow, reason = '') {
    const list = this.rows.get(table);
    if (!list) throw new Error(`[${this.owner}] Unknown table in claim: ${table}`);
    const pk = this.schemaCtx.primaryKey(table);
    let target;
    if (typeof predicateOrRow === 'function') {
      target = list.find(row => !this.ledger.getEntry(table, row[pk]) && predicateOrRow(row));
      if (!target) {
        // 若存在满足谓词但已被占用的行，给出精确的所有权冲突错误。
        const occupied = list.find(predicateOrRow);
        if (occupied) {
          const existing = this.ledger.getEntry(table, occupied[pk]);
          throw new OwnershipConflictError(
            `[${this.owner}] cannot claim ${table}.${occupied[pk]} (${reason}): already owned by [${existing.owner}]`,
            { volume: this.owner, table, rowKey: occupied[pk], existingOwner: existing.owner, reason },
          );
        }
        throw new OwnershipConflictError(
          `[${this.owner}] claim found no candidate in ${table} (${reason})`,
          { volume: this.owner, table, rowKey: null, existingOwner: null, reason },
        );
      }
    } else {
      target = predicateOrRow;
      if (!target || !list.includes(target)) {
        throw new OwnershipConflictError(
          `[${this.owner}] claim target is not in ${table} (${reason})`,
          { volume: this.owner, table, rowKey: target?.[pk] ?? null, existingOwner: null, reason },
        );
      }
    }
    this.ledger.claim(table, target[pk], this.owner, reason);
    return target;
  }

  addSite(key, props = {}) {
    const table = 'V_SITE';
    const siteId = props.SITE_ID ?? `V_SITE-${this.owner}-${String(key).toUpperCase()}`;
    const name = props.NAME ?? `${this.owner}-${key}`;
    const row = this.schemaCtx.createDefaultRow(table, this.#nextIndex(table), {
      SITE_ID: siteId,
      NAME: name,
      ALIAS: props.ALIAS ?? name,
      CREATE_TIME: props.CREATE_TIME ?? (this.schemaCtx.anchorMs - 120 * day),
      REF_PARENT_SUBNET: props.REF_PARENT_SUBNET ?? null,
      ...props,
    });
    this.ledger.register(table, row.SITE_ID, this.owner, 'added');
    this.rows.get(table).push(row);
    return row;
  }

  addDevice(table, key, props = {}) {
    const { ports, pinStatus = false, ...rest } = props;
    const normKey = this.#normalizeKey(key);
    const id = rest.id ?? `${table}-${this.owner}-${normKey}`;
    const overrides = { id, ...rest };
    if (rest.name && rest.alias === undefined && this.schemaCtx.tables.get(table)?.fields.some(f => f.column === 'alias')) {
      overrides.alias = rest.name;
    }

    if (table === 'EntNetworkElementView') {
      const networkClasses = this.schemaCtx.enumDefinitions.get('EntNetworkElementView.classification');
      const cls = overrides.classification ?? 'ne.category.switch';
      const idx = this.#nextIndex(table);
      const base = this.schemaCtx.createDefaultRow(table, idx, {
        classification: cls,
        manufacturer: overrides.manufacturer ?? '华为',
        createTime: overrides.createTime ?? (this.schemaCtx.anchorMs - 60 * day),
        refParentSubnet: overrides.refParentSubnet ?? overrides.projectId,
      });
      const pres = networkDevicePresentation(cls, networkClasses, overrides.manufacturer ?? base.manufacturer, idx, base.productName);
      Object.assign(base, pres, overrides);
      if (!overrides.productName) {
        base.productName = networkDevicePresentation(cls, networkClasses, base.manufacturer, idx, base.productName).productName;
      }
      if (!overrides.typeId) base.typeId = pres.typeId;
      if (overrides.projectId && !overrides.refParentSubnet) base.refParentSubnet = overrides.projectId;
      if (overrides.name && !overrides.alias) base.alias = overrides.name;
      this.schemaCtx.validateRow(table, base);
      this.ledger.register(table, base.id, this.owner, 'added');
      this.rows.get(table).push(base);
      const defaultPorts = ['ne.category.ups', 'ne.category.printer', 'UPS', 'Printer'].includes(base.classification)
        || ['Ups', 'Printer'].includes(base.typeId) ? 0 : 4;
      const portCount = ports ?? defaultPorts;
      this.hooks.devicePorts.set(base.id, portCount);
      if (pinStatus || Object.hasOwn(rest, 'unifiedStatus')) {
        this.hooks.pinnedStatus.add(base.id);
      }
      return base;
    }

    if (table === 'PhysicalServerView') {
      overrides.oriResId = overrides.oriResId ?? id;
      if (overrides.projectId && !overrides.refParentSubnet) overrides.refParentSubnet = overrides.projectId;
    } else if (table === 'EntPonElement') {
      if (overrides.projectId && !overrides.refParentSubnet) overrides.refParentSubnet = overrides.projectId;
      if (overrides.classification === 'ne.category.olt' && overrides.parentOltResId === undefined) {
        overrides.parentOltResId = '';
      }
    } else if (table === 'HuaweiStorageDevice' || table === 'FCSwitchDevice') {
      const total = overrides.totalCapacity ?? 20000000;
      const used = overrides.usedCapacity ?? Math.round(total * 0.4);
      const unUsed = overrides.unUsedCapacity ?? (total - used);
      overrides.totalCapacity = total;
      overrides.totalStoragePoolCapacity = overrides.totalStoragePoolCapacity ?? total;
      overrides.usedCapacity = used;
      overrides.unUsedCapacity = unUsed;
      overrides.usedCapacityRate = overrides.usedCapacityRate ?? (used / total);
      if (table === 'HuaweiStorageDevice') {
        overrides.deviceType = overrides.deviceType ?? 'storage';
        overrides.subClassName = overrides.subClassName ?? 'EnterpriseStorage';
        overrides.parentResId = overrides.parentResId ?? overrides.projectId;
      } else {
        overrides.deviceType = overrides.deviceType ?? 'fcswitch';
      }
      if (!overrides.productmodel && overrides.manufacturer !== undefined) {
        const mfg = overrides.manufacturer || '华为';
        overrides.productmodel = `${mfg}-${table === 'FCSwitchDevice' ? 'FC' : '存储'}-系列A`;
      }
    }

    const row = this.schemaCtx.createDefaultRow(table, this.#nextIndex(table), overrides);
    this.ledger.register(table, row[this.schemaCtx.primaryKey(table)], this.owner, 'added');
    this.rows.get(table).push(row);
    return row;
  }

  addComponent(table, hostHandle, key, props = {}) {
    const normKey = this.#normalizeKey(key);
    const pk = this.schemaCtx.primaryKey(table);
    const overrides = {
      [pk]: props[pk] ?? `${table}-${this.owner}-${normKey}`,
      ...props,
    };
    const hostTenant = hostHandle.tenantId ?? hostHandle.TENANT_ID;
    const hostSite = hostHandle.projectId ?? hostHandle.SITE_ID;
    if (hostTenant !== undefined && overrides.tenantId === undefined) overrides.tenantId = hostTenant;
    if (hostSite !== undefined && overrides.projectId === undefined) overrides.projectId = hostSite;

    if (table.startsWith('PhysicalServer')) {
      const hostKey = hostHandle.oriResId ?? hostHandle.id;
      if (table === 'PhysicalServerOpticalModule') {
        overrides.neResId = overrides.neResId ?? hostKey;
      } else {
        overrides.parentResId = overrides.parentResId ?? hostKey;
      }
    } else if (table.startsWith('SYS_')) {
      overrides.parentResId = overrides.parentResId ?? hostHandle.id;
    } else if (table === 'EnterpriseOpticalModule') {
      overrides.neResId = overrides.neResId ?? hostHandle.id;
    } else if (['EnterpriseFrame', 'EnterpriseSlot', 'EnterpriseNetworkLTP'].includes(table)) {
      overrides.refParentNE = overrides.refParentNE ?? hostHandle.id;
      if (table === 'EnterpriseNetworkLTP') {
        overrides.parentResId = overrides.parentResId ?? hostHandle.id;
      }
    }

    const row = this.schemaCtx.createDefaultRow(table, this.#nextIndex(table), overrides);
    this.ledger.register(table, row[pk], this.owner, 'added');
    this.rows.get(table).push(row);
    this.#markExplicit(table, row);
    return row;
  }

  addTerminal(accessHandle, key, props = {}) {
    const table = 'EntTerminalElement';
    const normKey = this.#normalizeKey(key);
    const resId = props.resId ?? `${table}-${this.owner}-${normKey}`;
    const hostSite = accessHandle.projectId ?? accessHandle.SITE_ID;
    const overrides = {
      resId,
      accessDeviceId: accessHandle.id,
      tenantId: props.tenantId ?? accessHandle.tenantId,
      projectId: props.projectId ?? hostSite,
      siteId: props.siteId ?? hostSite,
      ...props,
    };
    const row = this.schemaCtx.createDefaultRow(table, this.#nextIndex(table), overrides);
    this.ledger.register(table, row.resId, this.owner, 'added');
    this.rows.get(table).push(row);
    this.#markExplicit(table, row);
    return row;
  }

  addLink(aHandle, zHandle, key, props = {}) {
    const id = props.id ?? `EnterprisePhysicalLink-${this.owner}-${this.#normalizeKey(key)}`;
    const linkSpec = {
      owner: this.owner,
      id,
      aHandle,
      zHandle,
      props: { ...props },
    };
    this.ledger.register('EnterprisePhysicalLink', id, this.owner, 'added');
    this.hooks.addedLinks.push(linkSpec);
    return linkSpec;
  }

  addAlarm(ownerHandle, spec) {
    const { occurOffsetMs, clearOffsetMs, cleared = 0 } = spec;
    if (typeof occurOffsetMs !== 'number' || !Number.isFinite(occurOffsetMs) || occurOffsetMs >= 0) {
      throw new Error(`[${this.owner}] addAlarm requires finite negative occurOffsetMs (got ${occurOffsetMs})`);
    }
    if (cleared) {
      const effectiveClear = clearOffsetMs ?? (occurOffsetMs + 2000);
      if (typeof effectiveClear !== 'number' || !Number.isFinite(effectiveClear) || effectiveClear < occurOffsetMs || effectiveClear >= 0) {
        throw new Error(`[${this.owner}] addAlarm requires valid clearOffsetMs in [occurOffsetMs, 0) (got ${effectiveClear})`);
      }
    }
    const alarmSpec = {
      owner: this.owner,
      ownerHandle,
      ...spec,
    };
    this.hooks.addedAlarms.push(alarmSpec);
    return alarmSpec;
  }

  overrideMetric(ownerHandle, table, column, fn) {
    const ownerId = ownerHandle.id ?? ownerHandle.resId ?? ownerHandle.slotNativeId;
    this.hooks.metricOverrides.push({ owner: this.owner, ownerId, table, column, fn });
  }

  addCustomMetric(fn) {
    this.hooks.customMetrics.push({ owner: this.owner, fn });
  }

  addExtraTimes(table, timesFn) {
    this.hooks.extraTimes.push({ owner: this.owner, table, timesFn });
  }

  scheduleOutage(handle, startMs, endMs) {
    this.availability.schedule(handle, startMs, endMs);
  }

  pinStatus(handle) {
    this.hooks.pinnedStatus.add(handle.id);
  }

  allowAnomaly(code, handle, opts = {}) {
    const table = opts.table ?? (handle.SITE_ID ? 'V_SITE' : handle.resId ? 'EntTerminalElement' : 'EntNetworkElementView');
    const pk = this.schemaCtx.primaryKey(table);
    return this.ledger.allowAnomaly(code, table, handle[pk], this.owner, opts);
  }
}
