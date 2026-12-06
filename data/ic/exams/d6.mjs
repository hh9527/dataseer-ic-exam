const day = 86400000;
const d6 = n => `D6-${String(n).padStart(3, '0')}`;

const NET = 'EntNetworkElementView';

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

    // 1. 非公司租户下增量新增 D6 专属站点，承载选取/排序口径还原场景与卷专属反例
    const site = builder.addSite('select', {
      TENANT_ID: otherTenantId,
      NAME: 'D6-选取测试站点',
      ALIAS: 'D6-选取测试站点',
    });
    const place = { tenantId: otherTenantId, projectId: site.SITE_ID };
    const swBase = { ...place, classification: 'LSW', typeId: 'Lsw', manufacturer: '华为', unifiedStatus: '0' };

    // 2. 同型号 cohort（productName=华为-园区交换机-系列A）4 台，逐设备日在线率采样差异化，
    //    保障 D6-004 每实体 TOP3 组内排序可区分；base 各异且峰值 <99，避免干扰稳定性人群
    const cohortBase = [90, 91, 92, 93];
    for (let i = 1; i <= 4; i++) {
      const dev = builder.addDevice(NET, `model-0${i}`, {
        ...swBase, name: `D6-型号-0${i}`, productName: '华为-园区交换机-系列A',
      });
      const base = cohortBase[i - 1];
      builder.overrideMetric(dev, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => base + 2 * Math.sin(t / day));
    }

    // 3. 离线设备（unifiedStatus 1/3）但历史 30 天窗口有在线率采样：当前状态 vs 历史采样分离。
    //    窗口内确无采样的零命中诚实由卷专属反例（删除其窗口采样）演示
    const off1 = builder.addDevice(NET, 'offline-01', { ...swBase, name: 'D6-离线-01', unifiedStatus: '1' });
    builder.overrideMetric(off1, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => 88 + 3 * Math.sin(t / day));
    const off2 = builder.addDevice(NET, 'offline-02', { ...swBase, name: 'D6-离线-02', unifiedStatus: '3' });
    builder.overrideMetric(off2, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => 85 + 4 * Math.cos(t / day));

    // 4. 10.136.* 网段多台网络设备日在线率采样交错：网段-01 恒 100 可全局前 3 同设备多行占位
    const segIp = ['10.136.60.1', '10.136.60.2', '10.136.60.3'];
    const segRate = [() => 100, (_id, t) => 97 + 2 * Math.sin(t / day), (_id, t) => 95 + 2 * Math.cos(t / day)];
    for (let i = 1; i <= 3; i++) {
      const dev = builder.addDevice(NET, `segment-0${i}`, {
        ...swBase, name: `D6-网段-0${i}`, ipAddress: segIp[i - 1],
        manufacturer: i === 3 ? '新华三' : '华为',
      });
      builder.overrideMetric(dev, 'DeviceOnlineKPI', 'onlineRate', segRate[i - 1]);
    }

    // 5. 在线率稳定性分层：稳定设备 ≥99 天数多（恒 99.5），抖动设备 ≥99 天数 ≤1（仅 1 个 UTC 日 99.5）。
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

    // 6. argmax 对照：均值最高台（恒 99，峰值 99）与单采样峰值最高台（常态 90、尖峰 100）不同台，
    //    保障 D6-003/014 按平均/按峰值还原可区分；均值最高台版本字段多值
    const meanTop = builder.addDevice(NET, 'mean-top-01', {
      ...swBase, name: 'D6-均值最高-01', version: 'V3.2', neOsVersion: 'V2.8', nePatchVersion: 'SPH003',
    });
    builder.overrideMetric(meanTop, 'DeviceOnlineKPI', 'onlineRate', () => 99);
    const peakTop = builder.addDevice(NET, 'peak-top-01', { ...swBase, name: 'D6-峰值最高-01' });
    const spikeStart = anchorMs - 36 * 3600000;
    builder.overrideMetric(peakTop, 'DeviceOnlineKPI', 'onlineRate', (_id, t) => (
      t >= spikeStart && t < spikeStart + 12 * 3600000 ? 100 : 90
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
    const { network, sw, company, site, window, recent, lastDay, end, day: dayMs, sqlTime } = sql;
    const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
    // 固定时段题（008/010/011）重锚定为昨天 [06:30,14:30) 半开窗，零点锚点稳健
    const yesterdayStart = todayStart - dayMs;
    const yesterdayMorning = yesterdayStart + 6.5 * 3600000;
    const yesterdayAfternoon = yesterdayStart + 14.5 * 3600000;
    const d6site = `d.projectId IN ${site('D6-选取测试站点')}`;
    const online = `FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id`;

    // A 隐式 TOP 依据（001–003）
    w.add(d6(1), `SELECT d.id ${online} WHERE ${company} AND ${recent(7)} GROUP BY d.id`, 5,
      '隐式 TOP 依据：题面只有「TOP5」无统计量无方向词，须还原为设备级窗口均值降序截取并投影设备实体，不得静默选单采样最大或最新值；均值并列按设备 ID 升序次键');
    w.add(d6(2), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${recent(1)} GROUP BY d.id`, 5,
      '方向词不定统计量：「最高」可指单采样峰值 MAX 或设备级窗口均值 AVG，题面未写「平均」，须识别歧义并澄清，参考口径为设备级均值降序，不得见「最高」即取 MAX');
    const argmaxPair = `d.name IN ('D6-均值最高-01','D6-峰值最高-01')`;
    w.add(d6(3), `SELECT d.id ${online} WHERE ${argmaxPair} AND ${recent(30)} GROUP BY d.id HAVING AVG(k.onlineRate)>=99 AND MAX(k.onlineRate)<=99`, 1,
      'argmax 隐式统计量：无数量词「最大的设备」是单选 LIMIT 1（非 OFFSET、非 TopN），「最大」的统计量（单采样极值 vs 设备均值）须还原；均值最高台与峰值最高台不同台，口径决策可区分，单选并列按设备 ID 升序次键');
    w.extra(d6(3), `SELECT d.id ${online} WHERE ${argmaxPair} AND ${recent(30)} GROUP BY d.id HAVING MAX(k.onlineRate)>=100 AND AVG(k.onlineRate)<99`, 1);

    // B 每实体 TOP-N 采样（004–005）
    const cohort = `d.productName='华为-园区交换机-系列A'`;
    const cohortNames = `d.name IN ('D6-型号-01','D6-型号-02','D6-型号-03','D6-型号-04')`;
    w.add(d6(4), `SELECT k.resId ${online} WHERE ${cohortNames} AND ${cohort} AND ${recent(30)} GROUP BY k.resId HAVING COUNT(*)>=3`, 4,
      '每实体 TOP-N 粒度隐式：「每个…TOP3 在线率」还原为逐设备日采样组内降序取前 3（PARTITION BY 设备 ORDER BY onlineRate DESC, ts ASC 取 rn<=3，保留采样时刻），选取主体是采样值不是设备实体；须库内分区排名，输出=设备数×3，不得应用层截断');
    w.extra(d6(4), `SELECT resId FROM (SELECT k.resId, ROW_NUMBER() OVER (PARTITION BY k.resId ORDER BY k.onlineRate DESC, k.ts ASC) rn ${online} WHERE ${cohort} AND ${recent(30)}) WHERE rn<=3`, 12);
    w.add(d6(5), `SELECT k.resId ${online} WHERE d.unifiedStatus IN ('1','3') AND ${d6site} AND ${recent(30)} GROUP BY k.resId HAVING COUNT(*)>=3`, 2,
      '离线人群状态口径：unifiedStatus 离线双码 1/3 作用于设备当前身份，状态谓词不下推到采样行；当前离线不代表历史窗口无采样，TOP3 仍按最近 30 天历史日采样分区取，窗口内确无采样的设备零命中须诚实');

    // C 全局 TOP 实体 vs 采样（006–008）
    const segment = `d.ipAddress LIKE '10.136.%'`;
    w.add(d6(6), `SELECT DISTINCT d.id ${online} WHERE ${segment} AND ${recent(7)}`, 3,
      '量词缺失全局采样选取：题面无「每个」，「{域}的 TOP{N}{指标}」还原为网段人群内全局采样值降序截取（不分区、不去重到设备），选取主体是比率采样值，同一设备可占多行；与逐实体分区（004）、实体级 TopN（001）三分');
    w.extra(d6(6), `SELECT k.resId ${online} WHERE ${segment} AND ${recent(7)} GROUP BY k.resId HAVING COUNT(*)>=3`, 1);
    w.add(d6(7), `SELECT k.ts ${online} WHERE d.name='10.137.171.74' AND d.ipAddress='10.137.171.74' AND ${recent(3)}`, 5,
      '单实体采样落点：alias 与 ipAddress 双条件命中同一台具名设备，「TOP5 在线率」还原为该设备日采样值降序前 5（保留时刻），不是 5 台设备也不是设备均值单行；采样不足 5 如实给出全部');
    const ifDev = `d.name='D6-接口-01'`;
    const ifJoin = `FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id`;
    w.add(d6(8), `SELECT k.resId ${ifJoin} WHERE ${ifDev} AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifHCInOctetsSpeed>0 GROUP BY k.resId HAVING COUNT(*)>=2`, 1,
      '实体措辞 vs 采样行：「前 10 个端口」是端口实体措辞，按接口去重取前 10 还是按采样行取前 10（同一端口可重复占位）须澄清选取主体；端口实体口径下接收速率统计量隐式须先聚合再排名，ifHCInOctetsSpeed 换算 MB/s 系数须声明，并列按接口 ID 升序次键');

    // D BottomN 方向（009–011）
    w.add(d6(9), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${sw} AND ${lastDay} GROUP BY d.id`, 5,
      'BottomN 隐式统计量：「最低」只给升序方向不给统计量，最新值/窗口均值/窗口最小值口径须还原，参考口径为设备最新采样值升序取前 5；零 CPU 设备升序自然置顶须声明是否纳入，并列按设备 ID 升序次键');
    w.extra(d6(9), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${sw} AND d.name='D6-零CPU-01' AND ${lastDay} GROUP BY d.id HAVING MIN(k.cpuUsage)=0`, 1);
    w.add(d6(10), `SELECT d.id ${online} WHERE ${window(yesterdayMorning, yesterdayAfternoon)} GROUP BY d.id ORDER BY AVG(k.onlineRate) ASC, d.id ASC LIMIT 1`, 1,
      'BottomN 单选还原：无数量词「最低的{域}」是 argmin 单选 LIMIT 1（非 BottomN 列表），统计量隐式须还原为设备级窗口均值升序取第 1，方向升序，单选并列按设备 ID 升序次键或如实报并列');
    w.extra(d6(10), `SELECT d.id ${online} WHERE ${d6site} AND ${window(yesterdayMorning, yesterdayAfternoon)} GROUP BY d.id HAVING AVG(k.onlineRate)<60`, 1);
    w.add(d6(11), `SELECT k.resId ${ifJoin} WHERE ${ifDev} AND ${window(yesterdayMorning, yesterdayAfternoon)} AND k.ifHCInOctetsSpeed=0 GROUP BY k.resId`, 2,
      '接口级 BottomN 隐式均值 + 父设备投影：「最小的前 10 个接口」还原为接口级窗口均值升序截取（按接口实体去重，非采样行），接口经 refParentNE 上卷投影宿主设备名 + 接口名；零速率接口升序置顶须声明，并列按接口 ID 升序次键');

    // E 条件频次选取（012–013）
    const stableNames = `d.name IN ('D6-稳定-01','D6-稳定-02','D6-稳定-03')`;
    const qualDays = `COUNT(DISTINCT substr(k.ts,1,10))`;
    w.add(d6(12), `SELECT d.id ${online} WHERE ${stableNames} AND ${recent(30)} AND k.onlineRate>=99 GROUP BY d.id HAVING ${qualDays}>1`, 3,
      '条件频次选主体后属性投影：先 WHERE onlineRate>=99 条件化采样再 GROUP BY 设备 HAVING 达标天数>1 选出设备，落点是厂商属性投影不是设备清单或计数；「超过 1 次」严格大于 1（恰好 1 不计入），厂商去重口径（逐设备厂商行 vs 去重厂商清单）须声明');
    w.extra(d6(12), `SELECT d.id ${online} WHERE d.name='D6-抖动-01' AND ${recent(30)} GROUP BY d.id HAVING COUNT(DISTINCT CASE WHEN k.onlineRate>=99 THEN substr(k.ts,1,10) END)<=1 AND COUNT(*)>0`, 1);
    w.extra(d6(12), `SELECT d.manufacturer FROM ${network} d WHERE d.name IN ('D6-稳定-01','D6-稳定-02') GROUP BY d.manufacturer HAVING COUNT(*)>1`, 1);
    w.add(d6(13), `SELECT a.CLEARCATEGORY FROM T_CURRENT_ALARM a GROUP BY a.CLEARCATEGORY HAVING COUNT(*)>2`, 2);
    w.extra(d6(13), `SELECT a.CLEARCATEGORY FROM T_CURRENT_ALARM a WHERE a.STREXT13 IN ${site('D6-选取测试站点')} GROUP BY a.CLEARCATEGORY HAVING COUNT(*)>2`, 1);

    // F 选取主体投影（014）
    w.add(d6(14), `SELECT d.id ${online} WHERE d.name='D6-均值最高-01' AND ${recent(30)} GROUP BY d.id HAVING AVG(k.onlineRate)>=99`, 1,
      '选取后特定属性投影：先 argmax（设备级均值降序 LIMIT 1）选出设备再投影其软件版本，输出主体是选中设备的属性不是在线率统计量；「设备软件版本」映射 version/neOsVersion/nePatchVersion 多字段须澄清或声明，选取统计量隐式须还原');
    w.extra(d6(14), `SELECT d.id FROM ${network} d WHERE d.name='D6-均值最高-01' AND d.version!=d.neOsVersion AND d.neOsVersion!=d.nePatchVersion`, 1);
  },

  counterexamples: [
    { questionId: d6(4), checkIndex: 0, sql: "UPDATE EntNetworkElementView SET productName='华为-园区交换机-系列B' WHERE name='D6-型号-04'", sharedFixture: false },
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