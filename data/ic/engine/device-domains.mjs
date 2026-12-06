/** 设备域物理表。卷模块和 sql-helpers 只从这里取表名。 */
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
