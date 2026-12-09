# RFC-0002：无冲突考卷数据构造与生成加速

| 项目 | 内容 |
|---|---|
| 状态 | 草案（Draft） |
| 适用范围 | `data/ic/` 考卷构造、见证作用域、生成缓存与校验路径 |
| 前置依赖 | [RFC-0001](./0001-ic-exam-data-mock-architecture.md) 已实施的 Tier 0/1/2 与 `OwnershipLedger` |

## 摘要

RFC-0001 用行级所有权消除了「他卷改我的行」。它没有消除「他卷的新行改了我的答案」。本 RFC 把见证作用域与冻结排名池提升为一等构造约束，并在不改写既有 fixture 语义的前提下，用 Tier 0+1 快照缓存把增量出卷路径的生成耗时压到约一半。

## 1. 失败前提

当前仍隐含的前提是：

> 只要行归本卷所有，本卷见证就只观察本卷事实，新增考卷不会扰动既有答案。

该前提为假。树内有两类可观察失败。

已用对抗脚本在真实 `generate()` 上复现（标准 exam-profile 参数，另加攻击卷 `A0`）：

硬抢答且覆盖仍绿：

- `D6-010`：`A0` 写入均值同为 0 的私有 OLT `D6-窃取-01` 后，主见证 `ORDER BY AVG ASC, id ASC LIMIT 1` 选中 `EntPonElement-A0-olt`。附加见证只要求 `D6-低不可达-01` 等于全局最小值，平手时仍绿
- `D6-015`：`A0` 再造一台同名 `D6-功率高-01` 且 `systemPower=2000` 的私有服务器后，Top3 第一名变成 `PhysicalServerView-A0-clone`，五条行数检查全绿

静默漂答案（无攻击卷时也成立）：

- `coverage.mjs` 只断言命中行数 `>= minimum`。`D6-001`、`D2-022`、`B2-004` 的正确答案集合可变，覆盖仍通过

其它耦合：

- `sharedFixture: true` 反例与 R 卷转发 D 见证，把多卷绑在同一可变事实上
- 无 `build` 的卷（如 `C5`、`B2`）仍注册全库谓词见证

行所有权隔离的是写，不是读。见证与覆盖检查才是跨卷耦合面。

按显示名或 `D6-%` 字面量推断 `volume-namespace` 不够。攻击卷可以把显示名做成 `D6-…`。按属主主键前缀（如 `id LIKE 'EntPonElement-D6-%'`）才能把 D6-010 第一名收回 `D6-低不可达-01`。

`RankingPool` 若限定为 Tier 1，也无法保住 D6-010 现答案。同窗背景 OLT 最低约 4.6，现答案是 D6 自有的均值 0 设备。池必须能冻结卷属人群，不能只冻共享基座。

## 2. 目标与非目标

### 2.1 目标

- 新增考卷在机制上不能改写既有考卷答案
- 既有 Tier 0/1/2 fixture 与现行标准参数下的见证结果保持不变
- 暖缓存的单卷增量生成相对今日冷路径至少 2 倍墙钟加速
- 作用域与池化以静态/构建期失败表达，不靠作者自觉

### 2.2 非目标

- 不拆成每卷物理分库
- 不重写 RFC-0001 的三层模型
- 不要求一次性搬迁全部历史见证。存量以「钉池或缩命名空间」迁移，增量见证强制合规
- 不以场景原子目录作为第一阶段必选项

## 3. 构造模型

继续使用 RFC-0001 的 Tier 0/1/2。新增：

| 概念 | 含义 |
|---|---|
| `WitnessScope` | 每条见证的合法可见集：`owner-namespace`、`ranking-pool`、`shared-read` |
| `RankingPool` | 冻结排名人群。成员可以是 Tier 1 具名实体，也可以是某卷已冻结的 Tier 2 人群。登记后他卷不得扩入 |
| `BaseSnapshot` | 给定生成参数下 Tier 0+1 行与其 KPI/告警的不可变快照 |
| `VolumeOverlay` | 单卷 Tier 2 增量 |

合成式：

