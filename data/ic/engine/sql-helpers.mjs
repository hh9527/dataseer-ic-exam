import { alarmFamilies } from '../icloud-alarm-profiles.mjs';
import { NET, alarmMednColumns } from './device-domains.mjs';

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

/** 共享见证 SQL 构造助手与考卷通用场景常量。 */
export function createSqlHelpers(anchor) {
  const end = Date.parse(anchor);
  if (!Number.isFinite(end)) throw Error('Exam coverage requires an explicit anchor');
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
