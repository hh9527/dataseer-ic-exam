/** 造数、验收和考卷共用的设备域物理表。 */
export const NET = 'EntNetworkElementView';
export const SRV = 'PhysicalServerView';
export const STO = 'HuaweiStorageDevice';
export const PON = 'EntPonElement';
export const FC = 'FCSwitchDevice';
export const COL = 'EntCollaborationElement';

export const primaryDomains = Object.freeze([NET, SRV, STO, PON, COL]);
export const siteDomains = Object.freeze([NET, SRV, STO, PON]);
export const vendorDomains = siteDomains;

/** 各设备域的告警引用键。协作设备使用序列号。 */
export const alarmMednColumns = Object.freeze({
  [NET]: Object.freeze(['id']),
  [SRV]: Object.freeze(['id']),
  [STO]: Object.freeze(['id']),
  [PON]: Object.freeze(['id']),
  [FC]: Object.freeze(['id']),
  [COL]: Object.freeze(['sn']),
});

export const managedPonClasses = Object.freeze(['ne.category.olt', 'ne.category.pon.onu']);

export function isManaged(family, device) {
  return family !== PON || managedPonClasses.includes(device.classification);
}
