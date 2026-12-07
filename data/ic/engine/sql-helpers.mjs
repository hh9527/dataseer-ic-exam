import { alarmFamilies } from '../icloud-alarm-profiles.mjs';
import { NET, alarmMednColumns } from './device-domains.mjs';
import { createZonedCalendar } from './time-zone.mjs';

export function alarmDeviceMatch(owner, device = 'd', alarm = 'a') {
  const [primary, fallback] = alarmMednColumns[owner];
  const scope = `${alarm}.MECATEGORY='${alarmFamilies[owner]}' AND ${alarm}.TENANTID=${device}.tenantId AND ${alarm}.MEDN<>''`;
  const primaryMatch = `${alarm}.MEDN=${device}.${primary}`;
  if (!fallback) return `${scope} AND ${primaryMatch}`;
  return `${scope} AND (${primaryMatch} OR (${alarm}.MEDN=${device}.${fallback} AND NOT EXISTS (
    SELECT 1 FROM ${owner} primary_device
    WHERE primary_device.tenantId=${alarm}.TENANTID AND primary_device.${primary}=${alarm}.MEDN
  )))`;
}

function stripSelectAliases(columns) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < columns.length; i++) {
    const ch = columns[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(columns.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(columns.slice(start));
  return parts
    .map(part => part.trim().replace(/\s+AS\s+(?:"[^"]*"|'[^']*'|`[^`]*`|\[[^\]]*\]|\S+)\s*$/i, '').trim())
    .filter(Boolean)
    .join(', ');
}

/** 共享见证 SQL 构造助手与考卷通用场景常量。 */
export function createSqlHelpers(anchor, timeZone = 'UTC') {
  const end = Date.parse(anchor);
  if (!Number.isFinite(end)) throw Error('Exam coverage requires an explicit anchor');
  const calendar = createZonedCalendar(end, timeZone);
  const iso = n => new Date(n).toISOString();
  const day = 86400000;
  const sqlTime = n => `'${iso(n)}'`;
  const network = NET;
  const sw = "d.classification IN ('LSW','ne.category.switch')";
  const ap = "d.classification IN ('AP','ne.category.fatap')";
  const hq = "d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部')";
  const company = "d.tenantId IN (SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='江州市澄川精密制造有限公司')";
  const flash = "d.subClassName='EnterpriseStorage'";
  const tenant = "(SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='江州市澄川精密制造有限公司')";
  const site = name => `(SELECT SITE_ID FROM V_SITE WHERE NAME='${name}')`;
  const window = (start, stop, alias = 'k') => `${alias}.ts >= ${sqlTime(start)} AND ${alias}.ts < ${sqlTime(stop)}`;
  const recent = (days, alias = 'k') => window(end - days * day, end, alias);
  const todayWindow = window(calendar.todayStart, end);
  const yesterdayWindow = window(calendar.yesterdayStart, calendar.todayStart);
  const localDay = (column, start, stop) => calendar.localDateSql(column, start, stop);
  const dailyOnlineSql = (startMs, endMs, { where = '1', extraColumns = '' } = {}) => {
    const extraSelect = extraColumns.trim();
    const extraGroup = extraSelect ? stripSelectAliases(extraSelect) : '';
    const date = localDay('k.ts', startMs, endMs);
    return `SELECT d.id AS deviceId${extraSelect ? `, ${extraSelect}` : ''}, ${date} AS localDate, AVG(k.onlineRate) AS onlineRate `
      + `FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id `
      + `WHERE (${where}) AND ${window(startMs, endMs)} AND k.onlineRate IS NOT NULL `
      + `GROUP BY d.id${extraGroup ? `, ${extraGroup}` : ''}, ${date}`;
  };
  const lastDay = recent(1);
  const alarmWindow = `a.OCCURUTC >= ${end - day} AND a.OCCURUTC < ${end}`;
  const resources = (table, where = '1') => `SELECT d.* FROM ${table} d WHERE ${where}`;
  const metric = (table, owner, where = '1', time = lastDay) =>
    `SELECT DISTINCT d.id FROM ${table} k JOIN ${owner} d ON k.resId=d.id WHERE ${where} AND ${time}`;
  const alarmFrom = owner => {
    return `FROM T_CURRENT_ALARM a JOIN ${owner} d ON ${alarmDeviceMatch(owner)}`;
  };
  const alarm = (owner, where = '1', time = '1') =>
    `SELECT a.CSN ${alarmFrom(owner)} WHERE ${where} AND ${time}`;
  const component = (table, owner, key, where = '1') =>
    `SELECT c.* FROM ${table} c JOIN ${owner} d ON c.parentResId=d.${key} WHERE ${where}`;
  const ports = (where = '1', time = lastDay) =>
    `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${where} AND ${time}`;

  return {
    end,
    day,
    calendar,
    timeZone: calendar.timeZone,
    iso,
    sqlTime,
    network,
    sw,
    ap,
    hq,
    company,
    flash,
    tenant,
    site,
    window,
    recent,
    todayWindow,
    yesterdayWindow,
    localDay,
    dailyOnlineSql,
    lastDay,
    alarmWindow,
    resources,
    metric,
    alarmFrom,
    alarm,
    component,
    ports,
  };
}
