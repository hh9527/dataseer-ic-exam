# RFC-0001：IC 测评数据构造架构重构

| 项目 | 内容 |
|---|---|
| 状态 | 已实施（Implemented） |
| 适用范围 | `data/ic/` 数据生成、一致性校验、逐题见证覆盖与 `tests/` 对应测试 |
| 前置依赖 | 消费显式传入的 `generation-contract.json`（`icloud-generation-contract/v1`）与 `source_catalog.json` |

## 摘要

当前 `data/ic/` 以卷级插件（`exam-c6.mjs`、`exam-c7.mjs`、`exam-c8.mjs`）接入共享数据管线，虽然缓解了多智能体并行编辑时的文件冲突，但将核心的数据耦合转移到了共享可变状态与隐式时序之中。本 RFC 提出以「数据三层分离 + 增量声明式构造 + 运行时所有权账本 + 单一真相源注册表」重构 IC 测评数据构造架构，以机制取代口头约定，系统性消除顺序耦合、背景池耗尽、跨表状态分裂与守卫弱化问题，为后续持续扩展新考卷提供可隔离、可验证的演进基座。

## 1. 背景与问题诊断

### 1.1 架构层面问题

在 `data/ic/generate.mjs`、`data/ic/icloud-exam-profile.mjs`、`data/ic/coverage.mjs`、`data/ic/exam-c6.mjs`、`data/ic/exam-c7.mjs`、`data/ic/exam-c8.mjs` 及 `tests/icloud-exam.test.mjs` 的协同设计中，存在七类结构性问题：

1. **共享 fixture 与顺序耦合**：`C6 → C7 → C8` 在资源与告警阶段串行原地修改同一份 `rows` 与 `alarms`，正确性依赖固定执行顺序与各卷自觉避让；例如 `exam-c7.mjs` 将跨租户背景设备改归公司租户，既隐式改变了 C6 已布置完成的公司租户分布，若调换为 `C7 → C6` 还会导致 C6 误迁移该冲突设备
2. **背景资源零和瓜分**：在 `--resources 150 --tenants 30` 下，公司租户每表仅分得约 15 台设备，C1–C5 占用约 9–10 台后池近耗尽，迫使 `exam-c6.mjs` 将多个考点硬叠到同一物理行（如单台设备同时承担单一厂商站点、`LSW` 短码与同名设备三个角色），`exam-c8.mjs` 则在最后 11 行（`0140..0150`）中硬抢 6 台交换机，无法支撑卷数继续增长
3. **隐式跨卷依赖**：卷间与既有 C1–C5 基座存在大量未在接口中声明的牵制（如 C6 须为 `C1-002/005` 与 `C8-009` 手动保留总部在线交换机，C6 批量改写园区设备厂商/状态依赖 `generate.mjs` 固定的 `[switch, router0, router1]` 顺序，C7/C8 大量依赖 `Core-SW-01`、`Acc-SW-01`、默认 `createTime` 与 `examExtraTimes`）
4. **约定缺乏强制约束**：`icloud-exam-profile.mjs` 的 `protectedRows` 在返回后即丢弃，各卷只能各自维护不一致的避让谓词，依赖 `C6-`/`C7-` 前缀、`/^园区交换机-/` 默认中文名、`remark` 业务列打标、`0140` 尾部 ID 分界以及硬编码数组下标（`FCSwitchDevice[1]`、`terminals[4]`、`olts[12]`、`onus[60]`、`servers[30]`、`fans[20]/[21]`、`links[10]`），极易随 `--seed`、`--resources` 或 `--tenants` 漂移而失效
5. **钩子时序隐式化**：`generate.mjs` 存在 9 个强有序阶段，但插件仅暴露位于端口/光模块/链路派生之后的 `applyAssets` 与背景告警之后的 `applyAlarms`，既导致插件无法干净追加新资产，又缺失 KPI 覆写钩子（迫使 `exam-c6.mjs` 用 `net.indexOf(r) % 3 === 0` 窥探波形高载档实现细节），且 `EnterpriseFrame.at(-1).remark = null` 在全部插件之后执行，随时可能抹除标记
6. **守卫弱化与真相源冗余**：`coverage.mjs` 将题量守卫从绝对数改为 `results.length !== catalog.size`，在已有双向子集校验的前提下退化为恒真自洽校验；题量分散在题库目录、`exam-c6/c7/c8.mjs` 的 `count`、`tests/icloud-exam.test.mjs` 的 `282 + ...` 以及多处 README 中（仓库根 `README.md` 已滞后漂移）；卷列表 `[examC6, examC7, examC8]` 在 3 个文件 4 处硬编码重复；反例验证依赖 `e.message.includes(question)` 字符串子串匹配，缺乏结构化断言
7. **可维护性下降**：A1–C5/T1 与 C6–C8 采用两套不对称组织方式，单题数据成因须跨 5 个以上文件追溯；`applyAlarms` 样板在三处复制；单卷失败即清空整个暂存目录，缺乏按卷隔离、定位与独立验证能力

