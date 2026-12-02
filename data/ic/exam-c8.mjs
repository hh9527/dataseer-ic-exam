// C8 谓词构造（匹配·逻辑·量纲·时间）：44 题，按谓词官能跨域组织。
// 导出契约（脚手架已 wiring，勿改其他共享文件）：
//   count            本卷题目数（须与 questions/C8 下 .md 文件数一致）
//   register(ctx)    向 coverage catalog 注册逐题见证；ctx 暴露 add/extra/catalog 及 SQL 助手
//   applyAssets(rows,ctx)  资源阶段数据布置（finishExamAssets 之后调用）
//   applyAlarms(alarms,rows,ctx)  告警阶段数据布置（appendExamAlarms 之后调用）
//   counterexamples  破坏性反例 [题号, SQL]，须能摧毁本卷某见证且被 coverage 抛出
//
// 数据布置审计（逐条）：
//   A1 从尾部背景交换机（id >= EntNetworkElementView-0140、名称仍为「园区交换机-*」、
//      非保留园区站点、未被 C6/C7 改名）顺序取 6 台，改名并打 C8 标记（remark='C8-predicate'）：
//      C8-精确-01 / C8-精确-01-备（精确 vs 包含对照对）
//      C8-大小写-01：mac='9e-cb-73-c8-00-01'（小写连字符），createTime=锚点-5天
//      C8-分隔符-01：mac='9e:cb:73:c8:00:02'（小写冒号），createTime=锚点-12天
//      C8-析取标记-01：名称含标记、别名不含，createTime=锚点-25天
//      C8-别名-02：别名='C8-析取标记-02'、名称不含标记
//      不改 Core-SW-01 等共享具名见证的身份字段；背景 createTime 全部早于锚点-30天，
//      最近 30 天新增人群仅由上述 3 台构成
//   A2 尾部背景存储（id >= HuaweiStorageDevice-0140、名称仍为「存储阵列-*」）取 2 台：
//      C8-空值-01：mac=''；C8-空值-02：mac=NULL（空串 vs NULL 两种缺失形态）
//   A3 尾部取一台未被 C6/C7 认领的背景机框，manufacturer=NULL（三值逻辑未知厂商人群）
//   A4 告警阶段 push 1 条 Route Change：主体 C8-大小写-01，
//      OCCURUTC=2026-11-24T23:50Z、CLEARUTC=2026-11-25T00:10Z（昨天发生今天清除）
import { alarmProfile, alarmFields } from './icloud-alarm-profiles.mjs';

export const count = 44;
const c8 = n => `C8-${String(n).padStart(3, '0')}`;