`Database = BaseSnapshot ⊕ overlays[selected volumes]`

### 3.1 见证作用域规则

- `owner-namespace` 按 `OwnershipLedger` 属主或引擎签发的主键前缀过滤（例如 `EntPonElement-D6-%`）。禁止把显示名 / `NAME LIKE 'D6-%'` 当成作用域。构建期拒绝跨卷复用同一显示名
- 任何全局排序、全局 argmin/argmax、无人群谓词的族级聚合，必须声明 `ranking-pool`，或改写为 `owner-namespace` 谓词
- `ranking-pool` 的成员集合在冻结后写入清单。D6-010 这类现答案属于卷属设备的题，池要挂在该卷人群上，不能只挂 Tier 1
- `shared-read` 只读冻结基座具名实体，不得引入他卷 Tier 2 行
- 反例默认只能写本卷行。写共享行须走显式池 API，或与全部同文转发见证一起双绑定。禁止只把人群克隆到他卷命名空间却不改反例。逐步收回裸 `sharedFixture`
- TopN/BottomN/argmin 见证不能只靠 `minimum`。必须钉住有序结果身份（`LIMIT` 行的 id/name 属于本卷或本池），或声明 `resultDigest`。`av = MIN(av)` 这类平手友好附加见证不算身份钉扎

### 3.2 与场景原子目录的关系

多卷重复的同一人群（例如 R 转发 D 的功率 Top3）可在后续阶段收成 `ScenarioAtom`。第一阶段不阻塞在原子目录上。先用 `RankingPool` + 作用域堵住冲突。

## 4. 性能策略

### 4.1 已测基线

以下墙钟是窗口收至 31 天之前、在 `--days 93` 上测得的历史基线，只作性能对照，不是现行考卷默认参数。现行考卷窗口为 `--days 31`（见 `schema.mjs`）。

参数：`--resources 120 --tenants 30 --days 93 --interval-minutes 60 --exam-profile --seed 1 --anchor-utc 2026-11-25T02:44:00Z --time-zone Asia/Shanghai`。

第二次墙钟（更热）：T1 24.2 s，D6 26.0 s，全量 37.3 s。第一次：28.0 s，27.8 s，37.2 s。行数：D6 402 万 / 1.7 GB，全量 527 万 / 2.4 GB。

同次相位（D6 / 全量）：`volume-build` 全量仅 119 ms（0.3%）。`kpi-write` 约 17.0 s。`validate` 约 9.1 s（D6）/ 12.6 s（全量），其中 `integrity_check` 约 6.5 s / 9.1 s。题目覆盖全量约 0.63 s。

校验不按卷数相乘，大致随库体积涨。CPU 剖面与相位一致：KPI 写入加 `cellValue` 约 38%，`validate` 约 35%，`index` 约 12%。

### 4.2 2 倍指什么

主指标：暖缓存下 `BaseSnapshot` + 单卷 overlay 的生成墙钟，相对今日同参数冷路径单卷生成，中位数至少 2 倍。

推断（未跑真 overlay）：复用 T1 的 kpi-write、二级索引与提交约 15.0 s 后，D6 仍付整库校验约 9.1 s、增量 KPI 约 0.9 s、热拷贝约 0.28 s，合计约 11 s，相对 26 s 约 2.4 倍。叠上其余卷时同算法约 37 s → 22 s（约 1.7 倍），所以主承诺钉在单卷增量路径。

冷全量 2 倍不是本 RFC 主承诺。要从 37 s 到 19 s，KPI 写入与完整 `integrity_check` 各自都不到一半预算，必须两边一起动。

快照不入库，放调用方 `.deploy/` 或 `$TMPDIR`。

`BaseSnapshot` 缓存键必须覆盖一切会改变 Tier 0+1 字节的参数。对抗复跑证明计划初稿漏了三项，同一键可命中不同库：

- `storageGapHours`（改 `StorageDeviceKPI` 行数与内容）
- `alarmsPerResourcePerDay`（改 `T_CURRENT_ALARM` 行数）
- `examProfile` / 是否构建共享基座（改 Tier 1 身份与补点 KPI）