### 1.2 已暴露的隐性缺陷

上述架构问题已经在当前实现中引发五项可直接复现的缺陷：

| 编号 | 缺陷现象 | 直接成因 |
|---|---|---|
| D1 | 在声明合法的最小规模 `--resources 120` 下构建 100% 崩溃 | `exam-c8.mjs` 硬编码筛选 `id >= '*-0140'`，该区间在 `resources < 146` 时根本不存在或数量不足 |
| D2 | 更换 `--anchor-utc`（非 `2026-11-25`）时 `C8-037` 必败或触犯告警时间校验 | `exam-c8.mjs` 的 `applyAlarms` 将跨日告警写死为绝对时间 `Date.UTC(2026, 10, 24, 23, 50)` 与 `Date.UTC(2026, 10, 25, 0, 10)` |
| D3 | `--exam-profile` 下出现多处静默跨表状态分裂 | `applyAssets` 位于端口、链路、子部件继承之后：C6 迁移改名设备并转类为 UPS/打印机后，链路冗余名/站点陈旧且 UPS/打印机保留 4 个以太口；C6 改 `zeroUsed.tenantId` 与 C7 改 `conflict.tenantId` 后，下属磁盘/端口/光模块仍留在旧租户 |
| D4 | C8 避让逻辑漏排 `江州总部` | `exam-c8.mjs` 的 `parkSites` 未包含 `江州总部`，且其 `claimed` 检查 `remark` 而 C6 从未写 `remark`，若总部背景交换机 ID 落入 `>= 0140` 会被静默覆写 |
| D5 | C8 跨日告警缺失 `ENDUTC` 赋值 | `exam-c8.mjs` 复制告警构造样板时漏设 `ENDUTC`，导致已清除告警的 `ENDUTC` 与 `CLEARUTC` 不一致 |

## 2. 设计目标与非目标

### 2.1 设计目标

- **机制化隔离**：通过数据分层、增量构造与运行时所有权账本，让跨卷冲突、基座越界修改与不合法参数在构建期立即显式失败
- **参数健壮性**：完整考卷在 `--resources >= 120`、任意合法 `--seed`、合法 `--tenants` 与覆盖固定日期题的任意 `--anchor-utc` 下均可稳定生成并通过全量校验
- **确定性与跨卷无扰动**：相同输入复现逐字节一致的 `icloud.sqlite`，且新增考卷不改变既有考卷实体的背景分布、KPI 波形与背景告警
- **单一真相源与精准验证**：卷列表、题量守卫、结构化见证结果与反例断言收敛为单一真相源，消除恒真守卫与文本子串匹配
- **单卷可隔离开发与验收**：支持按卷（含自动解析依赖）生成与覆盖校验，支撑多作者与多智能体并行开发 C9、C10 等后续考卷

### 2.2 非目标

- **不改为物理分库**：IC Agent 测评需要在一个包含真实背景分布的统一 `icloud.sqlite` 中跨卷作答，本设计保持单库输出，不拆分为每卷独立数据库
- **不引入外部运行时依赖**：继续仅使用 Node.js 22.13+ 内置模块（`node:sqlite`、`node:crypto` 等）
- **不改写输入契约协议**：继续显式消费 `icloud-generation-contract/v1` 与 `source_catalog.json`，不访问模型仓库源码
- **不改变既有题目语义**：迁移过程中保持既有 394 道题的考核语义与见证口径等价

## 3. 总体架构设计

### 3.1 数据三层模型

将数据库实体划分为三个职责清晰、权限受控的层级：

