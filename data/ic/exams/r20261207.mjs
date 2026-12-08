import { NET, SRV, STO, PON, FC, COL, six } from '../engine/device-domains.mjs';

const r = n => `R20261207-${String(n).padStart(3, '0')}`;

/**
 * 首周 R 系回归卷：题面引用 D 卷，场景依赖 D1/D2/D4/D5/D6，不重复造 D 场景。
 * 见证为与 ref 题同口径的最小 SQL，注释标明 ref。
 */
export default {
  id: 'R20261207',
  questionCount: 14,
  dependsOn: ['shared-baseline', 'D1', 'D2', 'D4', 'D5', 'D6'],

  registerWitnesses(w, sql) {
    const {
      resources, hq, lastDay, recent, window, calendar, alarmFrom,
    } = sql;
    const { todayStart, yesterdayStart } = calendar;
    const yesterdayMorning = calendar.atDayOffset(-1, 6, 30);
    const yesterdayAfternoon = calendar.atDayOffset(-1, 14, 30);
    const olt = "d.classification='ne.category.olt'";
    const unreachable = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id AND ${olt}`;
    const otherTenant = "d.tenantId IN (SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='江南云栖数字科技有限公司')";
    const ip99 = "d.ipAddress LIKE '%10.99.%'";
    const unreachableSamples = (where, time) =>
      `SELECT d.id, k.ts, k.neContrlableRate AS rate
       FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE ${olt} AND ${where} AND ${time}`;

    // ref: D2-014 — 江州总部硬盘 <1T → IP
    w.add(r(1), `SELECT d.ipAddress FROM PhysicalServerDisk c JOIN ${SRV} d ON c.parentResId=d.oriResId WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部') AND c.capacity >= 0 AND c.capacity < 1000000`);
    w.extra(r(1), `SELECT d.ipAddress FROM SYS_StorageDisk c JOIN ${STO} d ON c.parentResId=d.id WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部') AND CAST(c.totalCapacity AS INTEGER) BETWEEN 0 AND 999999`);

    // ref: D6-001 — 江南云栖不可达 TOP5 OLT
    w.add(r(2), `SELECT d.id ${unreachable} WHERE ${otherTenant} AND ${recent(7)} GROUP BY d.id`, 5, 'ref: D6-001');

    // ref: D4-025 — 10.99 网段不可达趋势
    const b3 = unreachableSamples(ip99, recent(3));
    w.add(r(3), `SELECT u.ts FROM (${b3}) u`, 2, 'ref: D4-025');

    // ref: D4-030 — 江州总部接收速率趋势
    w.add(r(4), `SELECT DISTINCT k.parentId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE ${hq} AND ${lastDay}`, 2, 'ref: D4-030');

    // ref: D2-018 — 昨天紧急告警 → 站点
    const alarmDevUnion = where => six.map(t =>
      `SELECT d.projectId ${alarmFrom(t)} WHERE ${where}`
    ).join(' UNION ALL ');
    w.add(r(5), `SELECT DISTINCT u.projectId FROM (${alarmDevUnion(`a.SEVERITY=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart}`)}) u`, 3, 'ref: D2-018');

    // ref: D1-008 — 全网设备按类型统计
    const typeUnion = [
      `SELECT d.classification AS type FROM ${NET} d WHERE d.classification IS NOT NULL`,
      `SELECT d.classification AS type FROM ${SRV} d WHERE d.classification IS NOT NULL`,
      `SELECT d.subClassName AS type FROM ${STO} d WHERE d.subClassName IS NOT NULL`,
      `SELECT d.classification AS type FROM ${PON} d WHERE d.classification IS NOT NULL AND d.classification!='ne.category.pon.spl'`,
      `SELECT 'FcSwitch' AS type FROM ${FC} d`,
      `SELECT d.classification AS type FROM ${COL} d WHERE d.classification IS NOT NULL`,
    ].join(' UNION ALL ');
    w.add(r(6), `SELECT u.type FROM (${typeUnion}) u`, 10, 'ref: D1-008');

    // ref: D4-031 — SPH003 不可达趋势
    const patchSph = `${olt} AND d.nePatchVersion='SPH003' AND d.name LIKE 'D4-补丁SPH003-%'`;
    w.add(r(7), `SELECT k.ts FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE ${patchSph} AND k.neContrlableRate IS NOT NULL AND ${recent(7)}`, 2, 'ref: D4-031');

    // ref: D5-031 — 管理通道异常 ∩ 不可达 max
    const alarmUnreachable = `FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE d.id IN (
      SELECT DISTINCT d2.id FROM T_CURRENT_ALARM a JOIN ${PON} d2 ON (a.MEDN=d2.id OR a.MEDN=d2.sn)
      WHERE a.ALARMNAME='OLT 管理通道异常' AND a.CLEARED=0 AND d2.classification='ne.category.olt'
    ) AND ${recent(30)}`;
    w.add(r(8), `SELECT d.id ${alarmUnreachable} GROUP BY d.id`, 2, 'ref: D5-031');

    // ref: D6-004 — MA5800 每 OLT TOP3
    const cohort = `d.productName='MA5800'`;
    const cohortNames = `d.name IN ('D6-型号-01','D6-型号-02','D6-型号-03','D6-型号-04')`;
    w.add(r(9), `SELECT k.resId ${unreachable} WHERE ${cohortNames} AND ${cohort} AND ${recent(30)} GROUP BY k.resId HAVING COUNT(*)>=3`, 4, 'ref: D6-004');

    // ref: D4-032 — >1 紧急告警 OLT 不可达趋势
    const multiCritDev = `${olt} AND d.name='D4-多紧急OLT-01'`;
    w.add(r(10), `SELECT k.ts FROM PonDeviceKPI k JOIN ${PON} d ON k.resId=d.id WHERE ${multiCritDev} AND k.neContrlableRate IS NOT NULL AND ${recent(3)}`, 2, 'ref: D4-032');

    // ref: D4-007 — 功率 >800
    const latestPower = `WITH l AS (SELECT k.resId, k.systemPower, ROW_NUMBER() OVER (PARTITION BY k.resId ORDER BY k.ts DESC) rn FROM ServerDeviceKPI k WHERE ${lastDay}) SELECT resId FROM l WHERE rn=1`;
    w.add(r(11), `${latestPower} AND systemPower>800`, 1, 'ref: D4-007');

    // ref: D6-015 — 最近 1 天功率最高 Top3
    const powerNames = `d.name IN ('D6-功率高-01','D6-功率中高-01','D6-功率中-01','D6-功率低-01')`;
    w.add(r(12), `SELECT d.id FROM ServerDeviceKPI k JOIN ${SRV} d ON k.resId=d.id WHERE ${powerNames} AND ${lastDay} GROUP BY d.id`, 4, 'ref: D6-015');

    // ref: D1-012 — 异常状态链路设备数量
    w.add(r(13), resources('EnterprisePhysicalLink', 'd.linkStatus IN (2,3)'), 2, 'ref: D1-012');

    // ref: D2-013 — EnterpriseFrame-01 窗口 CPU max
    w.add(r(14), `SELECT k.cpuUsage FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id JOIN EnterpriseFrame f ON f.refParentNE=d.id WHERE f.name='EnterpriseFrame-01' AND ${window(yesterdayMorning, yesterdayAfternoon)}`);
  },

  counterexamples: [],
};