完整键至少为：

`(contractHash, catalogHash, seed, resources, tenants, days, interval, anchor, timeZone, storageGapHours, alarmsPerResourcePerDay, examProfile, tier1ModuleHash)`

`tier1ModuleHash` 覆盖实际执行的共享基座模块集合。选中的 Tier 2 卷列表不进基座键，只决定 overlay。暖路径验收须断言：键相同则快照 `sha256` 相同；任一键字段变化则未命中。

## 5. 存量兼容

「保持现有数据」的对照基线是标准参数下的全量 `--exam-profile` 库，不是 `--volumes D6` 单卷库。对抗复跑已证明二者对加法见证本来就不相同（例：D6-001 全量 37 台、单卷 16 台；D6-002 187 对 122）。迁移验收对比全量结果集。

禁止三种天真迁移：

1. 只冻 TopN 赢家。D6-015 冻前三后，第四档对照 `D6-功率低-01` 从 1 行变成 0 行
2. 把见证收到注册卷显示名前缀。D6-005 收到 `D6-%` 变空；D6-002/009 掉到 2 行低于下限 5；R 转发题收到 `R-%` 变空或远低于下限
3. 把共享人群克隆到 R 命名空间却不改反例。D6-015 空答反例置空 `D6-功率%` 后，R012 同文见证不再一起变空

迁移分类：

| 类 | 典型题 | 作法 |
|---|---|---|
| A 卷属有序结果 | D6-010，D6-015 | SQL 用属主主键前缀。池或名单含对照档，不只赢家。附加见证钉住 `LIMIT` 行的 id |
| B 有意跨卷/共享加法 | D6-001，D6-002，D6-005，D6-009，R028，D4-007 | 冻「全量允许成员」池，或标 `shared-universe` 并禁止未登记新成员进入谓词。不得用卷前缀硬收 |
| C 全局类别/频次 | D6-013 主见证 | 冻类别集合 `{1,2}`。站点收窄会少一档，不能当主迁移 |
| D R 同文转发 | R012 等 | 继续共享同一批行，或见证与反例同时改写并双绑定。单侧命名空间克隆会拆掉 `sharedFixture` |
| E 反例换人仍绿 | D4-012/D5-024 改 D6-010 赢家；D4-032 附加见证含背景 OLT | 被改题改为属主作用域后，反例不再换人。泄漏检查要比对有序身份，不能只看 `minimum` |

若某题本质要求「全库实时、含未来新卷」的开放排名，题面与见证改为显式开放宇宙，并接受新卷进入答案。默认不允许。

## 6. 相关工作与设计渊源

没有一篇论文直接写「多考卷共用一个 SQLite + 结构化见证」。本设计吸收以下几条成熟脉络，并在 IC 考卷场景中收敛为可执行约束。

### 6.1 测试夹具与数据所有权

Gerard Meszaros 的 *xUnit Test Patterns* 区分 Fresh Fixture、Shared Fixture 与不可变共享夹具。工程实践中的硬规则是：测试读到或改到的记录应由该测试拥有；在共享环境里对全局计数做断言不稳定。多租户测试进一步要求每用例独立 tenant 或 namespace，并用独立的 fixture ledger 记录属主，属主真相不得来自被测接口自身。

对本 RFC 的含义：

- RFC-0001 的 `OwnershipLedger` 对应写隔离与不可变共享基座
- 本 RFC 补上读隔离。TopN、argmin 与族级聚合必须带可见集，禁止「全局 count / 全局 LIMIT」式见证
- 对抗用的属主账本与攻击卷，对应独立 fixture ledger，而不是从见证 SQL 反推属主

### 6.2 合成关系数据库与场景干预

数据库评测侧长期使用确定性合成库：

- TPC-H DBGen：按规模因子与主键身份生成，强调可复现
- Bruno et al., *Flexible Database Generators*（VLDB 2005）：用 DGL 声明列分布与跨表相关，而不是为每个查询手搓行
- JCC-H：在 TPC-H 上可控注入 skew 与 join-crossing correlation，专门压迫聚合与连接路径
- 较新的模块化生成器（如 IRG）与场景干预工具（如 RelSynth）：先生成背景宇宙，再对分布做命名干预

