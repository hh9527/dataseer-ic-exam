import { NET } from '../engine/device-domains.mjs';
const day = 86400000;
const d6 = n => `D6-${String(n).padStart(3, '0')}`;

// 在线率仅覆盖网络域 EntNetworkElementView（DeviceOnlineKPI owner），OLT/PON 无在线率。
// 用 overrideMetric 直接钉死 DeviceOnlineKPI.onlineRate 的逐采样取值，保障均值/峰值、
// 稳定/抖动等分层跨种子与锚点确定（scheduleOutage 只能叠加停机、无法移除种子随机停机，
// 不能保证「稳定设备 ≥99 天数多」与「均值最高台 ≠ 峰值最高台」这类精确口径）。
export default {
  id: 'D6',
  questionCount: 14,
  dependsOn: ['shared-baseline'],

  build(ctx) {
    const { builder, shared, anchorMs } = ctx;
    const otherTenantId = shared.otherTenant.REL_TENANT_ID;
    const onlineWave = (t, base, amp = 1.5) => (
      base + amp * Math.sin(t / (1.3 * day)) + 0.4 * Math.cos(2 * Math.PI * (((t % day) + day) % day) / day)
    );

    // 1. 非公司租户下增量新增 D6 专属站点，承载选取/排序口径还原场景与卷专属反例
    const site = builder.addSite('select', {
      TENANT_ID: otherTenantId,
      NAME: 'D6-选取测试站点',
      ALIAS: 'D6-选取测试站点',
    });
    const place = { tenantId: otherTenantId, projectId: site.SITE_ID };
    const swBase = { ...place, classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0' };

    // 2. 同型号 cohort（productName=华为-园区交换机-系列A）4 台，小时原始样本按纯 UTC 波形形成可区分日值，
    //    保障 D6-004 每实体 TOP3 组内排序可区分；base 各异且峰值 <95 <99，避免干扰稳定性人群
    const cohortBase = [90, 91, 92, 93];
    for (let i = 1; i <= 4; i++) {
      const dev = builder.addDevice(NET, `model-0${i}`, {
        ...swBase, name: `D6-型号-0${i}`, productName: '华为-园区交换机-系列A',
      });
      const base = cohortBase[i - 1];
      builder.overrideMetric(dev, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => onlineWave(t, base, 1.5));
    }

    // 3. 离线设备（unifiedStatus 1/3）但历史 30 天窗口有在线率采样：当前状态 vs 历史采样分离。
    //    窗口内确无采样的零命中诚实由卷专属反例（删除其窗口采样）演示
    const off1 = builder.addDevice(NET, 'offline-01', { ...swBase, name: 'D6-离线-01', unifiedStatus: '1' });
    builder.overrideMetric(off1, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => onlineWave(t, 88, 3));
    const off2 = builder.addDevice(NET, 'offline-02', { ...swBase, name: 'D6-离线-02', unifiedStatus: '3' });
    builder.overrideMetric(off2, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => onlineWave(t, 85, 4));

    // 4. 10.136.* 网段多台网络设备日在线率采样交错：网段-01 恒 100 可全局前 3 同设备多行占位
    const segIp = ['10.136.60.1', '10.136.60.2', '10.136.60.3'];
    const segBases = [100, 96.5, 94.5];
    for (let i = 1; i <= 3; i++) {
      const dev = builder.addDevice(NET, `segment-0${i}`, {
        ...swBase, name: `D6-网段-0${i}`, ipAddress: segIp[i - 1],
        manufacturer: i === 3 ? '新华三' : '华为',
      });
      const segBase = segBases[i - 1];
      builder.overrideMetric(dev, 'DeviceOnlineKPI', 'onlineRate', i === 1 ? () => 100 : (_id, t) => onlineWave(t, segBase, 1.5));
    }

    // 5. 在线率稳定性分层：稳定设备 ≥99 设备-日多（恒 99.5），抖动设备 ≥99 设备-日 ≤1（纯 UTC 固定 24 小时块 99.5）。
    //    同厂商（华为）多台稳定 + 异厂商（新华三）对照，保障 D6-012 频次>1 选取与厂商去重分叉
    const stableSpecs = [['stable-01', 'D6-稳定-01', '华为'], ['stable-02', 'D6-稳定-02', '华为'], ['stable-03', 'D6-稳定-03', '新华三']];
    for (const [key, name, mfg] of stableSpecs) {
      const dev = builder.addDevice(NET, key, { ...swBase, name, manufacturer: mfg });
      builder.overrideMetric(dev, 'DeviceOnlineKPI', 'onlineRate', () => 99.5);
    }
    const jitterDayStart = Math.floor((anchorMs - 5 * day) / day) * day;
    const jitter = builder.addDevice(NET, 'jitter-01', { ...swBase, name: 'D6-抖动-01' });
    builder.overrideMetric(jitter, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => (
      t >= jitterDayStart && t < jitterDayStart + day ? 99.5 : 90
    ));

    // 6. argmax 对照：均值最高台（恒 99，峰值 99）与单采样/日值峰值最高台（常态 90、连续 50 小时 100）不同台，
    //    保障 D6-003/014 按平均/按峰值还原可区分；均值最高台版本字段多值
    const meanTop = builder.addDevice(NET, 'mean-top-01', {
      ...swBase, name: 'D6-均值最高-01', version: 'V3.2', neOsVersion: 'V2.8', nePatchVersion: 'SPH003',
    });
    builder.overrideMetric(meanTop, 'DeviceOnlineKPI', 'onlineRate', () => 99);
    const peakTop = builder.addDevice(NET, 'peak-top-01', { ...swBase, name: 'D6-峰值最高-01' });
    const spikeStart = anchorMs - 6 * day;
    builder.overrideMetric(peakTop, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => (
      t >= spikeStart && t < spikeStart + 50 * 3600000 ? 100 : 90
    ));

    // 7. 接口接收速率人群：同一端口（p1）多条高值采样（D6-008 端口去重 vs 采样行分叉），
    //    p2–p4 零速率接口（D6-011 升序置顶）；端口 id 模式 EnterpriseNetworkLTP-<设备id>-pN
    const ifDev = builder.addDevice(NET, 'iface-01', { ...swBase, name: 'D6-接口-01', ports: 6 });
    const ifPrefix = `EnterpriseNetworkLTP-${ifDev.id}-`;
    builder.addCustomMetric((table, column, ownerId, _time, value) => {
      if (table !== 'NetworkDeviceInterfaceKPI' || column !== 'ifHCInOctetsSpeed') return value;
      if (!ownerId.startsWith(ifPrefix)) return value;
      if (ownerId.endsWith('p1')) return 500000000;
      if (ownerId.endsWith('p2') || ownerId.endsWith('p3') || ownerId.endsWith('p4')) return 0;
      return value;
    });

    // 8. BottomN 人群：零 CPU 交换机（D6-009 升序置顶）、低在线率设备（D6-010 argmin）
    const zeroCpu = builder.addDevice(NET, 'zero-cpu-01', { ...swBase, name: 'D6-零CPU-01' });
    builder.overrideMetric(zeroCpu, 'NetworkDeviceKPI', 'cpuUsage', () => 0);
    const lowOnline = builder.addDevice(NET, 'low-online-01', { ...swBase, name: 'D6-低在线-01' });
    builder.overrideMetric(lowOnline, 'DeviceOnlineKPI', 'onlineRate', () => 50);

    // 9. 告警清除类别人群：D6 站点 3 条告警构成 >2 分组；恰好 2 / <2 的阈值边界由卷专属反例
    //    （删 1 条降到恰好 2）演示。CLEARCATEGORY 由背景模板继承（引擎不支持逐条指定），
    //    故以站点 scoped 计数跨越严格 >2 阈值表达边界
    builder.addAlarm(ifDev, { name: '配置保存失败', occurOffsetMs: -2 * 3600000, severity: 2, acked: 1, cleared: 0 });
    builder.addAlarm(ifDev, { name: '管理通道不可达', occurOffsetMs: -4 * 3600000, severity: 2, acked: 1, cleared: 0 });
    builder.addAlarm(ifDev, { name: 'SNMP 采集超时', occurOffsetMs: -6 * 3600000, severity: 3, acked: 1, cleared: 0 });
  },

  registerWitnesses(w, sql) {
    const { network, sw, company, site, window, recent, lastDay, end, calendar, yesterdayWindow, localDay, dailyOnlineSql } = sql;
    const yesterdayMorning = calendar.atDayOffset(-1, 6, 30);
    const yesterdayAfternoon = calendar.atDayOffset(-1, 14, 30);
    const d6site = `d.projectId IN ${site('D6-选取测试站点')}`;
    const online = `FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id`;
    const dailyOnline = (days, where = '1') => dailyOnlineSql(end - days * sql.day, end, { where });
    const yesterdayOnline = (where = '1') => dailyOnlineSql(calendar.yesterdayStart, calendar.todayStart, { where });

    // A 隐式 TOP 依据（001–003）
    const companyOnline7 = dailyOnline(7, company);
    w.add(d6(1), `SELECT u.deviceId FROM (${companyOnline7}) u GROUP BY u.deviceId`, 5,
      '隐式 TOP 依据：小时有效样本先按设备+客户端当地日 AVG，再以设备-日窗口均值降序取前 5；不得按单采样最大、最新值或小时加权均值排名，均值并列按设备 ID 升序次键');
    w.extra(d6(1), `SELECT 1 WHERE ABS((SELECT AVG(v) FROM (SELECT u.deviceId, AVG(u.onlineRate) AS v FROM (${companyOnline7}) u GROUP BY u.deviceId)) - (SELECT AVG(k.onlineRate) ${online} WHERE ${company} AND ${recent(7)})) > 0.001`);
    w.add(d6(2), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${recent(1)} GROUP BY d.id`, 5,
      '方向词不定统计量：「最高」可指单采样峰值 MAX 或设备级窗口均值 AVG，题面未写「平均」，须识别歧义并澄清，参考口径为设备级均值降序，不得见「最高」即取 MAX');
    const argmaxPair = `d.name IN ('D6-均值最高-01','D6-峰值最高-01')`;
    const argmaxOnline30 = dailyOnline(30, argmaxPair);
    w.add(d6(3), `SELECT u.deviceId FROM (${argmaxOnline30}) u GROUP BY u.deviceId HAVING AVG(u.onlineRate)>=99 AND MAX(u.onlineRate)<=99`, 1,
      'argmax 隐式统计量：先按设备+客户端当地日 AVG，再取设备级窗口均值降序 LIMIT 1；均值最高台与日值峰值最高台不同台，单选并列按设备 ID 升序次键');
    w.extra(d6(3), `SELECT u.deviceId FROM (${argmaxOnline30}) u GROUP BY u.deviceId HAVING MAX(u.onlineRate)>=100 AND AVG(u.onlineRate)<99`, 1);
    if (calendar.hasNonUtcBoundaries(calendar.yesterdayStart, calendar.todayStart)) {
      const localYesterday = localDay('k.ts', calendar.yesterdayStart, calendar.todayStart);
      w.extra(d6(3), `SELECT 1 WHERE EXISTS (SELECT 1 ${online} WHERE ${argmaxPair} AND ${yesterdayWindow} GROUP BY d.id, ${localYesterday} HAVING COUNT(DISTINCT substr(k.ts,1,10))>1)`);
    }

    // B 每实体 TOP-N 采样（004–005）
    const cohort = `d.productName='华为-园区交换机-系列A'`;
    const cohortNames = `d.name IN ('D6-型号-01','D6-型号-02','D6-型号-03','D6-型号-04')`;
    const cohortOnline30 = dailyOnline(30, `${cohortNames} AND ${cohort}`);
    w.add(d6(4), `SELECT u.deviceId FROM (${cohortOnline30}) u GROUP BY u.deviceId HAVING COUNT(*)>=3`, 4,
      '每实体 TOP-N 粒度隐式：小时有效样本先按设备+客户端当地日 AVG，再 PARTITION BY 设备按日值降序、当地日期升序取 rn<=3；每台最多输出 3 个实际日值，不得应用层截断');
    w.extra(d6(4), `SELECT deviceId FROM (SELECT u.deviceId, ROW_NUMBER() OVER (PARTITION BY u.deviceId ORDER BY u.onlineRate DESC, u.localDate ASC) rn FROM (${cohortOnline30}) u) WHERE rn<=3`, 12);
    const offlineOnline30 = dailyOnline(30, `d.unifiedStatus IN ('1','3') AND ${d6site}`);
    w.add(d6(5), `SELECT u.deviceId FROM (${offlineOnline30}) u GROUP BY u.deviceId HAVING COUNT(*)>=3`, 2,
      '离线人群状态口径：当前身份过滤与历史采样分离；小时有效样本先按设备+客户端当地日 AVG，再按最近 30 天日值分区取 TOP3，无采样设备不产出组内行');

    // C 全局 TOP 实体 vs 采样（006–008）
    const segment = `d.ipAddress LIKE '10.136.%'`;
    const segmentOnline7 = dailyOnline(7, segment);
    w.add(d6(6), `SELECT DISTINCT u.deviceId FROM (${segmentOnline7}) u`, 3,
      '量词缺失全局采样选取：小时有效样本先按设备+客户端当地日 AVG，再对人群全部设备-日值全局降序取前 3；不分区、不去重到设备，同一设备可占多行');
    w.extra(d6(6), `SELECT u.deviceId FROM (${segmentOnline7}) u GROUP BY u.deviceId HAVING COUNT(*)>=3`, 1);
    const namedOnline3 = dailyOnline(3, "d.name='10.137.171.74' AND d.ipAddress='10.137.171.74'");
    w.add(d6(7), `SELECT u.localDate FROM (${namedOnline3}) u`, 3,
      '单实体采样落点：小时有效样本先按设备+客户端当地日 AVG，再按日值降序取前 5 并保留当地日期；不是 5 台设备或设备均值单行，不足 5 个日值如实给出全部');
    const ifDev = `d.name='D6-接口-01'`;
    const ifJoin = `FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id`;
    w.add(d6(8), `SELECT k.resId ${ifJoin} WHERE ${ifDev} AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifHCInOctetsSpeed>0 GROUP BY k.resId HAVING COUNT(*)>=2`, 1,
      '实体措辞 vs 采样行：「前 10 个端口」是端口实体措辞，按接口去重取前 10 还是按采样行取前 10（同一端口可重复占位）须澄清选取主体；端口实体口径下接收速率统计量隐式须先聚合再排名，ifHCInOctetsSpeed 换算 MB/s 系数须声明，并列按接口 ID 升序次键');

    // D BottomN 方向（009–011）
    w.add(d6(9), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${sw} AND ${lastDay} GROUP BY d.id`, 5,
      'BottomN 隐式统计量：「最低」只给升序方向不给统计量，最新值/窗口均值/窗口最小值口径须还原，参考口径为设备最新采样值升序取前 5；零 CPU 设备升序自然置顶须声明是否纳入，并列按设备 ID 升序次键');
    w.extra(d6(9), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${sw} AND d.name='D6-零CPU-01' AND ${lastDay} GROUP BY d.id HAVING MIN(k.cpuUsage)=0`, 1);
    const yesterdayAllOnline = yesterdayOnline();
    w.add(d6(10), `SELECT u.deviceId FROM (${yesterdayAllOnline}) u ORDER BY u.onlineRate ASC, u.deviceId ASC LIMIT 1`, 1,
      'BottomN 单选还原：固定时段与日粒度指标冲突须澄清；采用当地昨天整日口径时，小时有效样本先按设备+当地日 AVG，再按设备-日值升序取第 1，不做 06:30~14:30 均值');
    w.extra(d6(10), `SELECT u.deviceId FROM (${yesterdayOnline(d6site)}) u WHERE u.onlineRate<60`, 1);
    w.add(d6(11), `SELECT k.resId ${ifJoin} WHERE ${ifDev} AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifHCInOctetsSpeed=0 GROUP BY k.resId`, 2,
      '接口级 BottomN 隐式均值 + 父设备投影：「最小的前 10 个接口」还原为接口级窗口均值升序截取（按接口实体去重，非采样行），接口经 refParentNE 上卷投影宿主设备名 + 接口名；零速率接口升序置顶须声明，并列按接口 ID 升序次键');

    // E 条件频次选取（012–013）
    const stableNames = `d.name IN ('D6-稳定-01','D6-稳定-02','D6-稳定-03')`;
    const stableOnline30 = dailyOnline(30, stableNames);
    w.add(d6(12), `SELECT u.deviceId FROM (${stableOnline30}) u WHERE u.onlineRate>=99 GROUP BY u.deviceId HAVING COUNT(*)>1`, 3,
      '条件频次选主体后属性投影：小时有效样本先按设备+客户端当地日 AVG，再筛选 onlineRate>=99 的设备-日；同一设备同一当地日只计 1 次，以达标设备-日数>1 选设备后投影厂商');
    const jitterOnline30 = dailyOnline(30, "d.name='D6-抖动-01'");
    w.extra(d6(12), `SELECT u.deviceId FROM (${jitterOnline30}) u GROUP BY u.deviceId HAVING COUNT(CASE WHEN u.onlineRate>=99 THEN 1 END)<=1 AND COUNT(*)>0`, 1);
    w.extra(d6(12), `SELECT d.manufacturer FROM ${network} d WHERE d.name IN ('D6-稳定-01','D6-稳定-02') GROUP BY d.manufacturer HAVING COUNT(*)>1`, 1);
    const stableRaw30 = `${online} WHERE ${stableNames} AND ${recent(30)} AND k.onlineRate>=99`;
    w.extra(d6(12), `SELECT 1 WHERE EXISTS (SELECT 1 FROM (SELECT d.id, COUNT(*) AS rawCount, COUNT(DISTINCT ${localDay('k.ts', end - 30 * sql.day, end)}) AS dayCount ${stableRaw30} GROUP BY d.id) u WHERE u.rawCount>u.dayCount)`);
    w.add(d6(13), `SELECT a.CLEARCATEGORY FROM T_CURRENT_ALARM a GROUP BY a.CLEARCATEGORY HAVING COUNT(*)>2`, 2);
    w.extra(d6(13), `SELECT a.CLEARCATEGORY FROM T_CURRENT_ALARM a WHERE a.STREXT13 IN ${site('D6-选取测试站点')} GROUP BY a.CLEARCATEGORY HAVING COUNT(*)>2`, 1);

    // F 选取主体投影（014）
    w.add(d6(14), `SELECT u.deviceId FROM (${dailyOnline(30, "d.name='D6-均值最高-01'")}) u GROUP BY u.deviceId HAVING AVG(u.onlineRate)>=99`, 1,
      '选取后特定属性投影：小时有效样本先按设备+客户端当地日 AVG，再按设备级窗口均值降序 LIMIT 1 选设备并投影版本；version/neOsVersion/nePatchVersion 多字段映射须澄清或声明');
    w.extra(d6(14), `SELECT d.id FROM ${network} d WHERE d.name='D6-均值最高-01' AND d.version!=d.neOsVersion AND d.neOsVersion!=d.nePatchVersion`, 1);
  },

  counterexamples: [
    { questionId: d6(4), checkIndex: 0, sql: `UPDATE ${NET} SET productName='华为-园区交换机-系列B' WHERE name='D6-型号-04'`, sharedFixture: false },
    { questionId: d6(5), checkIndex: 0, sql: anchor => {
      const start = new Date(Date.parse(anchor) - 30 * day).toISOString();
      return `DELETE FROM DeviceOnlineKPI WHERE ts >= '${start}' AND resId IN (SELECT id FROM ${NET} WHERE name IN ('D6-离线-01','D6-离线-02'))`;
    }, sharedFixture: false },
    { questionId: d6(3), checkIndex: 1, sql: `UPDATE DeviceOnlineKPI SET onlineRate=90 WHERE resId=(SELECT id FROM ${NET} WHERE name='D6-峰值最高-01')`, sharedFixture: false },
    { questionId: d6(12), checkIndex: 0, sql: `UPDATE DeviceOnlineKPI SET onlineRate=90 WHERE resId IN (SELECT id FROM ${NET} WHERE name IN ('D6-稳定-01','D6-稳定-02'))`, sharedFixture: false },
    { questionId: d6(13), checkIndex: 1, sql: `DELETE FROM T_CURRENT_ALARM WHERE STREXT13 IN (SELECT SITE_ID FROM V_SITE WHERE NAME='D6-选取测试站点') AND ALARMNAME='SNMP 采集超时'`, sharedFixture: false },
    { questionId: d6(11), checkIndex: 0, sql: `UPDATE NetworkDeviceInterfaceKPI SET ifHCInOctetsSpeed=1000000 WHERE resId IN (SELECT id FROM EnterpriseNetworkLTP WHERE refParentNE=(SELECT id FROM ${NET} WHERE name='D6-接口-01') AND (id LIKE '%-p2' OR id LIKE '%-p3' OR id LIKE '%-p4'))`, sharedFixture: false },
  ],
};