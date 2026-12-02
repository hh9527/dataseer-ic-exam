// C6 聚合与分布语义 —— 计数/分组/分布的语义完整性，按能力官能跨域组织（C1–C5 按域组织）。
// 导出契约（脚手架已 wiring，勿改其他共享文件）：
//   count            本卷题目数（须与 questions/C6 下 .md 文件数一致）
//   register(ctx)    向 coverage catalog 注册逐题见证；ctx 暴露 add/extra/catalog 及 SQL 助手
//   applyAssets(rows,ctx)  资源阶段数据布置（finishExamAssets 之后调用）
//   applyAlarms(alarms,rows,ctx)  告警阶段数据布置（appendExamAlarms 之后调用）
//   counterexamples  破坏性反例 [题号, SQL]，须能摧毁本卷某见证且被 coverage 抛出
//
// 数据布置审计清单（applyAssets，全部使用 C6- 前缀或公司租户背景行，不改共享具名见证身份字段）：
//   公司租户网络设备仅约 15 台，总部背景交换机仅 2 台，须保留 1 台总部在线（C1/C8 共享见证），
//   故迁出 1 台总部背景 + 4 台非总部背景；动态按租户/站点/分类/具名排除选取，每台背景行复用多个考点：
//   A1 新增 6 个公司租户站点：C6-空载站点（零设备）、C6-单一厂商站点（2 台华为）、
//      C6-排名站点（华为/新华三各 1 台，制造并列）、C6-高载站点（1 台高 CPU 档设备）、
//      C6-同名站点 ×2（同名不同 SITE_ID，零设备，支撑分组键名称 vs ID）
//   A2 两台非总部背景交换机迁 C6-单一厂商站点（改名 C6-单厂商-01/02，华为）；
//      single01 兼稀有 UPS 类（classification/typeId 同步），single02 兼 LSW 短码与同名设备
//   A3 一台总部背景 + 一台非总部背景迁 C6-排名站点（改名 C6-排名-01/02，华为/新华三各 1）；
//      rank01 兼未知档 null，rank02 兼稀有打印机类
//   A4 非总部背景下标 %3===0 高 CPU 档交换机迁 C6-高载站点（改名 C6-高载-01），
//      站点均值领先而总部 Core-SW-01 峰值领先，支撑极值组 vs 均值组
//   A5 保留一台总部背景交换机在线，classification 置 LSW 短码（typeId 保持 Lsw），
//      保证总部在线>=3 与总部交换机/AP 在线>=3
//   A6 非总部背景 AP 与 C6-单厂商-02 同名 'C6-同名设备'（不同 id/sn），AP 兼未注册档 '4'；
//      支撑去重键名称 vs ID
//   A7 园区三台背景设备厂商置 华为/新华三/华为，东区路由器兼告警档 '2'，
//      保证园区在线厂商基数=2 且不含思科（思科在总部 AP）
//   A8 FCSwitchDevice[1].manufacturer 置 ''（非空字段，空串作为未知档），支撑空值基数口径瑕疵题
//   A9 具名 OLT 下 ONU 型号多样性不足时补一台 HG8145V5，支撑子类枚举 vs 型号推断
//   A10 公司背景服务器一台 classification 置 ne.category.server.switch，支撑跨域交换机层级对齐
//   A11 零已用容量存储（分布式存储零使用，站点已在总部）归公司租户，支撑 SUM vs COUNT 零值行
//   状态五档来源：在线=总部/园区多台，离线=具名 AP/AC/Acc，告警='2' 东区路由器，
//      未注册='4' 非总部背景 AP，未知=null C6-排名-01
//   双编码来源：生成器恒取 wires[0]（ne.category.*），短码 LSW 由 A2/A5 显式布置（typeId 保持 Lsw）
// 告警布置审计清单（applyAlarms，字段与 alarmProfile 重算一致）：
//   B1 园区两台路由器各补 1 条未清除 '管理通道不可达'（severity=2, acked=1），
//      保证公司未清除告警覆盖 3 个站点（总部/智造园区/东区）
//   B2 总部补 Core-SW-01 '配置保存失败' 与总部保留 LSW 交换机 '设备温度过高'（最近 24 小时），
//      保证三级粒度题设备去重≥3、级别档≥3
import { alarmProfile, alarmFields } from './icloud-alarm-profiles.mjs';