| 层级 | 名称 | 构造策略 | 可变性与隔离机制 |
|---|---|---|---|
| **Tier 0** | 背景世界（`BackgroundWorld`） | 纯按 `seed` 与规模参数生成的多租户统计总体、背景波形、停机事件与背景告警 | 考卷默认只读不修改；确需复用背景行时须经 `ledger.claim()` 显式锁定 |
| **Tier 1** | 共享基座（`SharedBaseline`） | 统一构造跨卷共享的具名租户、站点、设备、链路与基准告警（如 `江州总部`、`Core-SW-01`、`Acc-SW-01`、`生产终端-01`） | 构建完成后冻结并登记至 `OwnershipLedger`，对后续卷以只读句柄 `ctx.shared` 暴露，禁止跨卷篡改 |
| **Tier 2** | 卷专属场景（`VolumeFixtures`） | 各卷通过 `ScenarioBuilder` **增量追加**带卷命名空间前缀的专属实体、链路、告警与指标覆写 | 归属单卷独占，受 `OwnershipLedger` 与行级快照守卫保护，卷间顺序无关 |

采用「增量追加优先」后，C6 的空载/单厂商/排名/高载/同名站点与设备、稀有类别与状态分桶，C7 的同名跨域、重复 MAC 终端、PON `sn/esn`、跨族链路、父子站点与归属冲突，以及 C8 的匹配/空值/生命周期时间/跨日告警，全部可以由各自专属追加实体干净承载，不再挤占固定背景池，也无需将多个考点硬叠到同一物理行。

### 3.2 显式分阶段管线

将 `generate.mjs` 的隐式 9 阶段重构为显式契约化的 8 阶段管线，核心变化是将卷构造前移至关系/端口/部件派生之前，并把告警和 KPI 扩展纳入统一机制：

```mermaid
flowchart TD
  S1["1. 契约加载与参数校验 (engine/schema.mjs)"]
  S2["2. 生成 Tier-0 背景世界 (engine/background.mjs)"]
  S3["3. 构建 Tier-1 共享基座并冻结锁定 (exams/shared-baseline.mjs)"]
  S4["4. 执行各卷 build(ctx): 增量实体 + 显式认领 + 告警与指标声明"]
  S5["5. 统一派生关系、端口、光模块、链路冗余列与父子归属 (尊重 pinField)"]
  S6["6. 生成告警: Tier-0 背景告警 + Tier-1/Tier-2 统一告警工厂"]
  S7["7. 建表并流式展开 KPI (键控哈希 RNG + 卷 metricOverride / extraTimes)"]
  S8["8. 全量一致性校验 (validate.mjs) + 结构化见证检查 (coverage.mjs) + 原子发布"]

  S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7 --> S8
```

各阶段的关键不变量如下：

1. **阶段 4（卷构造）在阶段 5（派生连线）之前**：卷追加新设备后，阶段 5 自动为其补齐符合类别语义的 `EnterpriseNetworkLTP` 端口（如 `UPS`、`Printer` 等非以太口类别可声明 `ports: 0`）、`EnterpriseOpticalModule`、`EnterprisePhysicalLink` 冗余字段以及子部件 `tenantId`/`projectId`，从根源消除「先连线、后改名/改租户」导致的跨表状态分裂
2. **显式钉死与合法异常白名单**：对刻意构造的数据异常（如 `C7-031` 的直接租户与站点所属租户冲突），卷通过 `builder.allowAnomaly(code, rowId, { pinnedFields, reason })` 显式声明；阶段 5 跳过对 `pinnedFields` 的自动修复，阶段 8 的 `validate.mjs` 对其余全部行执行严格跨表一致性校验，仅精准放行已登记的白名单异常
3. **键控无状态确定性 RNG**：将 `metricValue` 与采样抖动中依赖全局顺序状态的 `random()` 替换为基于 `(seed, table, resId, sampleTime, column)` 的哈希确定性抽样；同时让阶段 6 的背景告警生成仅遍历 Tier-0 资产集合。由此保证**新增或删减任意卷的 Tier-2 资产，对 Tier-0 与其他卷的 KPI 数值和背景告警零扰动**
4. **停机事件与在线状态自动收口**：阶段 4 允许卷调用 `builder.scheduleOutage(handle, startMs, endMs)`；阶段 4 结束后引擎统一根据 `availability` 重算未显式钉死（`pinStatus`）设备的 `unifiedStatus`，避免 `DeviceOnlineKPI` 与台账状态脱节

### 3.3 核心原语设计

#### 3.3.1 `OwnershipLedger`（运行时所有权账本）

`OwnershipLedger` 在内存中维护 `(table, rowKey) → { owner, mode, pinnedFields, reason }` 账本，提供三道运行时强约束：

