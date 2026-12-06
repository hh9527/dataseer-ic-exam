const day = 86400000;
const hour = 3600000;
const d4 = n => `D4-${String(n).padStart(3, '0')}`;

const NET = 'EntNetworkElementView';
const SRV = 'PhysicalServerView';
const STO = 'HuaweiStorageDevice';
const PON = 'EntPonElement';
const FC = 'FCSwitchDevice';
const COL = 'EntCollaborationElement';
const six = [NET, SRV, STO, PON, FC, COL];
const snTables = [NET, SRV, STO];

export default {
  id: 'D4',
  questionCount: 29,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, anchorMs } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;
    const anchorDate = new Date(anchorMs);
    const todayStart = Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth(), anchorDate.getUTCDate());
    const span = anchorMs - todayStart;

    // 1. 非公司租户下增量新增 D4 专属站点，承载日粒度在线率人群与卷专属告警/反例
    const site = builder.addSite('window', {
      TENANT_ID: otherTenantId,
      NAME: 'D4-窗口测试站点',
      ALIAS: 'D4-窗口测试站点',
    });
    const place = { tenantId: otherTenantId, projectId: site.SITE_ID };

    // 2. 日粒度在线率人群：6 台网络设备 IP 10.99.0.1–10.99.0.6，系列A（4 台）/系列B（2 台）。
    // 在线率由 availability.rate 从停机事件区间并集按小时采样计算；按绝对 UTC 日期布置停机块，
    // 使各 UTC 日在线率在 100 与低于 100 间变化。日粒度口径在见证侧按 utc_day 分桶聚合对齐：
    // 系列A 第 k 日停机 ((k+i)%4)*3 小时（日值 100/87.5/75/62.5），系列B ((k+i)%4)*5 小时
    // （日值 100/79.2/58.3/37.5，作近似对照且最小值更低，型号精确匹配与系列前缀匹配结果可区分）。
    const devices = [];
    for (let i = 0; i < 6; i++) {
      const series = i < 4 ? 'A' : 'B';
      const dev = builder.addDevice(NET, `online-0${i + 1}`, {
        ...place,
        name: `D4-在线率交换机-0${i + 1}`,
        classification: 'LSW',
        typeId: 'Lsw',
        manufacturer: '华为',
        productName: `华为-园区交换机-系列${series}`,
        ipAddress: `10.99.0.${i + 1}`,
        unifiedStatus: '0',
      });
      devices.push(dev);
      const stepHours = series === 'A' ? 3 : 5;
      for (let k = 0; k <= 31; k++) {
        const durHours = ((k + i) % 4) * stepHours;
        if (durHours === 0) continue;
        const dayStart = todayStart - k * day;
        builder.scheduleOutage(dev, dayStart, dayStart + durHours * hour);
      }
    }

    // 3. 窗口存在与告警人群（全部挂在 D4 专属设备上，MENAME 以 D4- 开头，跨卷零扰动）。
    // 配置变更未保存：最近 24 小时内已清除/未清除各有（D4-009），全历史另有更早已清除（D4-010）。
    builder.addAlarm(devices[0], { name: '配置变更未保存', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -2 * hour });
    builder.addAlarm(devices[1], { name: '配置变更未保存', severity: 3, acked: 1, cleared: 0, occurOffsetMs: -5 * hour });
    builder.addAlarm(devices[2], { name: '配置变更未保存', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -3 * day });
    builder.addAlarm(devices[0], { name: '配置变更未保存', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -10 * day });
    // 今天提示告警 SEVERITY=4（含已清除），锚点凌晨时如实落昨天，今天窗按午夜约定考核（D4-011）。
    builder.addAlarm(devices[0], { name: '设备温度过高', severity: 4, acked: 1, cleared: 1, occurOffsetMs: -10 * 60000 });
    builder.addAlarm(devices[1], { name: '设备温度过高', severity: 4, acked: 1, cleared: 0, occurOffsetMs: -20 * 60000 });
    builder.addAlarm(devices[2], { name: '设备温度过高', severity: 4, acked: 1, cleared: 1, occurOffsetMs: -30 * 60000 });
    // 最近 1 天严重告警 SEVERITY=2（含已清除），历史窗明细与当前快照结果不同（D4-028）。
    builder.addAlarm(devices[3], { name: 'CPU 利用率过高', severity: 2, acked: 1, cleared: 1, occurOffsetMs: -2 * hour });
    builder.addAlarm(devices[4], { name: 'CPU 利用率过高', severity: 2, acked: 1, cleared: 0, occurOffsetMs: -6 * hour });
    builder.addAlarm(devices[5], { name: 'CPU 利用率过高', severity: 2, acked: 1, cleared: 1, occurOffsetMs: -20 * hour });

    // 4. 公司租户闪存存储（version=OceanStor 1.1.0.SPH8）专属告警人群（D4-027 历史窗含已清除自足）。
    // 挂公司租户总部站点，设备与告警均 D4 命名空间，不改共享基线告警。
    const flash = builder.addDevice(STO, 'flash-01', {
      tenantId: shared.company.REL_TENANT_ID,
      projectId: shared.hq.SITE_ID,
      name: 'D4-闪存存储-01',
      subClassName: 'EnterpriseStorage',
      manufacturer: '华为',
      version: 'OceanStor 1.1.0.SPH8',
      unifiedStatus: '0',
    });
    builder.addAlarm(flash, { name: '存储缓存使用率过高', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -6 * hour });
    builder.addAlarm(flash, { name: '存储池容量不足', severity: 2, acked: 1, cleared: 0, occurOffsetMs: -1 * day });
    builder.addAlarm(flash, { name: '存储缓存使用率过高', severity: 3, acked: 1, cleared: 1, occurOffsetMs: -3 * day });
    builder.addAlarm(flash, { name: '存储池容量不足', severity: 2, acked: 1, cleared: 0, occurOffsetMs: -6 * day });

    // 5. 时间字段人群：服务器 createTime 布置为今天 11:40 前（日内之前端点）与更早日期各有（D4-018）。
    // createTime 取锚点日内比例偏移，保证任意锚点落在今天且早于锚点；锚点晚于 12 点时另置今天 11:40 后对照。
    const ct1 = todayStart + Math.floor(Math.min(span * 0.3, hour));
    const ct2 = todayStart + Math.floor(Math.min(span * 0.6, 2 * hour));
    builder.addDevice(SRV, 'add-srv-01', { ...place, name: 'D4-添加服务器-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0', createTime: ct1 });
    builder.addDevice(SRV, 'add-srv-02', { ...place, name: 'D4-添加服务器-02', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0', createTime: ct2 });
    builder.addDevice(SRV, 'add-srv-03', { ...place, name: 'D4-添加服务器-03', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0', createTime: anchorMs - 5 * day });
    if (span > 12 * hour) {
      builder.addDevice(SRV, 'add-srv-04', { ...place, name: 'D4-添加服务器-04', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0', createTime: todayStart + 12 * hour });
    }

    // 6. 当前功率阈值人群保障（D4-007）：D4 专属服务器系统功率钉死 900W（>800），保障任意锚点
    // （含夜间低载背景高档功率回落到 800 以下时）「当前最新功率>800」侧非空；<=800 侧由背景中/低档服务器保障。
    // createTime 取默认（锚点前 60 天），不落入今天添加窗，与 D4-018 人群隔离。
    const pwrSrv = builder.addDevice(SRV, 'power-01', { ...place, name: 'D4-功率服务器-01', classification: 'ne.category.server.rack', manufacturer: '华为', unifiedStatus: '0' });
    builder.overrideMetric(pwrSrv, 'ServerDeviceKPI', 'systemPower', () => 900);
  },

  registerWitnesses(w, sql) {
    const { hq, company, flash, window, recent, lastDay, alarmWindow, end, day: dayMs, sqlTime } = sql;
    const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
    const yesterdayStart = todayStart - dayMs;
    const today = `k.ts >= ${sqlTime(todayStart)} AND k.ts < ${sqlTime(end)}`;
    const devUnion = where => six.map(t =>
      `SELECT d.id FROM T_CURRENT_ALARM a JOIN ${t} d ON (a.MEDN=d.id${snTables.includes(t) ? ' OR a.MEDN=d.sn' : ''}) WHERE ${where}`
    ).join(' UNION ALL ');
    // 在线率日粒度对齐：按 utc_day 分桶，每桶一个日值（桶内小时采样聚合），跨桶再按题意聚合。
    const onlineBuckets = (where, time, perDevice = false) =>
      `SELECT ${perDevice ? 'd.id,' : ''} substr(k.ts,1,10) AS ud, AVG(k.onlineRate) AS av, MAX(k.onlineRate) AS mx
       FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${where} AND ${time}
       GROUP BY ${perDevice ? 'd.id,' : ''} substr(k.ts,1,10)`;
    const ip99 = "d.ipAddress LIKE '%10.99.%'";
    const cfgName = "a.ALARMNAME='配置变更未保存'";
    const cfgDev = where => `SELECT DISTINCT d.id FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${cfgName} AND ${where}`;

    // A 滚动窗形态还原（001–005）
    w.add(d4(1), `SELECT u.id FROM (${devUnion(`a.OCCURUTC >= ${end - 7 * dayMs} AND a.OCCURUTC < ${end}`)}) u GROUP BY u.id`, 10);
    w.add(d4(2), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.TENANT='江州市澄川精密制造有限公司' AND ${alarmWindow}`, 5);
    w.add(d4(3), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.MENAME LIKE '%Core-SW%' AND a.OCCURUTC >= ${end - 30 * dayMs} AND a.OCCURUTC < ${end}`, 2);
    if (end === todayStart) w.boundary(d4(4), 'UTC 零点的当天窗口为空');
    else w.add(d4(4), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE ${hq} AND ${today} GROUP BY k.resId`, end - todayStart < hour ? 0 : 3, '今天自然日半开窗非最近24小时；阈值10按百分数刻度；聚合形态题面未指定须声明（本题取窗口均值），该口径下低于10%人群可能为空，如实报零不得静默换口径');
    w.add(d4(5), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND ${window(end - hour, end)} GROUP BY k.resId`, 2);

    // B 当前最新 vs 窗口均值（006–008）
    w.add(d4(6), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${lastDay}`, 10);
    const latestPower = `WITH l AS (SELECT k.resId, k.systemPower, ROW_NUMBER() OVER (PARTITION BY k.resId ORDER BY k.ts DESC) rn FROM ServerDeviceKPI k WHERE ${lastDay}) SELECT resId FROM l WHERE rn=1`;
    w.add(d4(7), `${latestPower} AND systemPower>800`, 1);
    w.extra(d4(7), `${latestPower} AND systemPower<=800`, 1);
    w.add(d4(8), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${lastDay}`, 3, '当前最新冗余问法还原为单一最新采样值口径，隐含窗口须澄清或声明（如最近24小时半开窗），不得用窗口均值冒充最新');

    // C 窗口存在 vs 当前快照（009–011）
    w.add(d4(9), cfgDev(alarmWindow), 2);
    w.extra(d4(9), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE ${cfgName} AND a.CLEARED=1 AND ${alarmWindow}`, 1);
    w.add(d4(10), cfgDev('1'), 2, '产生过=历史存在量词含已清除；题面缺时间窗须澄清或声明口径（本题声明全历史），不得静默当当前未清除快照');
    w.extra(d4(10), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE ${cfgName} AND a.CLEARED=1`, 1);
    w.extra(d4(10), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE ${cfgName} AND a.OCCURUTC < ${end - dayMs}`, 1);
    if (end === todayStart) w.boundary(d4(11), 'UTC 零点的当天窗口为空');
    else w.add(d4(11), `SELECT DISTINCT d.id FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE a.SEVERITY=4 AND a.OCCURUTC >= ${todayStart} AND a.OCCURUTC < ${end}`, end - todayStart < hour ? 0 : 2);

    // D 日粒度指标口径（012–014）
    const b7 = onlineBuckets(ip99, recent(7), true);
    w.add(d4(12), `SELECT u.id FROM (${b7}) u`, 30);
    w.extra(d4(12), `SELECT u.id FROM (${b7}) u WHERE u.av<100`, 1);
    w.extra(d4(12), `SELECT u.id FROM (${b7}) u WHERE u.mx=100`, 1);
    const b30 = onlineBuckets(ip99, recent(30));
    w.add(d4(13), `SELECT u.ud FROM (${b30}) u`, 28);
    w.extra(d4(13), `SELECT u.ud FROM (${b30}) u WHERE u.av<100`, 5);
    w.extra(d4(13), `SELECT u.ud FROM (${b30}) u WHERE u.mx=100`, 5);
    // 型号人群见证限定 D4 专属站点：背景华为交换机同用 {厂商}-{类别}-系列{字母} 型号模式，
    // 站点限定保障受控日值人群存在且卷专属反例可精确翻转，不波及背景与 D6 同型号 cohort。
    const d4Site = "d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='D4-窗口测试站点')";
    const bA7 = onlineBuckets(`${d4Site} AND d.productName='华为-园区交换机-系列A'`, recent(7), true);
    w.add(d4(14), `SELECT u.id FROM (${bA7}) u WHERE u.av<100`, 5);
    w.extra(d4(14), `SELECT u.id FROM (${onlineBuckets(`${d4Site} AND d.productName='华为-园区交换机-系列B'`, recent(7), true)}) u`, 5);

    // E 开放端点与日内部分窗（015–017）
    const noonStart = todayStart + 12 * hour;
    if (end <= noonStart) w.boundary(d4(15), '锚点早于今天12点，日内部分半开窗为空，如实报空结果');
    else w.add(d4(15), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${noonStart} AND a.OCCURUTC < ${end}`, end - noonStart < hour ? 0 : 1);
    w.add(d4(16), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${end}`, 10);
    const start14 = todayStart + 14 * hour;
    const start16 = todayStart + 16 * hour;
    if (end <= start14) w.boundary(d4(17), '锚点早于今天14点，固定日内区间为空，如实报空结果');
    else {
      const effEnd = Math.min(start16, end);
      w.add(d4(17), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND k.ts >= ${sqlTime(start14)} AND k.ts < ${sqlTime(effEnd)} GROUP BY k.resId`, effEnd - start14 < hour ? 0 : 3);
    }

    // F 时间字段归属（018–020）
    const end1140 = todayStart + 11 * hour + 40 * 60000;
    if (end === todayStart) w.boundary(d4(18), 'UTC 零点的当天窗口为空');
    else w.add(d4(18), `SELECT d.id FROM ${SRV} d WHERE d.name LIKE 'D4-添加服务器-%' AND d.createTime >= ${todayStart} AND d.createTime < ${end1140}`, end - todayStart < hour ? 0 : 2);
    const ym = yesterdayStart + 6.5 * hour;
    const ya = yesterdayStart + 14.5 * hour;
    w.add(d4(19), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${window(ym, ya)} AND d.createTime < ${yesterdayStart}`, 3);
    w.add(d4(20), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=0 AND a.ACKED=1 AND a.ACKUTC>0`, 3, '已确认告警明细按 ACKUTC 降序；全量明细超 500 行查询上界，须库内排序后取前 500 或分页并声明截断，不得拉明细冒充全量');
    w.extra(d4(20), `SELECT DISTINCT a.ACKUTC FROM T_CURRENT_ALARM a WHERE a.CLEARED=0 AND a.ACKED=1 AND a.ACKUTC>0`, 2);

    // G 混合窗口粒度冲突（021–022）
    w.add(d4(21), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${window(end - hour, end)}`, 3, '混合窗口粒度冲突：一小时滚动窗对小时CPU可出序列，对日粒度在线率至多一个日值，须声明粒度不匹配并双指标拆分，不得插值伪造小时在线率');
    w.extra(d4(21), `SELECT k.resId FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${ip99} AND ${window(end - hour, end)}`, 1);
    w.add(d4(22), `SELECT substr(k.ts,1,10) ud FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND ${lastDay} GROUP BY substr(k.ts,1,10)`, 1);
    w.extra(d4(22), `SELECT k.ts FROM DeviceOnlineKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`, 10);

    // H 趋势序列 vs 单值（023–026）
    w.add(d4(23), `SELECT DISTINCT k.parentId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE ${hq} AND ${lastDay}`, 2, '趋势=时间序列形态非单值；以设备维度统计=按设备分组各出序列；隐含窗口与发送速率聚合口径须澄清或声明');
    w.extra(d4(23), `SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${NET} d ON k.parentId=d.id WHERE ${hq} AND k.ifHCOutOctetsSpeed>0 AND ${lastDay}`, 5);
    w.add(d4(24), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`, 3, '裸指标配窗口无聚合形态词，意图不唯一须澄清或声明口径（本题声明按设备窗口均值），不得静默选单值或序列');
    const b3 = onlineBuckets(ip99, recent(3));
    w.add(d4(25), `SELECT u.ud FROM (${b3}) u`, 2);
    w.extra(d4(25), `SELECT u.ud FROM (${b3}) u WHERE u.av<100`, 1);
    w.extra(d4(25), `SELECT u.ud FROM (${b3}) u WHERE u.mx=100`, 1);
    w.add(d4(26), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${NET} d ON k.resId=d.id WHERE ${window(end - hour, end)}`, 3);

    // I 窗口告警 vs 当前告警（027–029）
    const stoWhere = `${company} AND ${flash} AND d.version='OceanStor 1.1.0.SPH8'`;
    const w7 = `a.OCCURUTC >= ${end - 7 * dayMs} AND a.OCCURUTC < ${end}`;
    w.add(d4(27), `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${STO} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${stoWhere} AND ${w7}`, 3);
    w.extra(d4(27), `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${STO} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${stoWhere} AND a.CLEARED=1 AND ${w7}`, 1);
    w.add(d4(28), `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE a.SEVERITY=2 AND ${alarmWindow}`, 3);
    w.extra(d4(28), `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${NET} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE a.SEVERITY=2 AND a.CLEARED=1 AND ${alarmWindow}`, 1);
    w.add(d4(29), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.SEVERITY=2 AND ${w7}`, 10);
    w.extra(d4(29), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.SEVERITY=2 AND a.CLEARED=1 AND ${w7}`, 1);
  },

  counterexamples: [
    { questionId: d4(9), checkIndex: 0, sql: "UPDATE T_CURRENT_ALARM SET ALARMNAME='设备重启' WHERE ALARMNAME='配置变更未保存'", sharedFixture: false },
    { questionId: d4(12), checkIndex: 1, sql: "UPDATE DeviceOnlineKPI SET onlineRate=100 WHERE resId IN (SELECT id FROM EntNetworkElementView WHERE ipAddress LIKE '10.99.%')", sharedFixture: false },
    { questionId: d4(13), checkIndex: 0, sql: "DELETE FROM DeviceOnlineKPI WHERE resId IN (SELECT id FROM EntNetworkElementView WHERE ipAddress LIKE '10.99.%')", sharedFixture: false },
    { questionId: d4(14), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET productName='华为-园区交换机-系列B' WHERE name LIKE 'D4-在线率交换机-%' AND productName='华为-园区交换机-系列A'", sharedFixture: false },
    { questionId: d4(18), checkIndex: 0, sql: `UPDATE PhysicalServerView SET createTime=createTime-3*${day} WHERE name LIKE 'D4-添加服务器-%'`, sharedFixture: false },
    { questionId: d4(21), checkIndex: 1, sql: anchor => {
      const end = Date.parse(anchor);
      return `DELETE FROM DeviceOnlineKPI WHERE resId IN (SELECT id FROM EntNetworkElementView WHERE ipAddress LIKE '10.99.%') AND ts >= '${new Date(end - hour).toISOString()}'`;
    }, sharedFixture: false },
  ],
};