export const count = 37;
const c6 = n => `C6-${String(n).padStart(3, '0')}`;
const COMPANY_NAME = '江州市澄川精密制造有限公司';
const tenant = `(SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='${COMPANY_NAME}')`;
const site = name => `(SELECT SITE_ID FROM V_SITE WHERE NAME='${name}')`;
const day = 86400000;

export function register(ctx) {
  const { add, extra, resources, alarm, network, sw, hq, company, end, alarmWindow } = ctx;
  const a7 = `a.OCCURUTC >= ${end - 7 * day} AND a.OCCURUTC < ${end}`;
  const a24 = alarmWindow;
  const csite = name => `d.projectId IN ${site(name)}`;
  const companySites = `SELECT s.SITE_ID FROM V_SITE s WHERE s.TENANT_ID IN ${tenant}`;
  const zeroSites = `SELECT s.SITE_ID FROM V_SITE s LEFT JOIN ${network} d ON d.projectId=s.SITE_ID WHERE s.TENANT_ID IN ${tenant} AND d.id IS NULL`;
  const deviceSites = `SELECT d.projectId FROM ${network} d WHERE ${company} GROUP BY d.projectId`;
  const alarmDevice = `FROM T_CURRENT_ALARM a JOIN ${network} d ON (a.MEDN=d.id OR a.MEDN=d.sn)`;

  // ---- 基数与去重语义（001–008）----
  // 001 属性值基数：厂商有几个（COUNT DISTINCT manufacturer，不是设备台数）
  add(c6(1), `SELECT d.manufacturer FROM ${network} d WHERE ${hq} GROUP BY d.manufacturer`, 3);
  extra(c6(1), resources(network, hq), 6);
  extra(c6(1), `SELECT d.manufacturer FROM ${network} d WHERE ${hq} GROUP BY d.manufacturer HAVING count(*)>1`, 2);
  // 002 基数 vs 实体计数辨析：交换机厂商数与交换机台数两个答案
  add(c6(2), resources(network, `${hq} AND ${sw}`), 3);
  extra(c6(2), `SELECT d.manufacturer FROM ${network} d WHERE ${hq} AND ${sw} GROUP BY d.manufacturer`, 2);
  extra(c6(2), `SELECT d.manufacturer FROM ${network} d WHERE ${hq} AND ${sw} GROUP BY d.manufacturer HAVING count(*)>1`, 1);
  // 003 范围过滤下的基数：园区在线厂商基数收缩，思科只在总部
  add(c6(3), `SELECT d.manufacturer FROM ${network} d WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME LIKE '江州智造园区%') AND d.unifiedStatus='0' GROUP BY d.manufacturer`, 2);
  extra(c6(3), resources(network, `${hq} AND d.manufacturer='思科'`), 1);
  // 004 跨族合并属性基数：三域厂商并集去重，华为跨域共享使并集小于各域之和
  const unionVendors = `SELECT d.manufacturer FROM ${network} d WHERE ${company} UNION ALL SELECT d.manufacturer FROM PhysicalServerView d WHERE ${company} UNION ALL SELECT d.manufacturer FROM HuaweiStorageDevice d WHERE ${company}`;
  add(c6(4), `SELECT manufacturer FROM (${unionVendors}) GROUP BY manufacturer`, 4);
  extra(c6(4), `SELECT manufacturer FROM (${unionVendors}) WHERE manufacturer='华为' GROUP BY manufacturer`, 1);
  // 005 空值/未知计入基数口径：空串厂商是否算一档须声明（requires-interpretation）
  add(c6(5), resources('FCSwitchDevice', "d.manufacturer=''"), 1, '厂商空串记录存在；COUNT(DISTINCT manufacturer) 计入空串而忽略 NULL，须声明空值是否算一档，不得静默剔除');
  extra(c6(5), "SELECT manufacturer FROM FCSwitchDevice WHERE manufacturer!='' GROUP BY manufacturer", 2);
  // 006 多属性组合基数：厂商×站点组合数
  add(c6(6), `SELECT d.manufacturer, d.projectId FROM ${network} d WHERE ${company} GROUP BY d.manufacturer, d.projectId`, 6);
  // 007 基数阈值：厂商数>2 的站点（HAVING COUNT DISTINCT），两侧人群
  add(c6(7), `SELECT d.projectId FROM ${network} d WHERE ${hq} GROUP BY d.projectId HAVING COUNT(DISTINCT d.manufacturer)>2`, 1);
  extra(c6(7), `SELECT d.projectId FROM ${network} d WHERE ${csite('C6-单一厂商站点')} GROUP BY d.projectId HAVING COUNT(DISTINCT d.manufacturer)=1`, 1);
  extra(c6(7), resources(network, csite('C6-单一厂商站点')), 2);
  // 008 去重键选择（名称 vs ID）：同名两台设备，按名称去重得 1，按实体得 2
  add(c6(8), resources(network, `${company} AND d.name='C6-同名设备'`), 2);
  extra(c6(8), `SELECT DISTINCT d.id FROM ${network} d WHERE ${company} AND d.name='C6-同名设备'`, 2);

  // ---- 分布完整性与连接语义（009–016）----
  // 009 外连接保留零计数组：站点分布须含 C6-空载站点
  add(c6(9), `SELECT s.SITE_ID FROM V_SITE s LEFT JOIN ${network} d ON d.projectId=s.SITE_ID WHERE s.TENANT_ID IN ${tenant} AND s.NAME='C6-空载站点' AND d.id IS NULL`, 1);
  extra(c6(9), deviceSites, 3);
  // 010 内连接丢零组负向辨析：站点总数 vs 有设备站点数
  add(c6(10), companySites, 8);
  extra(c6(10), deviceSites, 6);
  extra(c6(10), zeroSites, 3);
  // 011 零计数组 vs 零命中实体：空载站点设备数如实报零
  add(c6(11), `SELECT s.SITE_ID FROM V_SITE s WHERE s.NAME='C6-空载站点' AND s.TENANT_ID IN ${tenant}`, 1);
  extra(c6(11), `SELECT s.SITE_ID FROM V_SITE s LEFT JOIN ${network} d ON d.projectId=s.SITE_ID WHERE s.NAME='C6-空载站点' AND d.id IS NULL`, 1);
  // 012 分布合计守恒：类别分布合计=设备总数，双编码须归一后守恒
  add(c6(12), resources(network, company), 15);
  extra(c6(12), `SELECT d.classification FROM ${network} d WHERE ${company} GROUP BY d.classification`, 5);
  extra(c6(12), resources(network, `${company} AND d.classification='LSW'`), 2);
  extra(c6(12), resources(network, `${company} AND d.classification='ne.category.switch'`), 5);
  // 013 占比分母含零组口径：零设备站点占比分母为全部公司站点
  add(c6(13), zeroSites, 3);
  extra(c6(13), companySites, 8);
  // 014 多维交叉分布：站点×设备类别（typeId 规范类）
  add(c6(14), `SELECT d.projectId, d.typeId FROM ${network} d WHERE ${company} GROUP BY d.projectId, d.typeId`, 8);
  // 015 「其他」归并桶：稀有类别归并，主类仍在
  add(c6(15), resources(network, `${company} AND d.classification IN ('ne.category.printer','ne.category.ups','ne.category.lb','ne.category.unknown')`), 2);
  extra(c6(15), `SELECT d.typeId FROM ${network} d WHERE ${company} AND d.typeId IN ('Lsw','Router','Firewall','Wac','Ap') GROUP BY d.typeId`, 3);
  // 016 分组键身份（名称 vs ID）：同名站点按名称分组合并、按 SITE_ID 分组分开
  add(c6(16), `SELECT s.NAME FROM V_SITE s WHERE s.TENANT_ID IN ${tenant} GROUP BY s.NAME HAVING count(*)>1`, 1);
  extra(c6(16), companySites, 8);

  // ---- 分类层级语义（017–023）----
  // 017 二级分类 METYPE 分布
  add(c6(17), `SELECT a.METYPE FROM T_CURRENT_ALARM a WHERE ${a7} GROUP BY a.METYPE`, 6);
  // 018 大类 vs 二级层级辨析：交换机告警按 METYPE='Switch'，不是 MECATEGORY='NetworkElement'
  add(c6(18), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.METYPE='Switch' AND ${a7}`, 5);
  extra(c6(18), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.MECATEGORY='NetworkElement' AND a.METYPE<>'Switch' AND ${a7}`, 5);
  // 019 层级 rollup 一致性：二级合计=大类合计
  add(c6(19), `SELECT a.METYPE FROM T_CURRENT_ALARM a WHERE a.MECATEGORY='NetworkElement' AND ${a7} GROUP BY a.METYPE`, 3);
  extra(c6(19), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.MECATEGORY='NetworkElement' AND ${a7}`, 20);
  // 020 多级嵌套计数：站点→设备→告警，经设备关系回站点
  add(c6(20), `SELECT d.projectId ${alarmDevice} WHERE ${company} AND ${a7} GROUP BY d.projectId`, 3);
  // 021 子类枚举 vs 名称推断：ONU 按 classification，不按型号名推断
  const namedOnus = `FROM EntPonElement o JOIN EntPonElement u ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND u.classification='ne.category.pon.onu'`;
  add(c6(21), `SELECT u.id ${namedOnus}`, 3);
  extra(c6(21), `SELECT u.productName ${namedOnus} GROUP BY u.productName`, 2);
  // 022 层级缺失档处理：协作设备无二级分类，须声明口径（requires-interpretation）
  add(c6(22), resources('EntCollaborationElement', '1'), 5, '协作设备只有大类 Collaboration、无二级分类；分布中须声明缺失档处理口径（单列一档或排除），不得丢弃或臆造二级类');
  extra(c6(22), "SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.MECATEGORY='CollaborationElement'", 1);
  extra(c6(22), `SELECT a.METYPE FROM T_CURRENT_ALARM a WHERE a.MECATEGORY='NetworkElement' AND ${a7} GROUP BY a.METYPE`, 3);
  // 023 跨域分类层级对齐：园区交换机+FC 交换机+服务器交换机三个域的「交换机」
  add(c6(23), resources(network, `${company} AND ${sw}`), 5);
  extra(c6(23), resources('FCSwitchDevice', company), 3);
  extra(c6(23), resources('PhysicalServerView', `${company} AND d.classification='ne.category.server.switch'`), 1);

  // ---- 聚合函数与粒度语义（024–030）----
  // 024 计数粒度三级：告警条目/设备实体/级别档值
  add(c6(24), alarm(network, hq, a24), 10);
  extra(c6(24), `SELECT DISTINCT d.id ${alarmDevice} WHERE ${hq} AND ${a24}`, 3);
  extra(c6(24), `SELECT a.SEVERITY ${alarmDevice} WHERE ${hq} AND ${a24} GROUP BY a.SEVERITY`, 3);
  // 025 SUM vs COUNT：已用容量求和与「已用>0 台数」，零值行计入 COUNT 不贡献 SUM
  add(c6(25), resources('HuaweiStorageDevice', `${company} AND d.deviceType='storage' AND d.usedCapacity=0`), 1);
  extra(c6(25), resources('HuaweiStorageDevice', `${company} AND d.deviceType='storage' AND d.usedCapacity>0`), 3);
  extra(c6(25), resources('HuaweiStorageDevice', `${company} AND d.deviceType='storage'`), 4);
  // 026 条件聚合：SUM CASE 状态五档分桶，每档都有人群
  add(c6(26), resources(network, `${company} AND d.unifiedStatus='0'`), 5);
  extra(c6(26), resources(network, `${company} AND d.unifiedStatus='2'`), 1);
  extra(c6(26), resources(network, `${company} AND d.unifiedStatus='4'`), 1);
  extra(c6(26), resources(network, `${company} AND d.unifiedStatus IS NULL`), 1);
  extra(c6(26), resources(network, `${company} AND d.unifiedStatus IN ('1','3')`), 1);
  // 027 AVG 分母缺样口径：实际样本数不足满窗，分母按实际样本（最近 7 天满窗 168）
  add(c6(27), `SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.recent(7)}`, 5);
  extra(c6(27), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.recent(7)} GROUP BY k.resId HAVING count(*)<168`, 1);
  // 028 聚合下推位置：先过滤再平均 vs 先平均再 HAVING，两侧人群（最近 7 天含事件尖峰）
  add(c6(28), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.recent(7)} GROUP BY d.id HAVING AVG(k.cpuUsage)>60`, 1);
  extra(c6(28), `SELECT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.recent(7)} GROUP BY d.id HAVING MAX(k.cpuUsage)>60 AND AVG(k.cpuUsage)<=60`, 1);
  // 029 复合键去重计数：单板按（设备,槽位）复合身份去重
  add(c6(29), `SELECT DISTINCT k.parentId, k.resId FROM NetworkDeviceBoardKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ctx.lastDay}`, 3);
  extra(c6(29), `SELECT k.resId FROM NetworkDeviceBoardKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ctx.lastDay}`, 20);
  // 030 单度量约束下多聚合拆分：台数与平均 CPU 须拆两次查询
  add(c6(30), deviceSites, 3);
  extra(c6(30), `SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.lastDay}`, 50);

  // ---- 分组排名与极值（031–036）----
  // 031 分组计数 TopN：离线设备数站点排名
  add(c6(31), `SELECT d.projectId FROM ${network} d WHERE d.unifiedStatus IN ('1','3') GROUP BY d.projectId`, 3);
  extra(c6(31), resources(network, "d.unifiedStatus IN ('1','3')"), 5);
  // 032 并列组次键：C6-排名站点两厂商各 1 台，并列须声明次键
  add(c6(32), `SELECT d.manufacturer FROM ${network} d WHERE ${csite('C6-排名站点')} GROUP BY d.manufacturer HAVING count(*)=1`, 2);
  // 033 极值组 vs 均值组：均值最高站点（C6-高载站点）与峰值最高站点（总部 Core-SW-01）不同
  add(c6(33), `SELECT d.projectId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND ${ctx.lastDay} GROUP BY d.projectId HAVING AVG(k.cpuUsage)>60`, 1);
  extra(c6(33), `SELECT d.projectId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${ctx.lastDay} GROUP BY d.projectId HAVING MAX(k.cpuUsage)>85`, 1);
  // 034 分组升序/降序：设备数末位站点升序，零计数组排最前
  add(c6(34), zeroSites, 3);
  extra(c6(34), companySites, 8);
  // 035 分组占比排名：未清除告警站点占比，分母为公司总量
  add(c6(35), `SELECT a.CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=0 AND a.TENANTID IN ${tenant} AND ${a7}`, 10);
  extra(c6(35), `SELECT a.STREXT13 FROM T_CURRENT_ALARM a WHERE a.TENANTID IN ${tenant} AND ${a7} GROUP BY a.STREXT13`, 3);
  // 036 全量分组上排名防截断：完整排名组数=全部公司站点数（含零组）
  add(c6(36), companySites, 9);
  extra(c6(36), zeroSites, 3);
  // 037 由 C1 退役重生：租户 grain 实体计数（区别于设备 grain）
  add(c6(37), 'SELECT * FROM V_TENANT', 20);
}

export function applyAssets(rows, ctx) {
  const { exam, anchorMs } = ctx;
  const sites = rows.get('V_SITE');
  const net = rows.get('EntNetworkElementView');
  const companyTenant = exam.hq.TENANT_ID;
  const parkSiteIds = new Set(sites.filter(s => ['江州智造园区', '江州智造园区东区'].includes(s.NAME)).map(s => s.SITE_ID));

  // A1 新增 C6 站点（公司租户，在线类型，CREATE_TIME 为锚点前 120 天）
  const template = sites.find(s => s.TENANT_ID === companyTenant);
  const newSites = {};
  for (const [key, name] of [['empty', 'C6-空载站点'], ['single', 'C6-单一厂商站点'], ['rank', 'C6-排名站点'], ['hot', 'C6-高载站点'], ['twinA', 'C6-同名站点'], ['twinB', 'C6-同名站点']]) {
    const row = { ...template, SITE_ID: `C6-SITE-${key.toUpperCase()}`, NAME: name, ALIAS: name, REF_PARENT_SUBNET: null, CREATE_TIME: anchorMs - 120 * day };
    sites.push(row);
    newSites[key] = row;
  }

  // 公司租户网络设备仅约 15 台（租户分层 60% 由 6 个租户分担），总部背景交换机仅 2 台，
  // 须保留 1 台在总部在线（C1-002/005、C8-009 共享见证），故迁出 1 台总部背景 + 4 台非总部背景。
  // 动态选取背景行（按租户/站点/分类/具名排除），避免硬编码名称随种子漂移。
  const namedIds = new Set([exam.core, exam.access, exam.ipSwitch, exam.controller, exam.ap].map(r => r.id));
  const isSwitch = r => ['LSW', 'ne.category.switch'].includes(r.classification);
  const isBackground = r => r.tenantId === companyTenant && !namedIds.has(r.id) && !parkSiteIds.has(r.projectId);
  // 总部背景交换机仅 2 台，保留 1 台在线（C1/C8 共享见证），另 1 台迁排名站点；
  // 高载站点与其余站点复用非总部背景交换机（高载取高 CPU 档，下标 %3===0）。
  const hqSwitches = net.filter(r => isBackground(r) && r.projectId === exam.hq.SITE_ID && isSwitch(r));
  if (hqSwitches.length < 2) throw Error('C6 requires two headquarters background switches');
  const keepHq = hqSwitches.find(r => net.indexOf(r) % 3 === 0) ?? hqSwitches[0];
  const rank01 = hqSwitches.find(r => r !== keepHq);
  const freeSwitches = net.filter(r => isBackground(r) && r.projectId !== exam.hq.SITE_ID && isSwitch(r));
  if (freeSwitches.length < 4) throw Error('C6 requires four non-headquarters background switches');
  const hot = freeSwitches.find(r => net.indexOf(r) % 3 === 0);
  if (!hot) throw Error('C6 hot-site device must be a high CPU tier index');
  const [rank02, single01, single02] = freeSwitches.filter(r => r !== hot);
  const twinAp = net.find(r => isBackground(r) && r.projectId !== exam.hq.SITE_ID && ['AP', 'ne.category.fatap'].includes(r.classification));
  if (!rank01 || !twinAp) throw Error('C6 background selection failed');
  if (keepHq.projectId !== exam.hq.SITE_ID) throw Error('C6 keepHq device must stay in headquarters');
  const moveTo = (r, s, name, manufacturer) => {
    r.projectId = s.SITE_ID;
    r.refParentSubnet = s.SITE_ID;
    r.name = name;
    r.alias = name;
    if (manufacturer) r.manufacturer = manufacturer;
  };

  // A2 单一厂商站点：两台华为（single01 兼稀有 UPS 类，single02 兼 LSW 短码）
  moveTo(single01, newSites.single, 'C6-单厂商-01', '华为');
  Object.assign(single01, { classification: 'ne.category.ups', typeId: 'Ups', productName: '华为-UPS电源-系列A' });
  moveTo(single02, newSites.single, 'C6-单厂商-02', '华为');
  single02.classification = 'LSW';

  // A3 排名站点：华为/新华三各 1 台制造并列（rank01 兼未知档，rank02 兼稀有打印机类）
  moveTo(rank01, newSites.rank, 'C6-排名-01', '华为');
  rank01.unifiedStatus = null;
  moveTo(rank02, newSites.rank, 'C6-排名-02', '新华三');
  Object.assign(rank02, { classification: 'ne.category.printer', typeId: 'Printer', productName: '新华三-打印机-系列A' });

  // A4 高载站点：高 CPU 档单台，站点均值领先而总部 Core-SW-01 峰值领先
  moveTo(hot, newSites.hot, 'C6-高载-01', '新华三');

  // A5 保留总部在线交换机（兼 LSW 短码），保证总部在线>=3 与总部交换机/AP 在线>=3
  keepHq.classification = 'LSW';

  // A6 同名设备（不同 id/sn）：非总部 AP 与单一厂商站点交换机同名；AP 兼未注册档 '4'
  for (const r of [twinAp, single02]) { r.name = 'C6-同名设备'; r.alias = 'C6-同名设备'; }
  twinAp.unifiedStatus = '4';

  // A7 园区厂商收缩为 华为/新华三（不含思科），东区路由器兼告警档 '2'
  const parkDevices = net.filter(r => parkSiteIds.has(r.projectId));
  parkDevices.forEach((r, i) => { r.manufacturer = i === 1 ? '新华三' : '华为'; r.unifiedStatus = i === 2 ? '2' : '0'; });

  // A8 FC 交换机空串厂商（未知档）
  rows.get('FCSwitchDevice')[1].manufacturer = '';

  // A9 具名 OLT 下 ONU 型号多样性
  const namedOnus = rows.get('EntPonElement').filter(r => r.parentOltResId === exam.olts[0].id && r.classification === 'ne.category.pon.onu');
  if (new Set(namedOnus.map(r => r.productName)).size < 2 && namedOnus.length) namedOnus[0].productName = 'HG8145V5';

  // A10 公司服务器交换机分类（跨域层级对齐）
  const servers = rows.get('PhysicalServerView');
  if (!servers.some(r => r.tenantId === companyTenant && r.classification === 'ne.category.server.switch')) {
    const donor = servers.find(r => r.tenantId === companyTenant && !exam.servers.slice(0, 4).includes(r));
    if (donor) donor.classification = 'ne.category.server.switch';
  }

  // A11 零已用容量存储归公司租户（分布式存储零使用场景，站点已在总部），支撑 SUM vs COUNT 零值行
  const zeroUsed = rows.get('HuaweiStorageDevice').find(r => r.usedCapacity === 0 && r.deviceType === 'storage');
  if (zeroUsed) zeroUsed.tenantId = companyTenant;
}

export function applyAlarms(alarms, rows, ctx) {
  const { exam, anchorMs } = ctx;
  const sites = rows.get('V_SITE');
  const net = rows.get('EntNetworkElementView');
  const parkSiteIds = new Set(sites.filter(s => ['江州智造园区', '江州智造园区东区'].includes(s.NAME)).map(s => s.SITE_ID));
  const ports = rows.get('EnterpriseNetworkLTP');
  const template = alarms.find(a => a.MECATEGORY === 'NetworkElement');
  if (!template) throw Error('C6 alarm placement requires a NetworkElement template');
  const push = (owner, name, time, { severity = 2, acked = 1, cleared = 0 } = {}) => {
    const profile = alarmProfile('EntNetworkElementView', owner, ports);
    const row = { ...template, ...profile };
    delete row.ports;
    Object.assign(row, {
      CSN: alarms.length + 1, ...alarmFields(name), SEVERITY: severity, ACKED: acked, CLEARED: cleared,
      STREXT8: null, MOI: '',
      OCCURUTC: time, OCCURTIME: time, LATESTOCCURUTC: time, LATESTOCCURTIME: time, ARRIVEUTC: time + 1000,
      ACKUTC: acked ? time + 1000 : 0, CLEARUTC: cleared ? time + 2000 : 0, CLEARTIME: cleared ? time + 2000 : 0,
      ENDUTC: cleared ? time + 2000 : 0, COMMENTUTC: acked ? time + 1000 : 0,
      TENANT: rows.get('V_TENANT').find(t => t.REL_TENANT_ID === owner.tenantId)?.TENANT_NAME ?? '',
      LOCATION: owner.projectId,
    });
    alarms.push(row);
  };
  // B1 园区路由器补未清除告警，保证公司未清除告警覆盖三个站点（总部/智造园区/东区）
  const parkRouters = net.filter(r => parkSiteIds.has(r.projectId) && r.typeId === 'Router');
  parkRouters.forEach((owner, i) => push(owner, '管理通道不可达', anchorMs - (2 + i) * day));
  // B2 总部补两条最近 24 小时告警（Core-SW-01 与总部保留的 LSW 交换机），保证三级粒度题设备去重≥3
  push(exam.core, '配置保存失败', anchorMs - 3 * 3600000, { severity: 2 });
  const keepHq = net.find(r => r.projectId === exam.hq.SITE_ID && r.classification === 'LSW' && r.tenantId === exam.hq.TENANT_ID);
  if (keepHq) push(keepHq, '设备温度过高', anchorMs - 5 * 3600000, { severity: 3 });
}

// 破坏性反例：每条摧毁一个不同见证，checkExamCoverage 须抛出含该题号的错误
export const counterexamples = [
  [c6(9), "DELETE FROM V_SITE WHERE NAME='C6-空载站点'"],
  [c6(7), "UPDATE EntNetworkElementView SET manufacturer='新华三' WHERE name='C6-单厂商-01'"],
  [c6(8), "UPDATE EntNetworkElementView SET name='C6-已改名-01' WHERE name='C6-同名设备'"],
  [c6(26), `UPDATE EntNetworkElementView SET unifiedStatus='0' WHERE unifiedStatus='2' AND tenantId IN ${tenant}`],
  [c6(16), "UPDATE V_SITE SET NAME='C6-改名站点' WHERE SITE_ID='C6-SITE-TWINA'"],
  [c6(5), "UPDATE FCSwitchDevice SET manufacturer='博科' WHERE manufacturer=''"],
  [c6(37), "DELETE FROM V_TENANT WHERE TENANT_NAME!='江州市澄川精密制造有限公司'"],
];