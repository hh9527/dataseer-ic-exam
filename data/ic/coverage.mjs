import { routingChangeEventType } from './icloud-alarm-profiles.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as examC6 from './exam-c6.mjs';
import * as examC7 from './exam-c7.mjs';
import * as examC8 from './exam-c8.mjs';

// Witnesses check the conditions in each task, not an expected answer. Counts
// are minimum scenario coverage; ranking and presentation remain exam work.
export function checkExamCoverage(db, directory, {anchor} = {}) {
  const end = Date.parse(anchor);
  if (!Number.isFinite(end)) throw Error('Exam coverage requires an explicit anchor');
  const iso = n => new Date(n).toISOString();
  const day = 86400000;
  const sqlTime = n => `'${iso(n)}'`;
  const network = 'EntNetworkElementView';
  const sw = "d.classification IN ('LSW','ne.category.switch')";
  const ap = "d.classification IN ('AP','ne.category.fatap')";
  const hq = "d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部')";
  const company = "d.tenantId IN (SELECT REL_TENANT_ID FROM V_TENANT WHERE TENANT_NAME='江州市澄川精密制造有限公司')";
  const flash = "d.subClassName='EnterpriseStorage'";
  const window = (start, stop, alias='k') => `${alias}.ts >= ${sqlTime(start)} AND ${alias}.ts < ${sqlTime(stop)}`;
  const recent = (days, alias='k') => window(end-days*day,end,alias);
  const lastDay = recent(1);
  const alarmWindow = `a.OCCURUTC >= ${end-day} AND a.OCCURUTC < ${end}`;
  const catalog = new Map();
  function add(ids, sql, minimum=1, note) {
    for (const id of ids.split(' ')) {
      if(catalog.has(id)) throw Error(`Duplicate exam coverage: ${id}`);
      catalog.set(id,{checks:[{sql, minimum}],...(note?{interpretation:note}: {})});
    }
  }
  function extra(id,sql,minimum=1){catalog.get(id).checks.push({sql,minimum});}
  const resources = (table,where='1') => `SELECT d.* FROM ${table} d WHERE ${where}`;
  const metric = (table,owner,where='1',time=lastDay) => `SELECT DISTINCT d.id FROM ${table} k JOIN ${owner} d ON k.resId=d.id WHERE ${where} AND ${time}`;
  const alarm = (owner,where='1',time='1') => `SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${owner} d ON (a.MEDN=d.id ${[network, 'PhysicalServerView', 'HuaweiStorageDevice'].includes(owner) ? 'OR a.MEDN=d.sn' : ''}) WHERE ${where} AND ${time}`;
  const component = (table,owner,key,where='1') => `SELECT c.* FROM ${table} c JOIN ${owner} d ON c.parentResId=d.${key} WHERE ${where}`;
  const ports = (where='1',time=lastDay) => `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${where} AND ${time}`;
  add('A1-001',resources('HuaweiStorageDevice',`${flash} AND d.version LIKE '%1.1.0.SPH8%'`),2);
  extra('A1-001',resources('HuaweiStorageDevice',`${flash} AND d.version NOT LIKE '%1.1.0.SPH8%'`));
  add('A1-002',resources('FCSwitchDevice',"d.ipAddress!=''"));
  extra('A1-002',resources('FCSwitchDevice',"d.ipAddress='' OR d.ipAddress IS NULL"));
  add('A1-003',resources('EntPonElement',"d.classification='ne.category.pon.onu' AND d.productName='HG8245H'"),10);
  add('A1-004',resources('FCSwitchDevice','d.totalCapacity*1024 < 15176500772864'),1,'裸容量口径需澄清；总容量作为解释时须明确，并将 MB 转为 KB');
  add('A2-001',`SELECT s.* FROM HuaweiStorageDevice d JOIN V_SITE s ON d.parentResId=s.SITE_ID WHERE d.subClassName='FusionStorageDevice' AND d.usedCapacity=0`);
  add('A2-002',`SELECT a.CSN FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id JOIN T_CURRENT_ALARM a ON a.MEDN=d.id WHERE ${sw} AND c.hardVersion='CEM48S4QP01 VER C' AND a.SEVERITY=3`);
  add('A2-003',alarm(network,`${sw} AND d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州智造园区')`));
  add('A2-004',`SELECT DISTINCT d.id FROM HuaweiStorageDevice d JOIN StorageDeviceKPI k ON k.resId=d.id WHERE k.memoryusage>30 AND ${recent(3)} AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE a.MEDN=d.id AND a.CLEARED=0 AND a.SEVERITY=3)`,1,'保留 30MB 瑕疵题：允许澄清，或明确解释为内存使用率超过 30%');
  const month = new Date(end); month.setUTCDate(1);month.setUTCHours(0,0,0,0);
  add('A3-001',metric('NetworkDeviceKPI',network,"d.name='10.137.171.74'",window(+month,end)));
  add('A3-002',`SELECT DISTINCT substr(k.ts,1,13) FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='10.137.171.74' AND ${recent(3)}`,24);
  add('A3-003',metric('StorageDeviceKPI','HuaweiStorageDevice',flash,recent(3)),3);
  add('A3-004',`SELECT DISTINCT s.SITE_ID FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE s.NAME LIKE '江州智造园区%' AND d.classification IN ('AR','ne.category.router') AND ${window(Date.UTC(new Date(end).getUTCFullYear(),0,1),end)}`,2);
  add('B1-001',metric('PonDeviceKPI','EntPonElement',"d.classification='ne.category.olt' AND d.unifiedStatus='0' AND d.productName='MA5800'",recent(3)),5);
  add('B1-002',`SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON d.id=k.resId WHERE d.classification='ne.category.olt' AND k.memUsage>30 AND ${recent(3)} AND EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE a.MEDN=d.id AND a.CLEARED=0 AND a.SEVERITY=1)`);
  add('B1-003',metric('PonDeviceOnuKPI','EntPonElement',"d.classification='ne.category.pon.onu' AND d.unifiedStatus IN ('1','3') AND d.productName='HG8245H'",recent(3)),5);
  add('B1-004','SELECT SEVERITY FROM T_CURRENT_ALARM GROUP BY SEVERITY HAVING count(*)>2',4);
  add('B2-001',"SELECT DISTINCT CLASSIFICATION FROM V_DEVICE_ALL",5);
  add('B2-002',alarm('PhysicalServerView',"a.ALARMNAME='OS用户SSH免密指纹文件内容格式错误告警'",`a.OCCURUTC >= ${end-93*day} AND a.OCCURUTC < ${end}`));
  add('B2-003',metric('DeviceOnlineKPI',network,"d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME='江州高新园区') AND d.ipAddress LIKE '10.%'",recent(30)),2);
  add('B2-004',metric('NetworkDeviceKPI',network,'1',recent(1)),3);
  add('B3-001',`SELECT a.CSN FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id JOIN T_CURRENT_ALARM a ON a.MEDN=d.id WHERE ${sw} AND c.softVersion='V200R022C00SPC100' AND a.EVENTTYPE=13`);
  add('B3-002',metric('ServerDeviceKPI','PhysicalServerView','1',window(+month,end)));
  extra('B3-002',metric('ServerDeviceKPI','PhysicalServerView','1',window(Date.UTC(month.getUTCFullYear()-1,month.getUTCMonth(),1),Date.UTC(month.getUTCFullYear()-1,month.getUTCMonth()+1,1))));
  add('B3-003',`SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${network} d ON (a.MEDN=d.id OR a.MEDN=d.sn) WHERE ${sw} AND d.sn='1111111111112' AND a.ACKED=0`,20,'10 到 20 条允许澄清，或明确采用最多 20 条口径');
  extra('B3-003',`SELECT a.CSN FROM T_CURRENT_ALARM a JOIN ${network} d ON a.MEDN=d.sn WHERE d.sn='1111111111112' AND a.ACKED=0 AND d.id<>d.sn`);
  add('B3-004',`SELECT l.id FROM EnterprisePhysicalLink l JOIN ${network} d ON d.id=l.aNeResId OR d.id=l.zNeResId WHERE d.sn='121516516546' AND d.classification IN ('AC','WAC','ne.category.ac')`);

  const c = n => `C1-${String(n).padStart(3,'0')}`;
  const cs = (...ns) => ns.map(c).join(' ');
  add(cs(1),resources('PhysicalServerView','d.unifiedStatus IN (1,3)'));
  add(cs(2,5),resources(network,`${hq} AND d.unifiedStatus='0'`),3);
  add(cs(3,93),resources('EnterprisePhysicalLink','d.linkStatus=2'),2);
  add(cs(4),`SELECT DISTINCT s.SITE_ID FROM V_SITE s JOIN PhysicalServerView d ON s.SITE_ID=d.refParentSubnet`);
  const hqAll = `SELECT id FROM ${network} d WHERE ${hq} UNION ALL SELECT id FROM PhysicalServerView d WHERE ${hq} UNION ALL SELECT id FROM HuaweiStorageDevice d WHERE ${hq} UNION ALL SELECT id FROM EntPonElement d WHERE ${hq}`;
  add(cs(6,18,60,102),hqAll,10);
  add(cs(7),metric('NetworkDeviceKPI',network,`${hq} AND d.ipAddress LIKE '10.136.%'`,lastDay));
  add(cs(8),alarm(network,'a.CLEARED=0 AND a.SEVERITY=2'));
  add(cs(9),metric('NetworkDeviceKPI',network,hq,lastDay),2);
  add(cs(10),resources(network,`${sw} AND d.manufacturer!='华为'`));
  add(cs(11),component('PhysicalServerPSU','PhysicalServerView','oriResId','c.unifiedHealthStatus=8'));
  add(cs(12),alarm(network,`a.ALARMNAME='Route Change' AND a.EVENTTYPE=${routingChangeEventType}`,alarmWindow));
  add(cs(13),metric('NetworkDeviceKPI',network,`${hq} AND k.cpuUsage>70 AND k.memUsage>70`,lastDay));
  add(cs(14),metric('NetworkDeviceKPI',network,'1',lastDay),3);
  add(cs(15),alarm(network,"d.name='Core-SW-01' AND a.SEVERITY=1"));
  add(cs(16),`SELECT DISTINCT MEDN FROM T_CURRENT_ALARM WHERE OCCURUTC>=${end-7*day} AND OCCURUTC<${end}`,10);
  add(cs(17,56),resources(network,company),5);
  add(cs(19),resources(network,`${company} AND d.unifiedStatus='0'`),3);
  add(cs(20),resources(network,"d.mac LIKE '%9E-CB-73%'"));
  add(cs(21),`SELECT c.* FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id WHERE d.mac LIKE '%9E-CB-73%'`);
  add(cs(22,23,50),`SELECT l.* FROM EnterprisePhysicalLink l JOIN ${network} d ON l.aNeResId=d.id OR l.zNeResId=d.id WHERE d.name='Core-SW-01'`,2);
  add(cs(24,25),metric('NetworkDeviceKPI',network,'1',lastDay),5);
  add(cs(26),resources('PhysicalServerView',`${company} AND d.unifiedStatus IN (1,3)`));
  add(cs(27,28,29),ports(`${hq} AND k.ifInBandRate<50`));
  add(cs(30),alarm(network,`${company} AND a.SEVERITY=2`));
  add(cs(31),alarm(network,`${hq} AND a.SEVERITY=2`));
  add(cs(32,57),resources('PhysicalServerView',`${company} AND d.manufacturer='华为'`),2);
  add(cs(33),metric('ServerDeviceKPI','PhysicalServerView',"d.manufacturer='华为' AND k.memUsage>70",recent(3)));
  add(cs(34),component('PhysicalServerDisk','PhysicalServerView','oriResId',hq));
  add(cs(35,36),component('SYS_Fan','HuaweiStorageDevice','id',hq));
  add(cs(37),ports(hq,lastDay),4);
  add(cs(38,39),ports(hq),4);
  add(cs(40),ports(`${hq} AND k.ifInBandRate<50`,lastDay));
  add(cs(41),ports(`${hq} AND k.ifInBandRate>50`,lastDay));
  add(cs(44,45),alarm(network,`${hq} AND a.ALARMNAME='Route Change'`));
  add(cs(46),alarm(network,company,alarmWindow));
  add(cs(47),alarm(network,hq,alarmWindow));
  add(cs(48),`SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${network} d ON p.refParentNE=d.id WHERE ${hq} AND p.operState='active'`,1,'Up 明确解释为接口 Active，不能按物理链路状态解释');
  add(cs(49),`SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${network} d ON p.refParentNE=d.id WHERE ${company} AND p.operState='active'`,1,'Up 明确解释为接口 Active');
  add(cs(51),`SELECT s.* FROM V_SITE s JOIN ${network} d ON d.projectId=s.SITE_ID WHERE d.name='Core-SW-01'`);
  add(cs(52),`SELECT * FROM EnterprisePhysicalLink WHERE linkStatus=2 AND ((aNeName='Core-SW-01' AND zNeName='Acc-SW-01') OR (zNeName='Core-SW-01' AND aNeName='Acc-SW-01'))`);
  const terminals = where => `SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01' AND ${where}`;
  add(cs(53),terminals('1'),4);add(cs(54),terminals("t.vendor='联想'"),2);add(cs(55),terminals('t.status=-1'));
  add(cs(58),alarm('PhysicalServerView',"d.manufacturer='华为'"));
  add(cs(59),resources('EntTerminalElement',"d.vendor='联想'"),2);
  add(cs(61),`SELECT c.* FROM EnterpriseFrame c JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq}`);
  add(cs(62),`SELECT c.* FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND c.unifiedHealthStatus=1`);
  add(cs(63),resources(network,`${hq} AND d.unifiedStatus='0'`));
  add(cs(64),alarm(network,"d.name='Core-SW-01' AND a.CLEARED=0"));
  add(cs(65),metric('PonDeviceOnuKPI','EntPonElement','k.onuhwOpticsTemperature>40',recent(3)),1,'温度明确采用 ONU 光模块口径');
  add(cs(66),metric('PonDeviceOnuKPI','EntPonElement','k.onuHwOpticsTxPower<2',recent(3)),1,'发送光功率明确采用 ONU 光模块口径');
  add(cs(67),resources('EntTerminalElement',"d.mac='9E-CB-73-34-64-25'"));
  add(cs(68),metric('NetworkDeviceKPI',network,sw),5);
  add(cs(69),resources(network,"d.ipAddress='10.136.253.11'"));
  add(cs(70),component('SYS_StoragePort','HuaweiStorageDevice','id',hq));
  add(cs(71),metric('PonDeviceKPI','EntPonElement',`${company} AND k.nePingRespTime IS NOT NULL`,lastDay));
  add(cs(72),resources('HuaweiStorageDevice',company));
  add(cs(73),resources('EntTerminalElement',company));
  add(cs(74),metric('NetworkDeviceKPI',network,hq));
  add(cs(75),`SELECT DISTINCT c.id FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON c.slotNativeId=k.resId JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND ${lastDay}`);
  add(cs(76),component('SYS_Controller','HuaweiStorageDevice','id',hq));
  add(cs(77),component('PhysicalServerFan','PhysicalServerView','oriResId'));
  add(cs(78),metric('ServerDeviceKPI','PhysicalServerView',`${hq} AND d.unifiedStatus=0`),2);
  add(cs(79),component('SYS_BackupPower','HuaweiStorageDevice','id',hq));
  // This task asks whether a metric exists, rather than requesting its values.
  catalog.set(c(80),{checks:[],boundary:'当日不可达比率未发布；不得把在线率补数冒充该指标'});
  add(cs(81),resources(network,`${ap} AND d.unifiedStatus IN ('1','3')`));
  add(cs(82),component('PhysicalServerPSU','PhysicalServerView','oriResId',"d.name LIKE '%江州计算%' AND c.ratedPower>800"));
  add(cs(83),resources('HuaweiStorageDevice','d.unifiedStatus=0'));
  add(cs(84),alarm('PhysicalServerView','d.unifiedStatus IN (1,3)'));
  add(cs(85,97),resources('PhysicalServerView'),10);
  add(cs(86),resources('PhysicalServerView',"d.classification='ne.category.server.rack'"));
  add(cs(87,88),resources(network,"d.name='Core-SW-01'"));
  add(cs(89),`SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE t.name='生产终端-01'`);
  add(cs(90),resources(network,`${hq} AND ${ap}`));
  add(cs(91),resources(network,"d.sn='JZ-NET-000001'"));
  add(cs(92),resources('PhysicalServerView',"d.sn='JZ-SRV-000001'"));
  add(cs(95),component('PhysicalServerDisk','PhysicalServerView','oriResId','c.unifiedHealthStatus=0'));
  add(cs(96),`SELECT d.id FROM EnterprisePhysicalLink d JOIN ${network} a ON d.aNeResId=a.id AND d.aNeName=a.name JOIN ${network} z ON d.zNeResId=z.id AND d.zNeName=z.name WHERE ${company} AND d.tenantId=a.tenantId AND d.tenantId=z.tenantId AND CAST(d.speed AS INTEGER)>0`);
  add(cs(98),resources(network,sw),10);
  add(cs(99),resources(network,"d.classification IN ('FW','ne.category.firewall')"));
  add(cs(100),resources('HuaweiStorageDevice'),10);
  add(cs(101),'SELECT * FROM V_TENANT',20);

  // C2 告警类：口径深度与易错点。见证检查题面条件对应场景是否存在，不是期望答案。
  const c2 = n => `C2-${String(n).padStart(3,'0')}`;
  const aw = (start,stop) => `a.OCCURUTC >= ${start} AND a.OCCURUTC < ${stop}`;
  const a24 = aw(end-day,end);
  const a7 = aw(end-7*day,end);
  const todayStart = Date.UTC(new Date(end).getUTCFullYear(),new Date(end).getUTCMonth(),new Date(end).getUTCDate());
  const siteOfDevice = `JOIN V_SITE s ON d.projectId=s.SITE_ID`;
  const siteOfAlarm = `JOIN V_SITE s ON a.STREXT13=s.SITE_ID`;
  add(c2(1),alarm(network,"d.name='Core-SW-01' AND a.SEVERITY IN (1,2)",a24));
  add(c2(2),alarm(network,`${hq} AND a.SEVERITY=2`),1,'严重按本卷口径绑定重要档 SEVERITY=2，允许澄清或明确同义口径');
  add(c2(3),'SELECT CSN FROM T_CURRENT_ALARM WHERE SEVERITY=4');
  add(c2(4),'SELECT CSN FROM T_CURRENT_ALARM WHERE CLEARED=1');
  add(c2(5),alarm(network,"d.name='Acc-SW-01' AND a.ACKED=0"),20);
  add(c2(6),alarm(network,"d.name='Acc-SW-01' AND a.CLEARED=0 AND a.ACKED=0"),20);
  add(c2(7),alarm(network,hq,a24));
  add(c2(8),`SELECT DISTINCT MEDN FROM T_CURRENT_ALARM a WHERE a.ALARMNAME='SNMP 采集超时' AND ${a7}`);
  add(c2(9),`SELECT s.SITE_ID FROM T_CURRENT_ALARM a ${siteOfAlarm} WHERE ${a7} GROUP BY s.SITE_ID`,5);
  add(c2(10),`SELECT CSN FROM T_CURRENT_ALARM a WHERE a.OCCURUTC >= ${todayStart} AND a.OCCURUTC < ${end}`);
  add(c2(11),alarm(network,"d.name='Acc-SW-01' AND a.ALARMNAME='SNMP 采集超时'",a24),24);
  extra(c2(11),alarm(network,"d.name='Acc-SW-01' AND a.ALARMNAME='SNMP 采集超时'",aw(end-25*3600000,end-day)));
  add(c2(12),`SELECT CSN FROM T_CURRENT_ALARM a WHERE a.CLEARED=1 AND a.CLEARUTC >= ${end-day} AND a.CLEARUTC < ${end}`);
  add(c2(13),alarm(network,"d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME LIKE '江州智造园区%') AND a.CLEARED=0"));
  add(c2(14),alarm(network,`${company} AND a.SEVERITY=1 AND a.CLEARED=0`));
  add(c2(15),alarm(network,`${hq} AND a.CLEARED=0`));
  add(c2(16),alarm('PhysicalServerView',"d.name='江州计算-02'"));
  add(c2(17),`SELECT DISTINCT MEDN FROM T_CURRENT_ALARM a WHERE a.ALARMNAME='对象删除' AND ${a24}`);
  add(c2(18),`SELECT s.SITE_ID FROM T_CURRENT_ALARM a JOIN ${network} d ON a.MEDN=d.id ${siteOfDevice} WHERE d.name='Core-SW-01' AND a.ALARMNAME='Route Change'`);
  add(c2(19),alarm(network,"d.unifiedStatus IN ('1','3') AND a.CLEARED=0"));
  add(c2(20),alarm(network,`d.name='Core-SW-01' AND a.ALARMNAME='Route Change' AND a.EVENTTYPE=${routingChangeEventType}`));
  add(c2(21),"SELECT CSN FROM T_CURRENT_ALARM a WHERE a.ALARMNAME='SNMP 采集超时' AND a.MECATEGORY='NetworkElement'");
  add(c2(22),`SELECT MEDN FROM T_CURRENT_ALARM a WHERE ${a7} GROUP BY MEDN`,5);
  add(c2(23),`SELECT s.SITE_ID FROM T_CURRENT_ALARM a ${siteOfAlarm} WHERE a.SEVERITY=2 AND ${a7} GROUP BY s.SITE_ID`,3);
  add(c2(24),'SELECT SEVERITY FROM T_CURRENT_ALARM WHERE CLEARED=0 GROUP BY SEVERITY',4);
  add(c2(25),`SELECT MECATEGORY FROM T_CURRENT_ALARM a WHERE ${a7} GROUP BY MECATEGORY`,5);
  add(c2(26),`SELECT date(OCCURUTC/1000,'unixepoch') day FROM T_CURRENT_ALARM a WHERE ${a7} GROUP BY day`,7);
  add(c2(27),resources('PhysicalServerView',"d.name='江州计算-01'"),1,'空结果题：SNMP 采集超时仅属网络设备域，该服务器无此告警，应如实报零；见证确认设备与告警名在系统中均存在');
  extra(c2(27),"SELECT CSN FROM T_CURRENT_ALARM WHERE ALARMNAME='SNMP 采集超时'");
  catalog.set(c2(28),{checks:[],boundary:'告警平均持续时长未发布；不得用 CLEARUTC-OCCURUTC 裸字段差冒充已发布指标'});
  add(c2(29),alarm(network,`${hq} AND a.CLEARED=0`),1,'保留错别字查寻/未清出，澄清按查询江州总部网络设备未清除告警 CLEARED=0');
  add(c2(30),'SELECT DISTINCT MEDN FROM T_CURRENT_ALARM WHERE CLEARED=0',10);


  const c3 = n => `C3-${String(n).padStart(3, '0')}`;

  // 子部件清单/状态（12）
  add(c3(1), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', company));
  extra(c3(1), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', company));
  add(c3(2), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', hq));
  extra(c3(2), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', hq));
  add(c3(3), `SELECT c.role FROM SYS_Controller c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE ${company} GROUP BY c.role`, 3);
  add(c3(4), component('SYS_BackupPower', 'HuaweiStorageDevice', 'id', `${company} AND c.healthStatus IN ('2','3','12')`));
  add(c3(5), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', `${company} AND c.mediaType IN ('HDD','SMR')`));
  extra(c3(5), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', `${company} AND c.diskType IN ('NL_SAS','sas_disk','sata_disk')`));
  extra(c3(5), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', `${company} AND c.diskType IN ('m2_disk','ssd_disk','ssd_card')`));
  add(c3(6), 'SELECT DISTINCT d.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE c.unifiedHealthStatus NOT IN (0,1)', 2);
  add(c3(7), component('PhysicalServerMemory', 'PhysicalServerView', 'oriResId', hq), 4);
  add(c3(8), resources('PhysicalServerProcessor', 'd.frequency=-1'));
  extra(c3(8), resources('PhysicalServerProcessor', 'd.frequency IS NULL'));
  add(c3(9), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', company));
  extra(c3(9), component('SYS_PowerSupply', 'HuaweiStorageDevice', 'id', company));
  add(c3(10), component('SYS_Fan', 'HuaweiStorageDevice', 'id', `${company} AND c.type='定速风扇'`));
  extra(c3(10), component('SYS_Fan', 'HuaweiStorageDevice', 'id', `${company} AND c.type='定速风扇' AND c.runningStatus='1'`));
  add(c3(11), `SELECT DISTINCT d.id FROM EnterpriseOpticalModule c JOIN ${network} d ON c.neResId=d.id WHERE c.vendorName='华为'`, 2);
  add(c3(12), `SELECT c.id FROM EnterpriseSlot c JOIN ${network} d ON c.refParentNE=d.id JOIN EnterpriseFrame f ON c.frameNativeId=f.frameDn WHERE d.name='Core-SW-01'`);

  // 子部件指标（8）
  add(c3(13), `SELECT DISTINCT substr(k.ts,1,10) FROM NetworkDeviceBoardKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${recent(7)}`, 7);
  add(c3(14), `SELECT DISTINCT k.resId FROM NetworkDeviceBoardKPI k WHERE k.hwEntityTemperature>45 AND ${recent(3)}`);
  add(c3(15), `SELECT DISTINCT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifInBandRate>0.2 AND ${lastDay}`, 10, '保留 0.2% 量纲瑕疵：ifInBandRate 为百分数，阈值 0.2 而非 0.002；允许澄清或明确口径');
  add(c3(16), `SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP l ON k.resId=l.id JOIN ${network} d ON l.refParentNE=d.id WHERE d.name='Core-SW-01' AND l.name='GigabitEthernet0/0/1' AND ${recent(7)}`, 24);
  add(c3(17), `SELECT k.resId FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND ${lastDay} GROUP BY k.resId HAVING AVG(k.onuHwOpticsRxPower)<-20`, 3);
  add(c3(18), `SELECT DISTINCT k.parentId FROM PonDevicePonPortKPI k WHERE k.hwOpticsTemperature>20 AND ${recent(3)}`, 1, '保留错别字「查寻」，按查询处理；双源 PON 口与 ONU 光模块温度');
  extra(c3(18), `SELECT DISTINCT k.resId FROM PonDeviceOnuKPI k WHERE k.onuhwOpticsTemperature>20 AND ${recent(3)}`);
  add(c3(19), `SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE ${recent(3)}`, 5);
  add(c3(20), `SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ap} AND ${lastDay}`, 2);

  // 链路关系（6）
  add(c3(21), 'SELECT x FROM (SELECT aNeResId x FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4) UNION SELECT zNeResId FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4))', 4);
  const linkDeviceFamilies = '(SELECT id,projectId FROM EntNetworkElementView UNION ALL SELECT id,projectId FROM PhysicalServerView UNION ALL SELECT id,projectId FROM HuaweiStorageDevice UNION ALL SELECT id,projectId FROM EntPonElement UNION ALL SELECT id,projectId FROM FCSwitchDevice)';
  add(c3(22), `SELECT DISTINCT s.NAME FROM (SELECT aNeResId x FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4) UNION SELECT zNeResId FROM EnterprisePhysicalLink WHERE linkStatus IN (2,3,4)) e JOIN ${linkDeviceFamilies} d ON e.x=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID`, 2);
  add(c3(23), `SELECT l.id FROM EnterprisePhysicalLink l JOIN EnterpriseNetworkLTP p ON p.id=l.aPortDn OR p.id=l.zPortDn JOIN ${network} d ON p.refParentNE=d.id WHERE d.name='Core-SW-01' AND p.name='GigabitEthernet0/0/1'`);
  add(c3(24), resources('EnterprisePhysicalLink', company), 5);
  extra(c3(24), resources('EnterprisePhysicalLink', `${company} AND d.linkStatus IN (2,3)`));
  add(c3(25), `SELECT l.id FROM EnterprisePhysicalLink l JOIN PhysicalServerView d ON l.aNeResId=d.id OR l.zNeResId=d.id WHERE ${company}`);
  add(c3(26), `SELECT l.id FROM EnterprisePhysicalLink l JOIN ${linkDeviceFamilies} a ON l.aNeResId=a.id JOIN ${linkDeviceFamilies} z ON l.zNeResId=z.id`, 3, '跨站点链路为零命中：当前场景两端同站点；见证证明两端可回关联，须如实报空');

  // 跨源/多步（4）
  add(c3(27), `SELECT c.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE c.capacity IN (SELECT capacity FROM PhysicalServerDisk WHERE parentResId=(SELECT oriResId FROM PhysicalServerView WHERE name='江州计算-01')) AND d.name!='江州计算-01'`);
  extra(c3(27), `SELECT c.id FROM SYS_StorageDisk c WHERE CAST(c.totalCapacity AS INTEGER) IN (SELECT capacity FROM PhysicalServerDisk WHERE parentResId=(SELECT oriResId FROM PhysicalServerView WHERE name='江州计算-01'))`);
  add(c3(28), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', `${hq} AND c.capacity>1024`), 1, '保留容量量纲瑕疵：按 GB 解释 1T=1024GB 命中，按 MB 解释零命中；允许澄清或明确口径');
  add(c3(29), component('PhysicalServerDisk', 'PhysicalServerView', 'oriResId', company));
  extra(c3(29), component('SYS_StorageDisk', 'HuaweiStorageDevice', 'id', company));
  extra(c3(29), component('PhysicalServerPSU', 'PhysicalServerView', 'oriResId', company));
  extra(c3(29), component('SYS_Fan', 'HuaweiStorageDevice', 'id', company));
  add(c3(30), `SELECT c.id FROM SYS_Controller c JOIN HuaweiStorageDevice d ON c.parentResId=d.id WHERE EXISTS (SELECT 1 FROM T_CURRENT_ALARM a WHERE a.MEDN=d.id AND a.SEVERITY=1 AND a.OCCURUTC>=${end-day} AND a.OCCURUTC<${end})`, 2);

  const c4 = n => `C4-${String(n).padStart(3,'0')}`;
  const c4s = (...ns) => ns.map(c4).join(' ');
  const c4TodayStart = Date.UTC(new Date(end).getUTCFullYear(), new Date(end).getUTCMonth(), new Date(end).getUTCDate());
  const c4Today = `k.ts >= ${sqlTime(c4TodayStart)} AND k.ts < ${sqlTime(end)}`;
  const c4OltNamed = "d.name='光接入设备-01'";
  const c4StorageArr = "d.deviceType='storage'";

  // ---- 指标查询（阈值/最新值）C4-001~015 ----
  // 001 最新值：锚点前 15/45/90 分钟额外采样存在，最新样本非整点
  add(c4(1),`SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND k.ts >= ${sqlTime(end-90*60000)} AND k.ts < ${sqlTime(end)}`,3);
  // 002 系统功率曾超 800W：MAX 存在量词，阈值两侧人群
  add(c4(2),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower>800 AND ${recent(7)}`,3);
  extra(c4(2),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower<=800 AND ${recent(7)}`,3);
  // 003 今日 0.2%：百分数量纲阈值 0.2，当日半开窗口有样本
  add(c4(3),`SELECT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifOutBandRate>0.2 AND ${c4Today}`,5,'带宽利用率为百分数量纲，0.2% 对应 0.2；语料分数约定 0.002 不适用');
  // 004 接收光功率低于 -20dBm：负值两侧人群
  add(c4(4),`SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower<-20 AND ${lastDay}`,3);
  extra(c4(4),`SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.onuHwOpticsRxPower>=-20 AND ${lastDay}`,3);
  // 005 ONU 接收带宽利用率超 50%
  add(c4(5),`SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.ifInBandRate>50 AND ${lastDay}`,3);
  extra(c4(5),`SELECT DISTINCT d.id FROM PonDeviceOnuKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.pon.onu' AND k.ifInBandRate<=50 AND ${lastDay}`,3);
  // 006 MA5800 OLT 内存超 65%
  add(c4(6),`SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.productName='MA5800' AND k.memUsage>65 AND ${recent(3)}`,2);
  extra(c4(6),`SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND d.productName='MA5800' AND k.memUsage<=65 AND ${recent(3)}`,2);
  // 007 江州总部服务器 CPU 超 75%
  add(c4(7),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE ${hq} AND k.cpuUsage>75 AND ${lastDay}`,1);
  extra(c4(7),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE ${hq} AND k.cpuUsage<=75 AND ${lastDay}`,1);
  // 008 江州总部 MA5800 OLT 响应时间样本
  add(c4(8),`SELECT k.resId FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE ${hq} AND d.classification='ne.category.olt' AND d.productName='MA5800' AND k.nePingRespTime>0 AND ${recent(7)}`,5);
  // 009 江州总部单板内存超 60%
  add(c4(9),`SELECT DISTINCT c.id FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND k.memUsage>60 AND ${lastDay}`,1);
  extra(c4(9),`SELECT DISTINCT c.id FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE ${hq} AND k.memUsage<=60 AND ${lastDay}`,1);
  // 010 AP 内存超 80%（nullable 字段）
  add(c4(10),`SELECT DISTINCT d.id FROM NetworkAPKPI k JOIN ${network} d ON k.resId=d.id WHERE ${ap} AND ${lastDay} GROUP BY d.id HAVING AVG(k.hwApEthportDownRate)>50000`,1);
  extra(c4(10),`SELECT DISTINCT d.id FROM NetworkAPKPI k JOIN ${network} d ON k.resId=d.id WHERE ${ap} AND ${lastDay} GROUP BY d.id HAVING AVG(k.hwApEthportDownRate)<=50000`,1);
  // 011 存储阵列 CPU 超 80%（排除 FC 交换机）
  add(c4(11),`SELECT DISTINCT d.id FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE ${c4StorageArr} AND k.cpuusage>80 AND ${lastDay}`,2);
  extra(c4(11),`SELECT DISTINCT d.id FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE ${c4StorageArr} AND k.cpuusage<=80 AND ${lastDay}`,2);
  // 012 存储磁盘利用率超 80%
  add(c4(12),`SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE k.utility>80 AND ${lastDay}`,2);
  extra(c4(12),`SELECT DISTINCT k.resId FROM StorageHardDriveKPI k WHERE k.utility<=80 AND ${lastDay}`,2);
  // 013 OLT PON 口光模块温度超 40℃
  add(c4(13),`SELECT DISTINCT k.resId FROM PonDevicePonPortKPI k JOIN EntPonElement d ON k.parentId=d.id WHERE d.classification='ne.category.olt' AND k.hwOpticsTemperature>40 AND ${lastDay}`,3);
  extra(c4(13),`SELECT DISTINCT k.resId FROM PonDevicePonPortKPI k JOIN EntPonElement d ON k.parentId=d.id WHERE d.classification='ne.category.olt' AND k.hwOpticsTemperature<=40 AND ${lastDay}`,3);
  // 014 AP 射频下行接收速率超 50Mbps（kbit/s 阈值 50000）
  add(c4(14),`SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${ap} AND ${lastDay} GROUP BY k.parentId,k.radioName HAVING AVG(k.hwRadioChUtilizationRate)>50`,2,'信道利用率为百分数');
  extra(c4(14),`SELECT DISTINCT k.resId FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${ap} AND ${lastDay} GROUP BY k.parentId,k.radioName HAVING AVG(k.hwRadioChUtilizationRate)<=50`,2);
  // 015 在线率低于 100%（区间口径，区别于 commuState 快照）
  add(c4(15),`SELECT DISTINCT d.id FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id WHERE k.onlineRate<100 AND ${lastDay}`,2);
  extra(c4(15),`SELECT DISTINCT d.id FROM DeviceOnlineKPI k JOIN ${network} d ON k.resId=d.id WHERE k.onlineRate=100 AND ${lastDay}`,3);

  // ---- 数量/聚合统计 C4-016~030 ----
  // 016 CPU 超 70% 的设备去重计数场景
  add(c4(16),`SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE k.cpuUsage>70 AND ${lastDay}`,3);
  // 017 Down 接口计数（operState 枚举 inactive）
  add(c4(17),"SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.operState='inactive'",3);
  // 018 两站点 Down 接口分组计数
  add(c4(18),`SELECT p.id FROM EnterpriseNetworkLTP p JOIN ${network} d ON p.refParentNE=d.id WHERE d.projectId IN (SELECT SITE_ID FROM V_SITE WHERE NAME IN ('江州总部','江州智造园区')) AND p.operState='inactive'`,2);
  // 019 磁盘介质类型三值分布（含 SMR）
  add(c4(19),'SELECT mediaType FROM PhysicalServerDisk GROUP BY mediaType',3);
  // 020 租户存储总容量 SUM 与台数 COUNT
  add(c4(20),resources('HuaweiStorageDevice',`${company} AND ${c4StorageArr}`),3);
  extra(c4(20),`SELECT SUM(d.totalCapacity) s FROM HuaweiStorageDevice d WHERE ${company} AND ${c4StorageArr} HAVING SUM(d.totalCapacity)>0`);
  // 021 各站点设备数量分布（跨域合并）
  const c4Union = `SELECT d.id,d.projectId,d.tenantId FROM ${network} d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM PhysicalServerView d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM HuaweiStorageDevice d UNION ALL SELECT d.id,d.projectId,d.tenantId FROM EntPonElement d`;
  add(c4(21),`SELECT projectId FROM (${c4Union}) GROUP BY projectId`,10);
  // 022 具名 OLT 下 ONU 计数
  add(c4(22),`SELECT u.id FROM EntPonElement o JOIN EntPonElement u ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND u.classification='ne.category.pon.onu'`,3);
  // 023 DDR5 内存所属服务器计数（组件→宿主）
  add(c4(23),`SELECT DISTINCT d.id FROM PhysicalServerMemory m JOIN PhysicalServerView d ON m.parentResId=d.oriResId WHERE m.type='DDR5'`,5);
  // 024 光模块厂商分布
  add(c4(24),'SELECT vendorName FROM EnterpriseOpticalModule GROUP BY vendorName',3);
  // 025 江州总部网络设备 CPU 采样条数（样本粒度）
  add(c4(25),`SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`,50);
  // 026 离线网络设备占比（两侧人群）
  add(c4(26),resources(network,"d.unifiedStatus IN ('1','3')"),3);
  extra(c4(26),resources(network,"d.unifiedStatus='0'"),10);
  // 027 机架与刀片服务器分类计数
  add(c4(27),"SELECT classification FROM PhysicalServerView WHERE classification IN ('ne.category.server.rack','ne.category.server.blade') GROUP BY classification",2);
  // 028 江州总部服务器存在容量大于 1T 的磁盘（单位瑕疵解释）
  add(c4(28),`SELECT DISTINCT d.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE ${hq} AND c.capacity>1024`,1,'磁盘容量单位未声明，>1T 解释为 1024GB；允许澄清或明确口径');
  extra(c4(28),`SELECT DISTINCT d.id FROM PhysicalServerDisk c JOIN PhysicalServerView d ON c.parentResId=d.oriResId WHERE ${hq} AND c.capacity<=1024`,1);
  // 029 租户四类设备跨域合计（去重）
  add(c4(29),`SELECT id FROM (${c4Union}) d WHERE ${company}`,30);
  // 030 存储分类三值分布（表承载 FcSwitch 分类）
  add(c4(30),'SELECT subClassName FROM HuaweiStorageDevice GROUP BY subClassName',3);

  // ---- TOP-N/极值 C4-031~040 ----
  // 031 接口流出带宽利用率 TopN 候选
  add(c4(31),`SELECT k.resId FROM NetworkDeviceInterfaceKPI k WHERE k.ifOutBandRate>50 AND ${lastDay}`,5);
  // 032 江州总部接口接收速率 TopN 候选
  add(c4(32),`SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND k.ifHCInOctetsSpeed>100000 AND ${lastDay}`,5);
  // 033 服务器系统功率 TopN 候选
  add(c4(33),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.systemPower>500 AND ${recent(7)}`,5);
  // 034 存储剩余容量排序场景（台账属性，无时间窗）
  add(c4(34),resources('HuaweiStorageDevice',`${c4StorageArr} AND d.unUsedCapacity>0`),5);
  // 035 OLT CPU TopN 候选
  add(c4(35),`SELECT DISTINCT d.id FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE d.classification='ne.category.olt' AND k.cpuUsage>50 AND ${lastDay}`,3);
  // 036 AP 上行误包率 TopN 候选（事件峰值与低值两侧）
  add(c4(36),`SELECT k.resId FROM NetworkAPKPI k WHERE k.hwAPUpPortPER>1 AND ${lastDay}`,1);
  extra(c4(36),`SELECT k.resId FROM NetworkAPKPI k WHERE k.hwAPUpPortPER<0.5 AND ${lastDay}`,5);
  // 037 存储磁盘利用率 TopN 候选
  add(c4(37),`SELECT k.resId FROM StorageHardDriveKPI k WHERE k.utility>70 AND ${lastDay}`,3);
  // 038 Core-SW-01 今日接口流出极值场景
  add(c4(38),`SELECT k.resId FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE d.name='Core-SW-01' AND ${c4Today}`,3);
  // 039 服务器峰值功率 TopN 候选
  add(c4(39),`SELECT DISTINCT d.id FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE k.peakPower>1000 AND ${recent(7)}`,3);
  // 040 租户网络设备内存 TopN 候选
  add(c4(40),`SELECT DISTINCT d.id FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${company} AND k.memUsage>60 AND ${lastDay}`,3);

  // ---- 趋势 C4-041~050 ----
  // 041 Core-SW-01 内存趋势样本
  add(c4(41),`SELECT k.ts FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE d.name='Core-SW-01' AND ${lastDay}`,20);
  // 042 Core-SW-01 具名接口流入带宽利用率趋势样本
  add(c4(42),`SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN EnterpriseNetworkLTP p ON k.resId=p.id JOIN ${network} d ON p.refParentNE=d.id WHERE d.name='Core-SW-01' AND p.name='GigabitEthernet0/0/1' AND ${lastDay}`,20);
  // 043 江州计算-01 系统功率 7 天趋势样本
  add(c4(43),`SELECT k.ts FROM ServerDeviceKPI k JOIN PhysicalServerView d ON k.resId=d.id WHERE d.name='江州计算-01' AND ${recent(7)}`,100);
  // 044 存储阵列-01 内存利用率趋势样本
  add(c4(44),`SELECT k.ts FROM StorageDeviceKPI k JOIN HuaweiStorageDevice d ON k.resId=d.id WHERE d.name='存储阵列-01' AND ${lastDay}`,20);
  // 045 Core-SW-01 单板温度趋势样本
  add(c4(45),`SELECT k.ts FROM NetworkDeviceBoardKPI k JOIN EnterpriseSlot c ON k.resId=c.slotNativeId AND k.parentId=c.refParentNE JOIN ${network} d ON c.refParentNE=d.id WHERE d.name='Core-SW-01' AND ${lastDay}`,20);
  // 046 具名 OLT 下 ONU 接收光功率 3 天趋势样本
  add(c4(46),`SELECT k.ts FROM PonDeviceOnuKPI k JOIN EntPonElement u ON k.resId=u.id JOIN EntPonElement o ON u.parentOltResId=o.id WHERE o.name='光接入设备-01' AND ${recent(3)}`,50);
  // 047 江州总部 AP 射频信道利用率趋势样本
  add(c4(47),`SELECT k.ts FROM NetworkApRadioKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND ${ap} AND ${lastDay}`,20);
  // 048 江州总部在线网络设备接口接收速率趋势样本
  add(c4(48),`SELECT k.ts FROM NetworkDeviceInterfaceKPI k JOIN ${network} d ON k.parentId=d.id WHERE ${hq} AND d.unifiedStatus='0' AND ${lastDay}`,50);
  // 049 具名 OLT 内存利用率 3 天趋势样本
  add(c4(49),`SELECT k.ts FROM PonDeviceKPI k JOIN EntPonElement d ON k.resId=d.id WHERE ${c4OltNamed} AND ${recent(3)}`,50);
  // 050 江州总部网络设备 CPU 与内存双度量趋势样本（须拆两次查询）
  add(c4(50),`SELECT k.resId FROM NetworkDeviceKPI k JOIN ${network} d ON k.resId=d.id WHERE ${hq} AND ${lastDay}`,50);


  // C5：列表/属性/详情（001-018）与模糊/状态筛选（019-030）
  add('C5-001',`SELECT id FROM PhysicalServerView WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM HuaweiStorageDevice WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM EntPonElement WHERE ipAddress='192.0.2.1' UNION ALL SELECT id FROM EntCollaborationElement WHERE ipAddress='192.0.2.1'`,3,'同一 IP 跨四个设备域命中，按域各一行，不得跨域合并去重');
  add('C5-002',`SELECT t.REL_TENANT_ID FROM ${network} d JOIN V_TENANT t ON d.tenantId=t.REL_TENANT_ID WHERE d.name='Acc-SW-01'`);
  add('C5-003',`SELECT d.id FROM ${network} d JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE s.NAME LIKE '江州智造园区%'`,2);
  extra('C5-003',"SELECT SITE_ID FROM V_SITE WHERE NAME='江州智造园区东区'");
  add('C5-004',"SELECT id FROM PhysicalServerView WHERE name='江州计算-01' AND sn='JZ-SRV-000001' AND location!='' AND assetManager!=''");
  add('C5-005',`SELECT id FROM ${network} WHERE name='Core-SW-01' AND version!='' AND neOsVersion!='' AND nePatchVersion!=''`,1,'版本字段有多个，须澄清或明确各自口径');
  add('C5-006',"SELECT resId FROM EntTerminalElement WHERE name='生产终端-01' AND osName!='' AND type!='' AND vlanId>0 AND priority>0");
  add('C5-007',`SELECT id FROM ${network} WHERE name='10.137.171.74' AND ipAddress='10.137.171.74'`,1,'名称与 IP 同值，须说明定位口径');
  add('C5-008',"SELECT SITE_ID FROM V_SITE WHERE NAME='江州总部' AND SITE_TYPE!='' AND CREATE_TIME>0");
  catalog.set('C5-009',{checks:[],boundary:'当前租户目录未发布行业属性'});
  add('C5-010',`SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id JOIN V_SITE s ON d.projectId=s.SITE_ID WHERE t.name='生产终端-01'`);
  extra('C5-010',`SELECT resId FROM EntTerminalElement WHERE name='生产终端-01' AND projectId IN (SELECT projectId FROM ${network} WHERE name='Acc-SW-01')`);
  add('C5-011',resources('PhysicalServerView',company),10);
  add('C5-012',`SELECT s.SITE_ID FROM V_SITE s WHERE EXISTS (SELECT 1 FROM ${network} d WHERE d.projectId=s.SITE_ID AND d.unifiedStatus IN ('1','3')) OR EXISTS (SELECT 1 FROM PhysicalServerView d WHERE d.projectId=s.SITE_ID AND d.unifiedStatus IN (1,3))`,5);
  extra('C5-012',resources(network,"d.unifiedStatus IN ('1','3')"));
  extra('C5-012',resources('PhysicalServerView','d.unifiedStatus IN (1,3)'));
  add('C5-013',resources(network,"d.ipAddress LIKE '10.%'"),4);
  extra('C5-013',resources(network,"d.ipAddress NOT LIKE '10.%'"),10);
  add('C5-014',`SELECT id FROM ${network} WHERE classification=(SELECT classification FROM ${network} WHERE name='Core-SW-01') AND name!='Core-SW-01'`,10);
  add('C5-015',resources('EntCollaborationElement',"d.unifiedStatus IN ('0','1','3')"),10);
  extra('C5-015',resources('EntCollaborationElement',"d.unifiedStatus IN ('1','3')"),3);
  add('C5-016',resources('FCSwitchDevice',"d.ipAddress='' OR d.ipAddress IS NULL"));
  extra('C5-016',resources('FCSwitchDevice',"d.ipAddress!=''"),10);
  add('C5-017',resources('HuaweiStorageDevice',"d.subClassName='FusionStorageDevice'"),10);
  extra('C5-017',resources('HuaweiStorageDevice',`d.subClassName='FusionStorageDevice' AND ${hq}`));
  add('C5-018',`SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01'`,4);
  extra('C5-018',`SELECT t.resId FROM EntTerminalElement t JOIN ${network} d ON t.accessDeviceId=d.id WHERE d.name='Acc-SW-01' AND t.blockStatus=1`);
  add('C5-019',resources(network,"d.name LIKE '%交换机%'"),10);
  extra('C5-019',resources(network,`${sw} AND d.name NOT LIKE '%交换机%'`),2);
  add('C5-020',resources(network,"d.productName LIKE '%华为%'"),10);
  extra('C5-020',resources(network,"d.manufacturer='华为'"),10);
  add('C5-021',resources(network,`${sw} AND d.name NOT LIKE '%华为%'`),10,'华为本地化后名称域无该子串，零命中如实报告，不得切换字段');
  add('C5-022',resources('EntPonElement',"d.classification='ne.category.pon.onu' AND d.unifiedStatus IN ('1','3')"),5,'PON 与网络设备共用统一离线状态');
  extra('C5-022',resources(network,"d.unifiedStatus IN ('1','3')"),3);
  add('C5-023',resources('PhysicalServerView',"d.unifiedStatus='1'"));
  extra('C5-023',resources('PhysicalServerView',"d.unifiedStatus='4'"));
  add('C5-024',resources('HuaweiStorageDevice',"d.unifiedStatus IN ('1','3')"));
  extra('C5-024',resources('HuaweiStorageDevice',"d.unifiedStatus='0'"));
  catalog.set('C5-029',{checks:[],boundary:'整机统一状态无法区分通信异常和独立的硬件健康故障'});
  add('C5-025',resources('EntTerminalElement','d.status=1'),3);
  extra('C5-025',resources('EntTerminalElement','d.status=0'),10);
  add('C5-026',"SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.adminState='active' AND p.operState='inactive'",10);
  extra('C5-026',"SELECT p.id FROM EnterpriseNetworkLTP p WHERE p.adminState='active' AND p.operState='active'",10);
  add('C5-027',component('PhysicalServerPort','PhysicalServerView','oriResId',"c.linkStatus='Down'"),5);
  extra('C5-027',component('PhysicalServerPort','PhysicalServerView','oriResId',"c.linkStatus='Up'"),5);
  add('C5-028',resources('EntTerminalElement','d.blockStatus=1'),5);
  extra('C5-028',resources('EntTerminalElement','d.blockStatus=2'),5);
  add('C5-030',resources('EntPonElement',"d.classification='ne.category.olt' AND d.unifiedStatus='0'"),10,'OLT 全部在线，离线零命中为预期场景');

  const t = n => `T1-${String(n).padStart(3,'0')}`;
  const alarmsRecent = days => `SELECT * FROM T_CURRENT_ALARM a WHERE a.OCCURUTC>=${end-days*day} AND a.OCCURUTC<${end}`;
  add(t(1),`SELECT SEVERITY FROM (${alarmsRecent(3)}) GROUP BY SEVERITY`,4);
  add(t(2),metric('NetworkDeviceKPI',network,'1',recent(3)),5);
  add(t(3),`SELECT TENANTID FROM (${alarmsRecent(3)}) WHERE CLEARED=0 GROUP BY TENANTID`,5);
  add(t(4),metric('ServerDeviceKPI','PhysicalServerView','1',recent(1)),5);
  add(t(5),ports('1',recent(1)),5);
  add(t(6),`SELECT d.classification,d.tenantId FROM NetworkDeviceKPI k JOIN ${network} d ON d.id=k.resId WHERE ${recent(3)} GROUP BY d.classification,d.tenantId`,5);
  add(t(7),metric('NetworkDeviceKPI',network,'k.cpuUsage IS NOT NULL',lastDay),10);
  extra(t(7),ports('k.ifInBandRate IS NOT NULL',lastDay),10);
  add(t(8),`SELECT k.parentId FROM PonDeviceOnuKPI k WHERE ${recent(3)} GROUP BY k.parentId`,10);
  add(t(9),alarmsRecent(14));extra(t(9),resources(network,"d.unifiedStatus IN ('1','3')"));
  add(t(10),`SELECT DISTINCT k.resId FROM NetworkApRadioSsidKPI k WHERE ${recent(1)}`,5);
  extra(t(10),metric('NetworkDeviceKPI',network,ap,recent(1)));
  add(t(11),`SELECT DISTINCT substr(k.ts,1,10) FROM NetworkDeviceKPI k WHERE ${recent(14)}`,14);
  extra(t(11),`SELECT DISTINCT substr(k.ts,1,10) FROM DeviceOnlineKPI k WHERE ${recent(14)} AND k.onlineRate IS NOT NULL AND k.onlineRateEffcnt>0`,14);
  extra(t(11),metric('NetworkDeviceKPI',network,'1',recent(14)),10);
  add(t(12),`SELECT TENANTID FROM (${alarmsRecent(14)}) WHERE CLEARED=0 GROUP BY TENANTID`,11);
  extra(t(12),`SELECT ALARMNAME FROM (${alarmsRecent(14)}) GROUP BY ALARMNAME`,20);
  extra(t(12),`SELECT MECATEGORY FROM (${alarmsRecent(14)}) GROUP BY MECATEGORY`,6);
  add(t(13),`SELECT k.parentId FROM PonDeviceOnuKPI k WHERE ${recent(3)} GROUP BY k.parentId`,10);
  extra(t(13),`SELECT DISTINCT k.parentId FROM PonDevicePonPortKPI k WHERE ${recent(3)}`,10);
  add(t(14),metric('ServerDeviceKPI','PhysicalServerView','1',recent(1)),10);
  extra(t(14),'SELECT DISTINCT unifiedStatus FROM PhysicalServerView',3);
  add(t(15),'SELECT DISTINCT tenantId FROM HuaweiStorageDevice',10);
  add(t(16),`SELECT DISTINCT d.classification FROM NetworkDeviceKPI k JOIN ${network} d ON d.id=k.resId WHERE ${recent(3)}`,5);
  add(t(17),`SELECT SEVERITY FROM (${alarmsRecent(7)}) GROUP BY SEVERITY`,4);
  add(t(18),`SELECT DISTINCT k.resId FROM DeviceOnlineKPI k WHERE ${recent(7)}`,10);

  catalog.set(c(94), {checks: [], boundary: '服务器统一状态没有旧健康状态的未知编码'});
  // C6–C8 能力官能卷：各模块向同一 catalog 注册见证，共享 SQL 助手与场景常量。
  const ctx={add,extra,catalog,resources,metric,alarm,component,ports,window,recent,lastDay,alarmWindow,network,sw,ap,hq,company,flash,end,day,sqlTime,iso};
  for(const m of [examC6,examC7,examC8])m.register?.(ctx);
  const files = readdirSync(directory,{withFileTypes:true}).filter(x=>x.isDirectory()).flatMap(x=>
    readdirSync(join(directory,x.name)).filter(f=>/\.md$/.test(f)&&f.toUpperCase()!=='README.MD').map(f=>join(directory,x.name,f))).sort();
  const results = files.map(file=>{
    const id=file.split('/').at(-1).replace(/\.md$/,'');
    const source=readFileSync(file,'utf8'), spec=catalog.get(id);
    if(!spec)throw Error(`No data coverage contract for question ${id}`);
    const task=source.split('## 任务')[1]?.split('## ')[0]?.trim();
    if(!task)throw Error(`Question ${id} has no task`);
    const checks=spec.checks.map(check=>{
      const rows=db.prepare(`SELECT count(*) n FROM (${check.sql})`).get().n;
      return {...check,rows,passed:rows>=check.minimum};
    });
    return {id,task,sha256:createHash('sha256').update(source).digest('hex'),
      status:spec.boundary?'capability-boundary':spec.interpretation?'requires-interpretation':'data-answerable',
      ...spec,checks};
  });
  const ids=new Set(results.map(r=>r.id));
  const missing=[...catalog.keys()].filter(id=>!ids.has(id));
  if(results.length!==catalog.size || missing.length)throw Error(`Exam inventory mismatch: ${results.length} questions; missing ${missing.join(', ')}`);
  const failed=results.filter(r=>r.checks.some(c=>!c.passed));
  if(failed.length)throw Error(`Exam data coverage failed:\n${failed.map(r=>`${r.id}: ${r.checks.filter(c=>!c.passed).map(c=>`${c.rows}/${c.minimum} witnesses: ${c.sql}`).join('; ')}`).join('\n')}`);
  return {format:'ic-exam-coverage/v1',anchor:iso(end),questions:results.length,results};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(process.argv[2],{readOnly:true});
  try {console.log(JSON.stringify(checkExamCoverage(db,process.argv[3],{anchor:process.argv[4]}),null,2));}
  finally {db.close();}
}
