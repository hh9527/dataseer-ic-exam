/** 造数、验收和考卷共用的设备域物理表。 */
export const NET = 'EntNetworkElementView';
export const SRV = 'PhysicalServerView';
export const STO = 'HuaweiStorageDevice';
export const PON = 'EntPonElement';
export const FC = 'FCSwitchDevice';
export const COL = 'EntCollaborationElement';

export const six = Object.freeze([NET, SRV, STO, PON, FC, COL]);
export const fiveSite = Object.freeze([NET, SRV, STO, PON, FC]);
export const fiveVendor = fiveSite;
export const snTables = Object.freeze([NET, SRV, STO]);

/** 各设备域中可与告警 MEDN 关联的列，首列用于生成默认告警。 */
export const alarmMednColumns = Object.freeze({
  [NET]: Object.freeze(['id', 'sn']),
  [SRV]: Object.freeze(['id', 'sn']),
  [STO]: Object.freeze(['id', 'sn']),
  [PON]: Object.freeze(['id']),
  [FC]: Object.freeze(['id']),
  [COL]: Object.freeze(['sn']),
});