对本 RFC 的含义：

- Tier 0 是声明式背景宇宙，Tier 2 是考点干预，不是每套考题重建世界
- `BaseSnapshot ⊕ VolumeOverlay` 就是「基础生成 + scenario intervention」
- 冻结 `RankingPool` 相当于把干预后的人群钉成可引用的具名场景，而不是开放宇宙

### 6.3 Oracle 问题与蜕变测试

Barr et al. 的 oracle survey 与 Chen 等人的 Metamorphic Testing 综述指出：许多系统没有完美期望输出，只能依赖部分 oracle 或跨执行关系。

对本 RFC 的含义：

- 现行 `coverage.mjs` 的 `rows >= minimum` 是极弱的 partial oracle。排名题答案可以漂，检查仍绿
- 身份钉扎与 `resultDigest` 是把 oracle 从「够不够行」提升到「是不是这些行、这个次序」
- 对抗脚本（加攻击卷、同名克隆、反例换人）应固化为蜕变关系回归：加入更差设备后原 argmin 不变；克隆更高功率同名设备后 Top3 不变；共享反例打中转发卷的同文见证

### 6.4 Agent 评测基准构造

近年 agentic benchmark 的实践共识包括 planted structure、trial isolation、组合式 case（precondition / prompt / oracle / namespace），以及可逆的 adversary injection。相关讨论见 NeurIPS/ICLR 一类 “rigorous agentic benchmarks” 指南，以及 Karma 等把 case 写成可组合单元并强制 namespace contract 的框架。

对本 RFC 的含义：

- 考题答案应由构造植入并可精确验证，而不是从开放全库事后碰巧成立
- 单次生成与检查应对齐干净、可复现的参数键（快照缓存键即此）
- 卷模块是可组合 case。R 转发 D 时要么共享同一批行并双绑定反例，要么见证与反例一起改写，禁止单侧命名空间克隆
- 结构化反例对应可逆 adversary。泄漏检查要比对有序身份，不能只看 `minimum`

### 6.5 对照表

| 外来思路 | 本 RFC 中的落点 |
|---|---|
| Immutable shared fixture + per-test ownership | Tier 1 冻结 + Tier 2 overlay + `owner-namespace` |
| 声明式背景 + scenario intervention | `BaseSnapshot ⊕ VolumeOverlay` |
| 断言必须 scoped，禁止全局 count | `ranking-pool` / `owner-namespace`，拒绝裸全局 TopN |
| Partial oracle 不够 | 身份钉扎、`resultDigest`、蜕变关系验收夹具 |
| 组合 case + namespace contract | 卷契约；R 同文转发的共享行或双绑定 |
| 确定性种子与完整参数键 | 键控 RNG；快照键含 gap、告警率、`examProfile`、`tier1ModuleHash` |

### 6.6 实施时优先吸收的三点

1. 把已复现的对抗探针升级为蜕变关系套件，随 PR2/PR3 入库
2. 在卷作者文档中固定「背景生成」与「考点干预」二分语言，见证只描述干预后的可见集
3. 对有意跨卷题显式标注 `shared-universe`，接受单卷与全量结果不同，但禁止未登记新成员进入谓词

## 7. 实施分期

详见 `.zcode/plans/rfc-0002-conflict-free-data-construction.md`。

1. 文档定稿
2. `WitnessScope` 与拒收无作用域排序见证
3. 冻结排名池并迁移已暴露的全局见证
4. Tier 0+1 快照缓存与 overlay 应用
5. overlay 路径增量 `validate`
6. 可选 `ScenarioAtom` 收口重复人群

## 8. 验收

- 新增无作用域全局排序见证必然失败
- 标准参数下既有见证结果集与迁移前一致（按题号对比）
- 暖缓存单卷生成中位数 ≤ 冷路径单卷生成中位数的 1/2
- 蜕变关系夹具覆盖加攻击卷、同名克隆与反例换人三类
- `npm test` 与现行数据/矩阵验收命令在授权环境通过