- **写入归属登记**：Tier-1 基座与各卷通过 `ScenarioBuilder` 追加的行自动登记归属为对应 `owner`（`shared-baseline` 或卷 ID），禁止他卷改写
- **受控背景认领**：`builder.claim(table, predicate, reason)` 从 Tier-0 未认领行中选取并加锁；若目标行已被 `shared-baseline` 或其他卷锁定，或满足条件的候选行为空，立即抛出携带 `[volume, table, rowKey, existingOwner]` 的 `OwnershipConflictError`
- **跨卷越界写检测**：引擎在每个卷 `build(ctx)` 执行前后，对 `rows` 中非本卷所有行的序列化摘要进行比对（或对非本卷行挂载写拦截 `Proxy`），任何绕过 `builder` 的静默篡改在构建期直接报错中止

#### 3.3.2 `ScenarioBuilder`（Schema 感知的增量构造工厂）

每个卷在 `build(ctx)` 中收到绑定本卷命名空间（如 `C6`、`C7`、`C8`）的 `builder` 实例，不直接裸操作全局 `rows` 与 `alarms`：

| API | 职责与内建守卫 |
|---|---|
| `builder.addSite(key, props)` | 追加 `V_SITE` 行，自动分配确定性命名空间主键 `V_SITE-<VOL>-<key>`，按契约填充缺省列并校验非空与时间编码 |
| `builder.addDevice(table, key, props)` | 追加设备行，自动保持 `classification`/`typeId`/`productName`/`manufacturer` 语义自洽（允许显式覆写如 `classification: 'LSW'`），并支持 `ports` 数量选项与 `pinStatus` |
| `builder.addComponent(table, hostHandle, key, props)` | 接收宿主实体句柄自动绑定外键（如服务器 `oriResId`、存储 `id`、网络 `refParentNE`）与归属租户/站点 |
| `builder.addTerminal(accessHandle, key, props)` | 自动绑定 `accessDeviceId` 及所属租户/站点 |
| `builder.addLink(aHandle, zHandle, key, props)` | 自动推导 A/Z 端设备字段、速率及可用 LTP/服务器端口；跨族无 LTP 端点按规则留空端口列，禁止键域错填 |
| `builder.addAlarm(ownerHandle, spec)` | 统一告警工厂：自动计算 `alarmProfile`、`alarmFields`、`CSN`、`TENANT`、`LOCATION` 及全部时间列（含 `OCCURUTC`、`CLEARUTC`、`ENDUTC` 等）；默认接受相对 `anchorMs` 的偏移量，阻断无意硬编码绝对日期 |
| `builder.overrideMetric(ownerHandle, table, column, fn)` | 注册单设备/单指标的 KPI 波形覆写回调，在阶段 7 展开时按 `(ownerId, sampleTime, baseValue)` 调用 |
| `builder.addExtraTimes(table, timesFn)` | 为指定 KPI 表注册基于 `anchorMs` 的额外采样时刻，与 `shared-baseline` 的额外采样统一去重合并 |
| `builder.claim(table, predicate, reason)` | 显式认领并锁定 Tier-0 背景行（仅用于确实需要背景行语义的极少数场景） |
| `builder.allowAnomaly(code, handle, opts)` | 登记合法测评异常白名单（如 `tenant-site-mismatch`），联动阶段 5 保护与阶段 8 校验放行 |

### 3.4 目录布局与统一卷契约

将 `data/ic/` 按「引擎」「校验」「考卷」三层拆分，最终让全部考卷收敛到同一接口：

```text
data/ic/
├── generate.mjs                 # CLI 入口与 8 阶段管线编排
├── validate.mjs                 # 结构、时间、枚举、告警与跨表一致性校验
├── coverage.mjs                 # 结构化逐题见证检查器
├── engine/
│   ├── schema.mjs               # 契约/目录加载、默认行工厂与单行 schema 校验
│   ├── background.mjs           # Tier-0 背景总体生成
│   ├── scenario-builder.mjs     # ScenarioBuilder、OwnershipLedger、告警与指标钩子
│   └── sql-helpers.mjs          # 共享见证 SQL 构造助手
└── exams/
    ├── registry.mjs             # 单一真相源：卷清单、依赖图、声明题量
    ├── shared-baseline.mjs      # Tier-1 冻结具名基座
    ├── c6.mjs                   # 卷模块（自包含：build / registerWitnesses / counterexamples）
    ├── c7.mjs
    ├── c8.mjs
    └── ...                      # 阶段三逐步迁入 A1–C5、T1
```

统一卷模块导出契约：