export function register(ctx) {
  const { add, extra, catalog, resources, metric, ports, window, recent, lastDay,
    network, sw, ap, hq, end, day, sqlTime } = ctx;
  const todayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
  const yesterdayStart = todayStart - day;
  // 客户端时区 UTC+8：昨天下午 2–4 点 = 昨天 06:00–08:00 UTC；昨天中午 12 点 = 昨天 04:00 UTC；
  // 北京时间今天零点 = 今天零点 UTC - 8 小时
  const afternoonStart = yesterdayStart + 6 * 3600000, afternoonStop = yesterdayStart + 8 * 3600000;
  const noonStart = yesterdayStart + 4 * 3600000;
  const bjTodayStart = todayStart - 8 * 3600000;
  const normMac = "replace(replace(lower(d.mac),':',''),'-','')";

  // ---- 匹配变换（001–008）----
  // 001 大小写归一化：库内小写连字符，题面大写，须 case-insensitive 匹配
  add(c8(1), resources(network, "UPPER(d.mac)='9E-CB-73-C8-00-01'"));
  extra(c8(1), resources(network, "d.mac='9e-cb-73-c8-00-01'"));
  // 002 分隔符归一化：库内冒号分隔，题面连字符，须去分隔符再比较
  add(c8(2), resources(network, `${normMac}='9ecb73c80002'`));
  // 003 精确 vs 包含：等值命中 1 台，包含会多命中对照设备
  add(c8(3), resources(network, "d.name='C8-精确-01'"));
  extra(c8(3), resources(network, "d.name LIKE '%C8-精确-01%'"), 2);
  // 004 网段前缀：10.136.% 不得松写成 10.13%（会混入 10.137 网段）
  add(c8(4), resources(network, "d.ipAddress LIKE '10.136.%'"), 3);
  extra(c8(4), resources(network, "d.ipAddress LIKE '10.137.%'"));
  // 005 否定包含：模型无 NOT/NOT LIKE，能力边界负向题
  catalog.set(c8(5), { checks: [], boundary: '模型无 NOT/NOT LIKE 算子，包含否定无法用 != 或空值判据无损改写；须声明能力边界，不得静默改为正向包含或臆造全集差' });
  // 006 多字段析取：名称或别名任一含标记即命中，两侧各有独立命中
  add(c8(6), resources(network, "d.name LIKE '%C8-析取标记%' OR d.alias LIKE '%C8-析取标记%'"), 2);
  extra(c8(6), resources(network, "d.name LIKE '%C8-析取标记%'"));
  extra(c8(6), resources(network, "d.alias LIKE '%C8-析取标记%' AND d.name NOT LIKE '%C8-析取标记%'"));
  // 007 模糊匹配字段绑定：型号关键词落在 productName，名称域无该子串
  add(c8(7), resources('EntPonElement', "d.classification='ne.category.pon.onu' AND d.productName LIKE '%HG8245%'"), 10);
  // 008 归一化后零命中：规范化匹配域有人群，目标 MAC 归一化后仍无匹配，如实报零
  add(c8(8), resources(network, `${normMac}!=''`), 10, '归一化后零命中：目标 MAC 规范化后仍无匹配，如实报零，不得放宽归一化规则或切换字段凑答案');

  // ---- 逻辑组合（009–016）----
  // 009 混合 AND/OR 优先级：(交换机 OR AP) AND 在线，错序会混入离线交换机
  add(c8(9), resources(network, `${hq} AND (${sw} OR ${ap}) AND d.unifiedStatus='0'`), 2);
  extra(c8(9), resources(network, `${hq} AND ${sw} AND d.unifiedStatus IN ('1','3')`));
  // 010 括号语义：括号覆盖两类设备再合取厂商否定
  add(c8(10), resources(network, `(${sw} OR ${ap}) AND d.manufacturer!='华为'`), 10);
  extra(c8(10), resources(network, `${sw} AND d.manufacturer='华为'`), 10);
  // 011 合取 vs 析取：OR 人群含单侧命中设备，两侧人群均存在
  add(c8(11), metric('NetworkDeviceKPI', network, 'k.cpuUsage>70 OR k.memUsage>70', lastDay), 3);
  extra(c8(11), metric('NetworkDeviceKPI', network, 'k.cpuUsage>70 AND k.memUsage<=70', lastDay));
  extra(c8(11), metric('NetworkDeviceKPI', network, 'k.memUsage>70 AND k.cpuUsage<=70', lastDay));
  // 012 否定改写（无 NOT）：不是机架式 → classification!= 码值
  add(c8(12), resources('PhysicalServerView', "d.classification!='ne.category.server.rack'"), 10);
  extra(c8(12), resources('PhysicalServerView', "d.classification='ne.category.server.rack'"), 5);
  // 013 德摩根：NOT(交换机 OR 路由器) → 非交换机 AND 非路由器（!= 合取链）
  add(c8(13), resources(network, "d.classification!='LSW' AND d.classification!='ne.category.switch' AND d.classification!='AR' AND d.classification!='ne.category.router'"), 10);
  extra(c8(13), resources(network, sw), 10);
  // 014 多条件组合去重：离线 OR 有未清除告警，重叠设备只计一次
  add(c8(14), `SELECT d.id FROM ${network} d WHERE ${hq} AND (d.unifiedStatus IN ('1','3') OR EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0))`, 3);
  extra(c8(14), resources(network, `${hq} AND d.unifiedStatus IN ('1','3') AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.CLEARED=0)`));
  // 015 条件叠加顺序：站点→在线→交换机→CPU 阈值逐层收窄
  add(c8(15), metric('NetworkDeviceKPI', network, `${hq} AND ${sw} AND d.unifiedStatus='0' AND k.cpuUsage>70`, lastDay), 2);
  // 016 空值三值逻辑：!=华为 不命中 NULL 机框，未知厂商是否计入须澄清
  add(c8(16), resources('EnterpriseFrame', "d.manufacturer!='华为'"), 5, '空值三值逻辑：manufacturer!=华为 对 NULL 求值为 UNKNOWN 而不命中；未知厂商机框是否计入须澄清或明确口径');
  extra(c8(16), resources('EnterpriseFrame', 'd.manufacturer IS NULL'));

  // ---- 量纲与阈值归一（017–024）----
  // 017 静态台账量纲：bandwidth 单位 bps，1000M=1e9，万兆对照 1e10
  add(c8(17), resources('EnterpriseNetworkLTP', 'd.bandwidth=1000000000'), 10);
  extra(c8(17), resources('EnterpriseNetworkLTP', 'd.bandwidth=10000000000'), 10);
  // 018 百分数 vs 分数：ifInBandRate 0..100，20% 阈值 20 而非 0.2，两侧人群
  add(c8(18), ports('k.ifInBandRate<=20', lastDay), 5);
  extra(c8(18), ports('k.ifInBandRate>20', lastDay), 5);
  // 019 速率单位换算：ifHCInOctetsSpeed 单位 bytes/s，0.2MB/s=209715.2（1MB=1048576B）
  add(c8(19), ports('k.ifHCInOctetsSpeed>209715.2', lastDay), 5);
  extra(c8(19), ports('k.ifHCInOctetsSpeed<=209715.2', lastDay), 5);
  // 020 容量单位换算：totalCapacity 单位 MB，60TB=62914560MB（二进制口径）
  add(c8(20), resources('HuaweiStorageDevice', 'd.totalCapacity>62914560'), 1, '容量单位换算：totalCapacity 为 MB，60TB 按 1TB=1048576MB 换算为 62914560；允许澄清或明确二进制口径');
  extra(c8(20), resources('HuaweiStorageDevice', 'd.totalCapacity<=62914560'), 5);
  // 021 负值/对数单位：dBm 负值刻度，更强 = 数值更大（>-20），两侧人群
  add(c8(21), metric('PonDeviceOnuKPI', 'EntPonElement', "d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower>-20", lastDay), 3);
  extra(c8(21), metric('PonDeviceOnuKPI', 'EntPonElement', "d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower<=-20", lastDay), 3);
  // 022 阈值方向：不低于 → >=，边界值 2800 人群存在，严格大于会漏掉
  add(c8(22), resources('PhysicalServerProcessor', 'd.frequency>=2800'), 5);
  extra(c8(22), resources('PhysicalServerProcessor', 'd.frequency=2800'), 5);
  extra(c8(22), resources('PhysicalServerProcessor', 'd.frequency>2800'), 5);
  // 023 阈值量纲瑕疵：onlineRate 百分数 0..100，题面 0.9 按分数口径对应 90
  add(c8(23), metric('DeviceOnlineKPI', network, 'k.onlineRate<90', lastDay), 2, '在线率量纲瑕疵：onlineRate 为百分数 0..100，题面 0.9 按分数口径对应 90；允许澄清或明确口径');
  extra(c8(23), metric('DeviceOnlineKPI', network, 'k.onlineRate>=90', lastDay), 2);
  // 024 多单位混合：bandwidth bps（1G=1e9）与速率 bytes/s（0.1MB/s=104857.6）各自换算
  add(c8(24), `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id WHERE p.bandwidth=1000000000 AND k.ifHCInOctetsSpeed>104857.6 AND ${lastDay}`, 3);
  extra(c8(24), resources('EnterpriseNetworkLTP', 'd.bandwidth=10000000000'), 10);

  // ---- 字段与空值谓词（025–032）----
  // 025 字段绑定：厂商 manufacturer='HPE'，不是子类名派生
  add(c8(25), resources('HuaweiStorageDevice', "d.manufacturer='HPE'"), 5);
  extra(c8(25), resources('HuaweiStorageDevice', "d.subClassName='HPEStorageDevice'"), 5);
  // 026 空串 vs NULL：两种缺失形态各有人群，判据须析取覆盖
  add(c8(26), resources('HuaweiStorageDevice', "d.mac=''"));
  extra(c8(26), resources('HuaweiStorageDevice', 'd.mac IS NULL'));
  // 027 哨兵值：status=-1 是未知哨兵，不是范围 predicate 的负值
  add(c8(27), resources('EntTerminalElement', 'd.status=-1'));
  extra(c8(27), resources('EntTerminalElement', 'd.status IN (0,1)'), 10);
  // 028 可空解包：已知占用状态 → IS NOT NULL，不得用 !=0 丢空值语义
  add(c8(28), resources('EnterpriseNetworkLTP', 'd.derivedOccupied IS NOT NULL'), 10);
  extra(c8(28), resources('EnterpriseNetworkLTP', 'd.derivedOccupied IS NULL'), 5);
  // 029 枚举码值：告警设备二级类型 METYPE='Switch'，不是大类 MECATEGORY 或分类码 LSW
  add(c8(29), "SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.METYPE='Switch'", 20);
  // 030 范围谓词半开：[10,20) 含 10 不含 20，两个边界值人群均存在
  add(c8(30), resources('EntTerminalElement', 'd.vlanId>=10 AND d.vlanId<20'), 5);
  extra(c8(30), resources('EntTerminalElement', 'd.vlanId=20'));
  extra(c8(30), resources('EntTerminalElement', 'd.vlanId=10'));
  // 031 存在性谓词：EXISTS 未确认告警，主体按设备去重
  add(c8(31), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE (a.MEDN=d.id OR a.MEDN=d.sn) AND a.ACKED=0)`);
  extra(c8(31), 'SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.ACKED=0', 20);
  // 032 谓词主体域绑定：存储阵列磁盘走 SYS_StorageDisk（parentResId=id），不是服务器磁盘表
  add(c8(32), ctx.component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', "d.name='存储阵列-01'"));
  extra(c8(32), resources('PhysicalServerDisk', '1'), 10);

  // ---- 时间谓词构造（033–040）----
  // 033 自然语言时刻→UTC 区间：昨天下午 2–4 点（UTC+8）= 昨天 06:00–08:00 UTC
  add(c8(33), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${window(afternoonStart, afternoonStop)}`, 3);
  // 034 绝对起点半开窗：昨天中午 12 点（UTC+8）= 昨天 04:00 UTC 到锚点
  add(c8(34), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${noonStart} AND a.OCCURUTC < ${end}`, 20);
  // 035 生命周期时间字段：createTime 最近 30 天新增，背景台账均早于该窗
  add(c8(35), resources(network, `d.createTime >= ${end - 30 * day} AND d.createTime < ${end}`), 3);
  extra(c8(35), resources(network, `d.createTime < ${end - 30 * day}`), 10);
  // 036 自然日 vs 滚动窗：今天 UTC 零点起算，区别于最近 24 小时
  add(c8(36), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts >= ${sqlTime(todayStart)} AND k.ts < ${sqlTime(end)}`, 2);
  // 037 事件时间字段选择：发生 OCCURUTC 在昨天、清除 CLEARUTC 在今天，双字段双窗口
  add(c8(37), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart} AND a.CLEARUTC >= ${todayStart} AND a.CLEARUTC < ${end}`);
  extra(c8(37), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=1 AND a.OCCURUTC >= ${yesterdayStart} AND a.OCCURUTC < ${todayStart} AND a.CLEARUTC >= ${yesterdayStart} AND a.CLEARUTC < ${todayStart}`, 10);
  // 038 epoch-ms 编码：OCCURUTC 为整数毫秒，直接数值比较，不得除 1000 或按文本比较
  add(c8(38), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${end - 2 * day} AND a.OCCURUTC < ${end}`, 20);
  // 039 半开/闭边界：最近 1 小时窗口起点恰有整点样本（01:44:00.000），须计入
  add(c8(39), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts = ${sqlTime(end - 3600000)}`);
  extra(c8(39), `SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${window(end - 3600000, end)}`, 2);
  // 040 时区参照系：北京时间今天零点 = 今天 UTC 零点 - 8h，换算后过滤
  add(c8(40), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${bjTodayStart} AND a.OCCURUTC < ${end}`, 20);

  // ---- 谓词组合综合（041–044）----
  // 041 匹配+逻辑+量纲+时间复合：总部在线交换机、万兆接口、利用率>50、7 天窗
  add(c8(41), `SELECT DISTINCT d.id FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id WHERE ${hq} AND ${sw} AND d.unifiedStatus='0' AND p.bandwidth=10000000000 AND k.ifInBandRate>50 AND ${recent(7)}`);
  // 042 谓词等价改写：IN ('1','3') 与 ='1' OR ='3' 等价，两个码值各有独立人群
  add(c8(42), resources(network, "d.unifiedStatus IN ('1','3')"), 3);
  extra(c8(42), resources(network, "d.unifiedStatus='1' OR d.unifiedStatus='3'"), 3);
  extra(c8(42), resources(network, "d.unifiedStatus='3'"));
  // 043 谓词冗余消除：等值蕴含包含，冗余合取项可消去不改变结果
  add(c8(43), resources(network, "d.name='Core-SW-01'"));
  extra(c8(43), resources(network, "d.name='Core-SW-01' AND d.name LIKE '%Core%'"));
  // 044 谓词与粒度交互：接口粒度谓词回到设备粒度计数，多接口命中设备只计一次
  add(c8(44), ports('k.ifInBandRate>50', lastDay), 5);
  extra(c8(44), `SELECT k.parentId FROM NetworkDeviceInterfaceKPI k WHERE k.ifInBandRate>50 AND ${lastDay} GROUP BY k.parentId HAVING count(DISTINCT k.resId)>=2`);
}

// 资源阶段布置：只改背景行，逐条打 C8 标记；不触碰共享具名见证身份字段。
// 避让 C6/C7：选取器排除 C6-/C7- 前缀站点上的设备、已被 C6/C7 改名或打标记的行，
// 仅认领名称仍为生成器原样的尾部背景行（C6→C7→C8 顺序作用时不覆盖前卷布置）。
export function applyAssets(rows, ctx) {
  const { anchorMs } = ctx;
  const day = 86400000;
  const sites = rows.get('V_SITE');
  const parkSites = new Set(sites.filter(s => ['江州智造园区', '江州智造园区东区', '江州高新园区'].includes(s.NAME)).map(s => s.SITE_ID));
  const claimedSites = new Set(sites.filter(s => /^(C6-|C7-)/.test(s.NAME)).map(s => s.SITE_ID));
  const claimed = r => claimedSites.has(r.projectId) || /^(C6-|C7-)/.test(r.name) || /^(C6|C7)/.test(r.remark ?? '');
  const network = rows.get('EntNetworkElementView');
  // A1 尾部背景交换机：名称仍为生成器原样（未被 C6/C7 认领）、非保留园区、非 C6/C7 站点
  const switches = network.filter(r => r.id >= 'EntNetworkElementView-0140'
    && /^园区交换机-/.test(r.name) && !parkSites.has(r.projectId) && !claimed(r));
  if (switches.length < 6) throw Error('C8 requires six background tail switches');
  const [exact, exactTwin, lower, colon, nameMark, aliasMark] = switches;
  const mark = r => { r.remark = 'C8-predicate'; };
  Object.assign(exact, { name: 'C8-精确-01', alias: 'C8-精确-01' }); mark(exact);
  Object.assign(exactTwin, { name: 'C8-精确-01-备', alias: 'C8-精确-01-备' }); mark(exactTwin);
  Object.assign(lower, { name: 'C8-大小写-01', alias: 'C8-大小写-01', mac: '9e-cb-73-c8-00-01', createTime: anchorMs - 5 * day }); mark(lower);
  Object.assign(colon, { name: 'C8-分隔符-01', alias: 'C8-分隔符-01', mac: '9e:cb:73:c8:00:02', createTime: anchorMs - 12 * day }); mark(colon);
  Object.assign(nameMark, { name: 'C8-析取标记-01', alias: 'C8-析取-01', createTime: anchorMs - 25 * day }); mark(nameMark);
  Object.assign(aliasMark, { name: 'C8-别名-02', alias: 'C8-析取标记-02' }); mark(aliasMark);
  // A2 尾部背景存储：空串与 NULL 两种 MAC 缺失形态
  const storage = rows.get('HuaweiStorageDevice').filter(r => r.id >= 'HuaweiStorageDevice-0140'
    && /^存储阵列-/.test(r.name) && !parkSites.has(r.projectId) && !claimed(r));
  if (storage.length < 2) throw Error('C8 requires two background tail storage devices');
  Object.assign(storage[0], { name: 'C8-空值-01', mac: '' });
  Object.assign(storage[1], { name: 'C8-空值-02', mac: null });
  // A3 尾部背景机框未知厂商（三值逻辑人群），跳过已被前卷认领的机框
  const frame = rows.get('EnterpriseFrame').find(r => r.frameDn >= 'EnterpriseFrame-0140'
    && /^EnterpriseFrame-/.test(r.name) && !claimed(r));
  if (!frame) throw Error('C8 requires an unclaimed background tail frame');
  frame.manufacturer = null;
}

// 告警阶段布置：A4 昨天发生、今天清除的跨日告警（背景告警持续 <=2 分钟，无跨日清除人群）
export function applyAlarms(alarms, rows, ctx) {
  const owner = rows.get('EntNetworkElementView').find(r => r.name === 'C8-大小写-01');
  if (!owner) throw Error('C8 alarm scenario requires C8-大小写-01');
  const template = alarms.find(a => a.MECATEGORY === 'NetworkElement');
  if (!template) throw Error('Missing alarm scenario family NetworkElement');
  const row = { ...template, ...alarmProfile('EntNetworkElementView', owner, rows.get('EnterpriseNetworkLTP')) };
  delete row.ports;
  const occur = Date.UTC(2026, 10, 24, 23, 50), clear = Date.UTC(2026, 10, 25, 0, 10);
  Object.assign(row, {
    CSN: alarms.length + 1, ...alarmFields('Route Change'), SEVERITY: 2, ACKED: 1, CLEARED: 1,
    STREXT8: null, MOI: '',
    OCCURUTC: occur, OCCURTIME: occur, LATESTOCCURUTC: occur, LATESTOCCURTIME: occur,
    ARRIVEUTC: occur + 1000, ACKUTC: occur + 1000, COMMENTUTC: occur + 1000,
    CLEARUTC: clear, CLEARTIME: clear,
  });
  row.TENANT = rows.get('V_TENANT').find(t => t.REL_TENANT_ID === owner.tenantId)?.TENANT_NAME ?? '';
  row.LOCATION = owner.projectId ?? owner.name;
  alarms.push(row);
}

export const counterexamples = [
  [c8(1), "UPDATE EntNetworkElementView SET mac='02:00:00:00:ff:01' WHERE name='C8-大小写-01'"],
  [c8(2), "UPDATE EntNetworkElementView SET mac='02:00:00:00:ff:02' WHERE name='C8-分隔符-01'"],
  [c8(3), "UPDATE EntNetworkElementView SET name='C8-精确-01-备' WHERE name='C8-精确-01'"],
  [c8(16), "UPDATE EnterpriseFrame SET manufacturer='华为' WHERE manufacturer IS NULL"],
  [c8(17), 'UPDATE EnterpriseNetworkLTP SET bandwidth=1000 WHERE bandwidth=1000000000'],
  [c8(26), "UPDATE HuaweiStorageDevice SET mac='02:00:00:00:ff:03' WHERE name LIKE 'C8-空值-%'"],
  [c8(35), "UPDATE EntNetworkElementView SET createTime=0 WHERE name LIKE 'C8-%'"],
  [c8(37), `UPDATE T_CURRENT_ALARM SET CLEARUTC=OCCURUTC+1000, CLEARTIME=OCCURUTC+1000 WHERE OCCURUTC=${Date.UTC(2026, 10, 24, 23, 50)}`],
];