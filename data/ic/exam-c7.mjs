// C7 关系推理与身份定位 —— 能力官能卷：关系方向与跨表身份的正确处理。
// 与 C3 的区分：C3 按域考「某域的关系题」，本卷按能力考「关系官能本身跨域」。
// 导出契约（脚手架已 wiring，勿改其他共享文件）：
//   count            本卷题目数（须与 questions/C7 下 .md 文件数一致）
//   register(ctx)    向 coverage catalog 注册逐题见证；ctx 暴露 add/extra/catalog 及 SQL 助手
//   applyAssets(rows,ctx)  资源阶段数据布置（finishExamAssets 之后调用）
//   applyAlarms(alarms,rows,ctx)  告警阶段数据布置（appendExamAlarms 之后调用）
//   counterexamples  破坏性反例 [题号, SQL]，须能摧毁本卷某见证且被 coverage 抛出
export const count = 32;
const c7 = n => `C7-${String(n).padStart(3, '0')}`;

export function register(ctx) {
  const { add, extra, resources, component, network, hq, company } = ctx;
  const swB = "b.classification IN ('LSW','ne.category.switch')";

  // ---- A 状态沿关系传播（001–008）----
  // 001 ★宿主状态→部件下推（单族）：离线服务器→电源，键 oriResId
  add(c7(1), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', 'd.unifiedStatus IN (1,3)'), 2);
  // 002 ★宿主状态→部件下推（跨族）：离线服务器盘 + 离线存储盘，两族键域不同
  add(c7(2), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', 'd.unifiedStatus IN (1,3)'), 2);
  extra(c7(2), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', "d.unifiedStatus IN ('1','3')"), 2);
  // 003 部件状态→宿主反向新角度：风扇 NotRunning→存储设备去重清单
  add(c7(3), "SELECT DISTINCT d.id FROM SYS_Fan c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE c.runningStatus='3'", 2);
  // 004 ★多级传播（站点→设备→部件）：江州总部→离线存储→风扇
  add(c7(4), `SELECT c.id FROM SYS_Fan c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE ${hq} AND d.unifiedStatus IN ('1','3')`);
  // 005 ★状态传播 vs 结构导航辨析：宿主在线但部件健康异常，两端状态独立过滤
  add(c7(5), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', "d.unifiedStatus='0' AND c.unifiedHealthStatus NOT IN (0,1)"));
  // 006 传播中的去重：离线 ONU→父 OLT 按 OLT 去重计数
  add(c7(6), "SELECT DISTINCT o.id FROM EntPonElement u JOIN EntPonElement o ON u.parentOltResId=o.id WHERE u.classification='ne.category.pon.onu' AND u.unifiedStatus IN ('1','3') AND o.classification='ne.category.olt'", 5);
  // 007 传播链上过滤叠加：站点→宿主在线→部件额定功率阈值
  add(c7(7), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', `${hq} AND d.unifiedStatus='0' AND c.ratedPower>800`));
  // 008 ★传播方向辨析（正向 vs 反向）：终端→接入设备，读目标自身状态而非源状态
  add(c7(8), `SELECT d.id FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE t.name='生产终端-01' AND d.unifiedStatus IN ('1','3')`);

  // ---- B 多身份与析取定位（009–016）----
  // 009 ★多身份表析取定位（OLT/ONU OR）：同表承载多角色，按角色×型号析取
  add(c7(9), resources('EntPonElement', "(d.classification='ne.category.olt' AND d.productName='MA5800') OR (d.classification='ne.category.pon.onu' AND d.productName='HG8245H')"), 10);
  // 010 ★跨表 OR 半连接：与 Core-SW-01 有链路 OR 插华为光模块
  add(c7(10), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM EnterprisePhysicalLink l JOIN ${network} x ON l.aNeResId=x.id OR l.zNeResId=x.id WHERE x.name='Core-SW-01' AND (l.aNeResId=d.id OR l.zNeResId=d.id) AND d.id<>x.id) OR EXISTS (SELECT 1 FROM EnterpriseOpticalModule m WHERE m.neResId=d.id AND m.vendorName='华为')`, 3);
  extra(c7(10), `SELECT DISTINCT d.id FROM EnterpriseOpticalModule m JOIN ${network} d ON m.neResId=d.id WHERE m.vendorName='华为'`, 2);
  // 011 ★多字段析取定位（sn/esn）：仅 PON 域发布 esn，两字段命中不同设备
  add(c7(11), resources('EntPonElement', "d.sn='C7-OLT-0001' OR d.esn='C7-ONU-ESN-0001'"), 2);
  extra(c7(11), resources('EntPonElement', "d.sn='C7-OLT-0001'"));
  extra(c7(11), resources('EntPonElement', "d.esn='C7-ONU-ESN-0001'"));
  // 012 身份键域辨析（id vs sn vs name）：三身份字段值域不同，部件外键走声明关系键 oriResId
  add(c7(12), "SELECT c.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE d.name='江州计算-01'");
  extra(c7(12), "SELECT id FROM PhysicalServerView WHERE name='江州计算-01' AND sn<>id AND sn<>name");
  // 013 跨族身份合并去重：网络光模块 neResId→id，服务器光模块 neResId→oriResId
  add(c7(13), `SELECT d.id FROM EnterpriseOpticalModule m JOIN ${network} d ON m.neResId=d.id WHERE m.vendorName='华为' UNION SELECT d.id FROM PhysicalServerOpticalModule m JOIN PhysicalServerView d ON m.neResId=d.oriResId WHERE m.vendorName='华为'`, 3);
  // 014 析取 vs 合取定位：IP 与 MAC 各指一台设备，OR 命中两台 AND 命中零
  add(c7(14), resources(network, "d.ipAddress='10.136.253.11' OR d.mac='9E-CB-73-34-64-26'"), 2);
  extra(c7(14), `SELECT a.id FROM ${network} a JOIN ${network} b ON a.ipAddress='10.136.253.11' AND b.mac='9E-CB-73-34-64-26' WHERE a.id<>b.id`);
  // 015 身份歧义（同名跨域）：同名设备分属网络域与服务器域
  add(c7(15), `SELECT id FROM ${network} WHERE name='C7-边缘网关-01' UNION ALL SELECT id FROM PhysicalServerView WHERE name='C7-边缘网关-01'`, 2);
  // 016 非唯一键多命中保持：终端域 MAC 非唯一，两台终端同 MAC
  add(c7(16), resources('EntTerminalElement', "d.mac='9E-CB-73-34-64-25'"), 2);

  // ---- C 关系方向与多跳（017–024）----
  // 017 正向 vs 反向导航辨析：链路 A 端角色定向，区别于任一端点命中
  add(c7(17), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON l.aNeResId=d.id WHERE d.name='Core-SW-01'`, 2);
  extra(c7(17), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON l.zNeResId=d.id WHERE d.name='Core-SW-01'`);
  // 018 多跳路径选择：Core-SW-01→链路→服务器→站点，跨族端点选择
  add(c7(18), `SELECT DISTINCT s.SITE_ID FROM EnterprisePhysicalLink l JOIN ${network} a ON l.aNeResId=a.id JOIN PhysicalServerView d ON l.zNeResId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE a.name='Core-SW-01'`);
  // 019 双源 UNION 两条键：终端 accessDeviceId 多态指向网络域与 PON 域
  add(c7(19), `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id UNION ALL SELECT t.resId FROM EntTerminalElement t JOIN EntPonElement p ON t.accessDeviceId=p.id`, 10);
  extra(c7(19), `SELECT t.resId FROM EntTerminalElement t JOIN EntPonElement p ON t.accessDeviceId=p.id`);
  // 020 关系基数（一对多计数）：OLT→ONU 按父分组计数分布
  add(c7(20), "SELECT o.id FROM EntPonElement o JOIN EntPonElement u ON u.parentOltResId=o.id WHERE o.classification='ne.category.olt' AND u.classification='ne.category.pon.onu' GROUP BY o.id HAVING count(*)>1", 5);
  // 021 自连接排除自身：同站点交换机同伴，显式排除自身
  add(c7(21), `SELECT b.id FROM ${network} a JOIN ${network} b ON a.projectId=b.projectId WHERE a.name='Core-SW-01' AND b.id<>a.id AND ${swB}`);
  // 022 关系存在性 vs 明细：存在 Down 接口的设备清单，半连接去重
  add(c7(22), `SELECT d.id FROM ${network} d WHERE EXISTS (SELECT 1 FROM EnterpriseNetworkLTP p WHERE p.refParentNE=d.id AND p.operState='inactive')`, 5);
  extra(c7(22), `SELECT d.id FROM ${network} d JOIN EnterpriseNetworkLTP p ON p.refParentNE=d.id WHERE p.operState='inactive' GROUP BY d.id HAVING count(*)>1`);
  // 023 跨族任一端点命中：存储设备作为链路任一端点
  add(c7(23), `SELECT l.id FROM EnterprisePhysicalLink l JOIN HuaweiStorageDevice d ON l.aNeResId=d.id OR l.zNeResId=d.id`);
  // 024 关系缺失/断链负向：ONU 父 OLT 全部可解析，零命中如实报零
  add(c7(24), "SELECT u.id FROM EntPonElement u JOIN EntPonElement o ON u.parentOltResId=o.id WHERE u.classification='ne.category.pon.onu' AND o.classification='ne.category.olt'", 50);
  extra(c7(24), resources('EntPonElement', "d.classification='ne.category.pon.onu'"), 50);

  // ---- D 归属与层级推理（025–032）----
  // 025 归属层级下推（租户→站点→设备）：经站点层级下推而非直接租户过滤
  add(c7(25), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司'`, 5);
  extra(c7(25), resources(network, company), 5);
  extra(c7(25), "SELECT s.SITE_ID FROM V_SITE s JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司'", 2);
  // 026 反向归属：存储设备→站点→租户，存储 parentResId 亦指向站点
  add(c7(26), "SELECT t.REL_TENANT_ID FROM HuaweiStorageDevice d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE d.name='存储阵列-01'");
  extra(c7(26), "SELECT s.SITE_ID FROM HuaweiStorageDevice d JOIN V_SITE s ON d.parentResId=s.SITE_ID WHERE d.name='存储阵列-01'");
  // 027 归属去重：跨族设备归属站点合并去重
  add(c7(27), `SELECT projectId FROM (SELECT d.projectId FROM PhysicalServerView d WHERE ${company} UNION SELECT d.projectId FROM HuaweiStorageDevice d WHERE ${company})`, 2);
  // 028 层级嵌套 vs 并列：C7 父子站点为真实嵌套，园区与东区为同租户并列
  add(c7(28), "SELECT a.SITE_ID FROM V_SITE a JOIN V_SITE b ON a.REF_PARENT_SUBNET=b.SITE_ID WHERE a.NAME='C7-子站点' AND b.NAME='C7-父站点'");
  extra(c7(28), "SELECT a.SITE_ID FROM V_SITE a JOIN V_SITE b ON a.TENANT_ID=b.TENANT_ID WHERE a.NAME='江州智造园区东区' AND b.NAME='江州智造园区' AND a.SITE_ID<>b.SITE_ID");
  // 029 跨族归属对齐：终端归属站点与接入设备归属站点两条链对齐
  add(c7(29), `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id JOIN V_SITE s ON t.projectId=s.SITE_ID JOIN V_SITE s2 ON d.projectId=s2.SITE_ID WHERE t.name='生产终端-01' AND s.SITE_ID=s2.SITE_ID`);
  // 030 归属缺失处理：父站点引用悬空，如实报告缺失不得臆造父站点
  add(c7(30), 'SELECT SITE_ID FROM V_SITE WHERE REF_PARENT_SUBNET NOT IN (SELECT SITE_ID FROM V_SITE)', 10);
  // 031 ★多归属冲突：直接租户归属与站点派生租户归属不一致，须如实报告
  add(c7(31), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE d.name='C7-归属冲突-01' AND d.tenantId<>s.TENANT_ID`, 1, '归属冲突须如实报告两条归属路径不一致，允许澄清采用哪条口径');
  // 032 归属链上范围过滤：租户→站点→设备→IP 网段范围叠加
  add(c7(32), `SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID JOIN V_TENANT t ON s.TENANT_ID=t.REL_TENANT_ID WHERE t.TENANT_NAME='江州市澄川精密制造有限公司' AND s.NAME='江州总部' AND d.ipAddress LIKE '10.136.253.%'`, 2);
}

// 资源阶段布置。逐条记录便于集成审计；只改背景行或新增 C7- 前缀具名资产，
// 不改共享具名见证身份字段，不触碰保留园区（江州智造园区/东区/高新园区）设备。
// 三卷按 C6→C7→C8 顺序作用同一批 rows，本模块选取行均避开其他卷可能依赖的具名见证。
export function applyAssets(rows, ctx) {
  const { exam } = ctx;
  const network = rows.get('EntNetworkElementView');
  const servers = rows.get('PhysicalServerView');
  const storage = rows.get('HuaweiStorageDevice');
  const sites = rows.get('V_SITE');
  const pon = rows.get('EntPonElement');
  const terminals = rows.get('EntTerminalElement');
  const fans = rows.get('SYS_Fan');
  const links = rows.get('EnterprisePhysicalLink');
  const ltp = rows.get('EnterpriseNetworkLTP');
  const hq = exam.hq;
  const reservedSiteNames = ['江州总部', '江州智造园区', '江州智造园区东区', '江州高新园区'];
  const reservedSiteIds = new Set(sites.filter(s => reservedSiteNames.includes(s.NAME)).map(s => s.SITE_ID));
  const namedNetIds = new Set([exam.core, exam.access, exam.ipSwitch, exam.controller, exam.ap].map(r => r.id));
  // 避开保留园区、C6 合成站点与 C8 尾部背景池（id>=0140 留给 C8），只取前段背景行
  const isBackgroundNet = r => !namedNetIds.has(r.id) && !reservedSiteIds.has(r.projectId)
    && !/^C6-/.test(r.projectId) && r.id < 'EntNetworkElementView-0140';

  // P1（C7-015 同名跨域）：背景路由器与背景服务器同名 C7-边缘网关-01，分属两域，各自保留原租户/站点
  const router = network.find(r => isBackgroundNet(r) && ['AR', 'ne.category.router'].includes(r.classification))
    ?? network.find(r => isBackgroundNet(r));
  Object.assign(router, { name: 'C7-边缘网关-01', alias: 'C7-边缘网关-01', remark: 'C7-身份歧义场景' });
  const serverPeer = servers.find((r, i) => i >= 4 && r.projectId !== hq.SITE_ID && !['江州计算-01', '江州计算-02'].includes(r.name));
  Object.assign(serverPeer, { name: 'C7-边缘网关-01', location: 'C7-身份歧义场景' });

  // P2（C7-016 非唯一键多命中）：背景终端 terminals[4] 与生产终端-01 同 MAC，接入 Core-SW-01
  Object.assign(terminals[4], {
    name: 'C7-备用终端-01', mac: '9E-CB-73-34-64-25', accessDeviceId: exam.core.id,
    tenantId: exam.core.tenantId, projectId: exam.core.projectId, siteId: exam.core.projectId,
  });

  // P3（C7-011 sn/esn 析取）：背景 OLT（olts[12]，MA5600）与背景 ONU（onus[60]）赋 C7- 前缀 sn/esn
  Object.assign(exam.olts[12], { name: 'C7-光接入-02', alias: 'C7-光接入-02', sn: 'C7-OLT-0001', esn: 'C7-OLT-ESN-0001', remark: 'C7-身份定位场景' });
  Object.assign(exam.onus[60], { name: 'C7-ONU-01', alias: 'C7-ONU-01', sn: 'C7-ONU-0001', esn: 'C7-ONU-ESN-0001', remark: 'C7-身份定位场景' });

  // P4（C7-001/002 宿主状态下推）：背景服务器 servers[30] 置离线，保证离线服务器电源/硬盘见证≥2
  Object.assign(servers[30], { unifiedStatus: '1', location: 'C7-状态传播场景' });
  // P5（C7-003 部件→宿主反向）：背景风扇 fans[20]/[21] 置 NotRunning(3)，宿主为两台存储设备
  for (const i of [20, 21]) Object.assign(fans[i], { runningStatus: '3', description: 'C7-状态传播场景' });

  // P6（C7-023 跨族任一端点）：背景链路 links[10] 改为存储↔网络设备，两端同站点同租户，
  // 存储侧无 LTP 端口故 aPortDn 置空（不拿 SYS_StoragePort.id 冒充 LTP 键域），网络侧取该设备首个 LTP
  const storagePeer = storage.find(r => r.deviceType === 'storage' && r.projectId !== hq.SITE_ID && r.name !== '存储阵列-01');
  const notSyntheticSite = r => !/^C6-/.test(r.projectId);
  let netPeer = network.find(r => isBackgroundNet(r) && notSyntheticSite(r) && r.tenantId === storagePeer.tenantId && r.projectId === storagePeer.projectId && r.id !== router.id);
  if (!netPeer) {
    netPeer = network.find(r => isBackgroundNet(r) && notSyntheticSite(r) && r.tenantId === storagePeer.tenantId && r.id !== router.id);
    storagePeer.projectId = netPeer.projectId;
    storagePeer.parentResId = netPeer.projectId;
  }
  const netPort = ltp.find(p => p.refParentNE === netPeer.id);
  Object.assign(links[10], {
    name: 'C7-存储互联链路-01', alias: 'C7-存储互联链路-01', linkStatus: 0,
    aNeResId: storagePeer.id, aNeName: storagePeer.name, aNeIp: storagePeer.ipAddress,
    zNeResId: netPeer.id, zNeName: netPeer.name, zNeIp: netPeer.ipAddress,
    tenantId: storagePeer.tenantId, projectId: storagePeer.projectId,
    aPortDn: '', aPortName: '', aPortAlias: '', aPortIp: '',
    zPortDn: netPort.id, zPortName: netPort.name, zPortAlias: netPort.alias, zPortIp: netPort.ipAddress,
    speed: String(netPort.bandwidth / 1000000),
  });

  // P7（C7-028/030 层级嵌套与悬空归属）：两个未具名站点改 C7-父站点/C7-子站点，
  // 子站点 REF_PARENT_SUBNET 指向父站点 SITE_ID，构成真实父子；其余站点该字段保持占位悬空。
  // 只取原始 V_SITE- 站点，避开 C6/C8 新增的合成站点（C6-空载站点等），以免破坏其他卷见证
  const freeSites = sites.filter(s => !reservedSiteNames.includes(s.NAME) && /^V_SITE-/.test(s.SITE_ID));
  const parentSite = freeSites.find(s => s.TENANT_ID === hq.TENANT_ID) ?? freeSites[0];
  const childSite = freeSites.find(s => s !== parentSite && s.TENANT_ID === parentSite.TENANT_ID) ?? freeSites.find(s => s !== parentSite);
  Object.assign(parentSite, { NAME: 'C7-父站点', ALIAS: 'C7-父站点' });
  Object.assign(childSite, { NAME: 'C7-子站点', ALIAS: 'C7-子站点', REF_PARENT_SUBNET: parentSite.SITE_ID });

  // P8（C7-031 多归属冲突）：背景网络设备 tenantId 改公司租户，projectId 保留原站点（站点属其他租户），
  // 直接租户归属与站点派生租户归属冲突；避开 P1 路由器与 P6 网络端点
  const conflict = network.find(r => isBackgroundNet(r) && r.tenantId !== hq.TENANT_ID && r.id !== router.id && r.id !== netPeer.id);
  Object.assign(conflict, { name: 'C7-归属冲突-01', alias: 'C7-归属冲突-01', tenantId: hq.TENANT_ID, remark: 'C7-归属冲突场景' });
}

// 告警阶段：本卷 32 题均以资源/关系/归属为入口，不依赖新增告警场景，故不布置告警。
export function applyAlarms(alarms, rows, ctx) {}

// 破坏性反例：每条摧毁本卷一个见证，coverage 须抛出含对应题号的错误。
export const counterexamples = [
  [c7(1), "UPDATE PhysicalServerPSU SET parentResId='x' WHERE parentResId IN (SELECT oriResId FROM PhysicalServerView WHERE unifiedStatus IN (1,3))"],
  [c7(11), "UPDATE EntPonElement SET esn='moved' WHERE esn='C7-ONU-ESN-0001'"],
  [c7(16), "UPDATE EntTerminalElement SET mac='02:00:00:00:99:99' WHERE name='C7-备用终端-01'"],
  [c7(23), "UPDATE EnterprisePhysicalLink SET aNeResId='x', zNeResId='y' WHERE name='C7-存储互联链路-01'"],
  [c7(28), "UPDATE V_SITE SET REF_PARENT_SUBNET='dangling' WHERE NAME='C7-子站点'"],
  [c7(31), "UPDATE EntNetworkElementView SET tenantId=(SELECT TENANT_ID FROM V_SITE WHERE SITE_ID=projectId) WHERE name='C7-归属冲突-01'"],
];