```js
export default {
  id: 'C8',
  questionCount: 44,
  dependsOn: ['shared-baseline'],

  /** 阶段 4：通过只读 ctx.shared 与命名空间化的 ctx.builder 声明场景 */
  build(ctx) {},

  /** 阶段 8：通过作用域限定的注册器 w 注册逐题见证 */
  registerWitnesses(w) {},

  /** 结构化反例：精确绑定目标题号与见证下标 */
  counterexamples: [
    { questionId: 'C8-001', checkIndex: 0, sql: '...' },
  ],
};
```

关键约束机制：

- **单一真相源注册表（`exams/registry.mjs`）**：`generate.mjs`、`coverage.mjs`、`tests/icloud-exam.test.mjs` 全部从 `registry.mjs` 读取已注册卷清单与顺序，消除四处硬编码同步；新增 C9 只需新增 `exams/c9.mjs` 并在 `registry.mjs` 注册一条记录
- **拓扑依赖校验**：注册表校验 `dependsOn` 指向合法模块且无环；若启用 `--volumes C6`，自动拉起其依赖的 `shared-baseline`
- **作用域限定见证注册器**：`coverage.mjs` 为每个卷提供绑定其前缀的 `w`，强制 `id` 必须匹配 `^${volume.id}-`（历史混合基线卷在阶段三完成拆分前允许声明 `prefixes: ['A1', ...]`），并禁止跨卷覆盖或重复注册

### 3.5 校验体系与反例断言升级

#### 3.5.1 `validate.mjs` 跨表一致性补齐

将原 `generate.mjs` 中的 `validate()` 独立为 `validate.mjs`，在非考卷模式与 `--exam-profile` 模式下均执行以下新增一致性检查（精准放行 `allowAnomaly` 白名单行）：

- **链路冗余一致**：`EnterprisePhysicalLink` 的 `aNeName`/`zNeName`/`aNeIp`/`zNeIp` 与对应端点设备表当前值一致
- **父子租户/站点一致**：`EnterpriseNetworkLTP`、`EnterpriseOpticalModule`、`EnterpriseSlot`、`EnterpriseFrame`、`SYS_StorageDisk`、`SYS_Fan`、`SYS_Controller` 等子资源与宿主设备的 `tenantId`、`projectId` 一致
- **告警清除时间一致**：`CLEARED = 1` 时 `ENDUTC = CLEARUTC` 且 `CLEARTIME = CLEARUTC`
- **类别与端口语义一致**：`UPS`/`Printer` 等非交换/路由网络设备不再挂载多余以太网 LTP 口

#### 3.5.2 `coverage.mjs` 三方题量守卫与结构化报告

1. **恢复按卷独立守卫**：`checkExamCoverage(db, directory, { anchor, volumes })` 在启用卷集合上逐卷执行三方核对：
   - 题库目录 `questions/<VOL>/*.md` 数量 === `volume.questionCount` === 该卷实际注册见证数
   - 当未传入 `--volumes` 全量检查时，`questions/` 下不得存在未在 `registry.mjs` 登记的目录
2. **结构化结果与错误类型**：默认返回包含 `{ format, anchor, questions, volumes, passed, results, failures }` 的结构化对象，或在 `throwOnFailure: true`（默认）时抛出 `ExamCoverageError`，其 `error.failures` 携带精确数组 `[{ id, checkIndex, rows, minimum, sql }]`
3. **精准反例断言**：`tests/icloud-exam.test.mjs` 改用结构化断言 `error.failures.some(f => f.id === ce.questionId && f.checkIndex === ce.checkIndex)`，不再依赖 `error.message.includes(question)`；对未标注 `sharedFixture: true` 的卷专属反例，额外断言其不击穿其他卷的见证

#### 3.5.3 按卷隔离与故障定位

- CLI 与 API 新增可选参数 `--volumes C6,C7`（默认全部已注册卷），支持开发期单卷快速生成与单卷见证验收
- 每个卷的 `build(ctx)` 包裹统一错误上下文，抛错时附带 `[volume, stage]` 定位信息，方便在多卷并行集成时第一时间定责

## 4. 关键设计权衡

### 4.1 增量追加优先 vs. 单纯调大背景池规模

单纯把 `--resources` 从 150 调大到 500 只能暂时推迟池耗尽，无法消除跨卷争抢、顺序耦合与种子漂移，且会成倍膨胀 93 天小时级 KPI 体积与生成耗时。增量追加仅按需增加几十条专属实体行，对总行数和生成耗时影响可忽略（< 5%），却能从机制上解耦背景总体与考点实体。

### 4.2 显式注册表 vs. 目录自动扫描

