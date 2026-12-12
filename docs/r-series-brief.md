# R 系周回归约定

## 定位

R 是**周回归清单目录**，不是独立业务能力卷。

- 题面 SSOT 只在正式题（优先 D；已引用的 C 可保留）
- `questions/R/` 只记账：每周回归哪些正式题、来自哪个 issue、回归意图是什么
- 新题先补进 D，再追加引用到当周清单 MD
- 不新造官能；派发与评分只读正式题的 `## 任务` / 可澄清点 / 考核要点

## 目录定案

```text
questions/
  README.md              # 考题总表；R 不计题号合计
  D1/ … D6/              # 正式题（题面 SSOT）
  R/                     # R 卷 = 周回归清单目录
    README.md            # 卷说明、链接约定、周文件索引
    R20261207.md         # 当周清单：只追加 D/C 链接
    R20261214.md         # 下一周……
```

| 层 | 形式 | 例 |
| --- | --- | --- |
| 卷目录 | `questions/R/` | 完整 R 目录 |
| 周文件 | `R` + 当周周一 `YYYYMMDD` + `.md` | `R/R20261207.md` |
| 周标题 | `RYYYY MM-DD～MM-DD` | `R2026 12-07～12-11` |
| 一周含义 | 周一至周五（工作周） | 2026-12-07～2026-12-11 |

不再使用 `R20261207-NNN` 作为派发题号；清单行只指向正式题号（如 `D2-014`）。

## 链接形式

```markdown
# R2026 12-07～12-11

| 正式题 | issue | 回归意图 |
| --- | --- | --- |
| [D2-014](../D2/D2-014.md) | [#12](https://github.com/hh9527/dataseer-ic-exam/issues/12) 第 1 条 | 江州总部硬盘 <1T → IP |
| [C3-021](../C3/C3-021.md) | [#14](https://github.com/hh9527/dataseer-ic-exam/issues/14) | 异常链路设备去重（故障∪离线） |
```

| 项 | 规则 |
| --- | --- |
| 锚点 | 链到 `questions/<卷>/<题号>.md` |
| 路径 | 自 `questions/R/*.md`：`../D2/D2-014.md` |
| 可见名 | 链接文字 = 正式题号 |
| 允许卷 | D1–D6；以及已引用且不另造 D 的 C 题 |
| 禁止 | 在 R 再写 `## 任务`；裸题号无链接 |
| 同文 | 口语与正式题空白折叠后不同文时，先补/改 D 再链 |
| 追加 | 当周新回归项只追加进当周 `R/R*.md` |

## 数据与验收

- 周场景钉：`data/ic/exams/r-week-fixtures.mjs`，由 `shared-baseline` 调用 `buildRWeekFixtures`
- 升格题见证：各 D 卷 `registerPromotedRWitnesses(w, sql, 'D*')`
- 周回归按清单中的正式题号（或所在 D/C 卷）生成与验收，不再注册 `R20261207` 考题卷
- `questions/README.md` 题号合计不含 R；`question-inventory` 跳过 `questions/R/`

## 入周硬约束

1. 当周要回归的问法，必须先落在正式题上（缺口先补 D，再写入当周 `R/R*.md`）
2. 空白折叠后与正式题 `## 任务` 一致，才算可链
3. 禁止新增 R 自备题文件与 R 自写 `## 任务`
4. dari/`exists` 写法问题不立语法考题；有业务问法时链到对应正式题

## 首周

[`questions/R/R20261207.md`](../questions/R/R20261207.md) 收录 #12/#14/#21/#24/#27 换值后的正式题链接。变更记录见 [`docs/r-series-change-log.md`](r-series-change-log.md)。

## 工作目录

分支 `refactor/r-as-d-index`：

`/Users/zhongpeinan/Projects/2026/data-agent/worktrees/dataseer-ic-exam/refactor-r-as-d-index`