目录自动扫描虽然能省去在 `registry.mjs` 增加一行，但在缺少显式清单时极易出现「目录被误删或文件名拼错却静默通过」的守卫退化。显式注册表 `exams/registry.mjs` 配合 `coverage.mjs` 对 `questions/` 目录的双向核对，能以极低维护成本同时守住「不漏卷」与「不多卷」。

### 4.3 键控哈希 RNG vs. 全局顺序 LCG

全局顺序 LCG 导致任意表增减一行就会引发全库随机流雪崩，无法做增量扩展。`icloud-category-profiles.mjs` 已证明基于 SHA-256 截断的键控抽样在本仓可行；在 KPI 展开热路径中可采用轻量确定性 32 位哈希（如 Murmur3 / FNV-1a / xxHash32 混合）替代 SHA-256，兼顾零扰动与百万行写入性能。

## 5. 分阶段实施与迁移计划

为控制对既有 282 道稳定基线题与 112 道新增题的回归风险，按三个可独立验收的阶段推进：

### 阶段一：建立核心机制、迁移 C6–C8 并修复 5 项实害缺陷

- 新增 `data/ic/engine/schema.mjs`、`data/ic/engine/scenario-builder.mjs`、`data/ic/engine/sql-helpers.mjs` 与 `data/ic/validate.mjs`
- 重构 `data/ic/generate.mjs` 管线顺序，将卷 `build(ctx)` 前移至派生连线之前，启用键控哈希 KPI RNG 与 `OwnershipLedger` 越界守卫
- 建立 `data/ic/exams/registry.mjs`，将 `exam-c6.mjs`、`exam-c7.mjs`、`exam-c8.mjs` 迁入 `data/ic/exams/c6.mjs`、`c7.mjs`、`c8.mjs` 并改写为增量构造，一并根除 D1–D5 全部五项缺陷
- 升级 `data/ic/coverage.mjs`（按卷三方题量守卫 + `ExamCoverageError` 结构化失败列表）与 `tests/icloud-exam.test.mjs`（结构化反例断言），并同步更新过时的文档题量描述

### 阶段二：冻结共享基座与补齐参数矩阵验收

- 将 `data/ic/icloud-exam-profile.mjs` 与 `data/ic/generate.mjs` 中的具名站点/设备逻辑抽离为 `data/ic/exams/shared-baseline.mjs`，在 `OwnershipLedger` 中冻结锁定
- 在 `generate.mjs` 与 `coverage.mjs` 中落地 `--volumes` 按卷选择能力
- 新增引擎单测与参数健壮性矩阵测试（覆盖 `--resources 120`、多组 `--seed`、不同 `--anchor-utc` 与越界写拦截场景）

### 阶段三：历史卷对称收口

- 将 `data/ic/coverage.mjs` 中的 A1–C5、T1 见证与 `tests/icloud-exam.test.mjs` 中的 `baseCounterexamples` 按卷迁入 `data/ic/exams/`，消除新旧两套不对称实现，使所有考卷遵循同一契约

## 6. 验收标准

完成阶段一与阶段二交付后，须满足以下全部验收条件：

1. **现有测试全部通过**：`npm test`、`npm run test:data` 以及完整考卷的 `tests/icloud-exam.test.mjs` 全部通过，全量 394 道题覆盖检查零失败
2. **参数健壮性通过**：使用 `--exam-profile` 分别在 `--resources 120`、至少 3 组不同 `--seed`、以及至少 2 个不同 `--anchor-utc` 下生成数据库，均通过 `validate()` 与 `checkExamCoverage()`
3. **确定性与跨卷无扰动**：相同参数两次生成产出的 `icloud.sqlite` 与 `manifest.json` 摘要完全一致；单独屏蔽某一 Tier-2 卷（例如 `--volumes C6` 与 `--volumes C6,C8` 对比）时，Tier-0 与共享基座设备的 KPI 采样与背景告警保持一致
4. **机制化守卫生效**：新增单元测试验证以下场景必然抛出预期错误：
   - 卷尝试修改 `shared-baseline` 或他卷所有行触发 `OwnershipConflictError`
   - 删去任一卷注册或增删题库 `.md` 文件触发按卷题量守卫失败
   - 全部反例精确命中目标 `(questionId, checkIndex)`，且非共享基座反例不击穿其他卷见证
5. **跨表一致性清零**：在 `--exam-profile` 模式下，除 `allowAnomaly` 显式登记的异常记录外，链路冗余字段、端口与子部件归属租户/站点、告警 `ENDUTC === CLEARUTC` 等校验项均为零违规
