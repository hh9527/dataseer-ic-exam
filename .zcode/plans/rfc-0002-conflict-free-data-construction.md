# Plan: conflict-free exam data construction (RFC-0002)

Goal: keep existing IC exam data, stop new volumes from colliding through witness-driven construction, and cut generation wall time about 2x on the paths operators actually wait on.

This plan is the deliverable. Do not implement until the operator says go.

## What changes

RFC-0001 already split Tier 0 / Tier 1 / Tier 2 and enforced row ownership. That stopped silent row theft. It did not stop answer theft. A new volume can still change another volume's answers when witnesses use unscoped ranking, global aggregates, or `sharedFixture` mutations.

The follow-on design adds four things on top of RFC-0001, without rewriting existing fixture semantics.

1. Owner-based witness scopes (ledger owner / issued id prefix). Display-name prefixes are not a scope
2. Build-time unique display names across volumes, so name lists cannot be cloned by another volume
3. Frozen ranking pools that may include volume-owned cohorts, not only Tier 1
4. A Tier 0+1 base snapshot cache so new-volume work does not re-expand the shared KPI universe

## PR landing order

```text
trunk
  └─ PR1 docs(rfc): RFC-0002  (review-gated)
       └─ PR2 feat(engine): WitnessScope + lint on new/changed witnesses
            ├─ PR3 feat(engine): frozen RankingPool registry + migrate unsafe D6/D4/R witnesses that need pools
            └─ PR4 feat(generate): Tier0+1 base snapshot cache + overlay apply  (independent of PR3 after PR2)
                 └─ PR5 perf(validate): scoped / incremental validate on overlay path
                      └─ PR6 feat(exams): optional ScenarioAtom catalog for repeated cross-exam cohorts (only if PR3 still leaves R-series duplication painful)
```

Independent from trunk after RFC lands: none. PR2 is the mechanism gate. PR3 and PR4 can proceed in parallel after PR2. PR5 waits on PR4. PR6 is optional and review-gated.

Review-gated set: PR1, PR6, and any PR that changes an existing exam answer surface (parts of PR3).

## Dependency graph and file fences

| PR | Depends on | May touch |
|---|---|---|
| PR1 | trunk | `docs/rfc/0002-*.md` only |
| PR2 | PR1 | `data/ic/coverage.mjs`, `data/ic/engine/sql-helpers.mjs`, new `data/ic/engine/witness-scope.mjs`, tests under `tests/` for the lint |
| PR3 | PR2 | `data/ic/exams/shared-baseline.mjs`, `data/ic/exams/d4.mjs`, `data/ic/exams/d6.mjs`, `data/ic/exams/r20261207.mjs`, new `data/ic/exams/ranking-pools.mjs`, related questions only if answer text must name the pool |
| PR4 | PR2 | `data/ic/generate.mjs`, `data/ic/engine/scenario-builder.mjs`, manifest fields, generate CLI flags, tests for cache hit determinism |
| PR5 | PR4 | `data/ic/validate.mjs`, generate overlay path hooks, perf notes under `.zcode/` or `docs/` |
| PR6 | PR3 | new `data/ic/exams/atoms/` or `scenarios/`, registry wiring, R-series only if needed |

## Measured baseline (2026-12-08)

Claim to beat later: "warm BaseSnapshot + single-volume overlay wall time is at least 2x faster than today's cold single-volume generate at the same flags."

Flags (historical 93-day baseline; current exam profile requires `--days 31`): `--resources 120 --tenants 30 --days 93 --interval-minutes 60 --exam-profile --seed 1 --anchor-utc 2026-11-25T02:44:00Z --time-zone Asia/Shanghai`.

| Run | real s (hot / cold-ish) | rows | sqlite |
|---|---|---:|---:|
| `--volumes T1` | 24.2 / 28.0 | (shared-heavy) | ~1.5G class |
| `--volumes D6` | 26.0 / 27.8 | 4.02M | 1.7G |
| full volumes | 37.3 / 37.2 | 5.27M | 2.4G |

Phase (hot full / D6): `volume-build` 119 ms / 14 ms, `kpi-write` ~17 s, `validate` 12.6 s / 9.1 s (`integrity_check` 9.1 s / 6.5 s). Coverage full ~0.63 s.

Limiter (measured): single-core KPI sample write plus full-DB validate. Volume `build` is not the limiter.

Inferred warm D6 if BaseSnapshot skips shared kpi-write/index/commit (~15 s reused from T1-like prefix): ~11 s left (validate 9.1 + delta KPI 0.9 + hot copy 0.28) → ~2.4x vs 26 s. Not yet run as a real overlay. Cold full 2x is out of scope for the primary claim.

Prototype scratch (throwaway): `$TMPDIR/data-construct-proto.*/compare-models.mjs` for conflict-model comparison only.

## Target data shape

Keep RFC-0001 tiers. Add scope as a first-class fact about every witness and every ranking cohort.

```text
EntityOwner     = shared-baseline | volumeId
WitnessScope    = owner-namespace(volumeId)  # ledger owner or issued id prefix, never display name
                | ranking-pool(poolId)       # Tier1 and/or frozen volume-owned cohort
                | shared-read                # explicit read of frozen Tier-1 names only
RankingPool     = { id, entityRefs[], owner?, frozen: true }
BaseSnapshot    = Tier0 + Tier1 rows + their KPI/alarms
VolumeOverlay   = Tier2 rows + metric hooks + alarms for one volume
Database        = BaseSnapshot ⊕ overlays[selected volumes]
DisplayName     = unique across owners at build time
```

Illegal by construction for new witnesses:

- `ORDER BY … LIMIT` / global `MIN`/`MAX` argmin without owner or pool scope in the SQL itself
- Scope inferred only from display-name literals like `D6-%`
- Aggregate over a device family with no owner predicate and no `ranking-pool`
- TopN/argmin extras that only check `value = MIN/MAX(value)` without pinning the winning id
- Counterexample that mutates non-owned rows without a declared pool clone API
- `builder.addDevice` that reuses another volume's display name

Existing data stays. PR3 rewrites unsafe witnesses to owner-id predicates or volume-owned frozen pools that capture today's winners. Proven regressions to keep as acceptance fixtures: the adv-1 `A0` attacks on D6-010 and D6-015.

## PR sections

### PR1. RFC-0002 document

- [ ] Depends on: trunk
- [ ] Files: `docs/rfc/0002-conflict-free-data-construction.md`
- [ ] One change: write the current-fact architecture and non-goals. Attack the premise that row ownership isolates answers. Record the measured limiter and the 2x claim's exact metric.
- [ ] Result you see: RFC merged or approved as the contract for later PRs
- [ ] Verification
  - [ ] Unit: markdown format rules (no trailing punctuation on headings/list items)
  - [ ] Live: operator review of scope classes and migration stance for existing volumes
  - [ ] Perf: N/A (docs). Record baseline table from this plan into the RFC unchanged

### PR2. WitnessScope mechanism and lint

- [ ] Depends on: PR1
- [ ] Files: `witness-scope.mjs`, `coverage.mjs`, sql helper wiring, unit tests
- [ ] One change: every registered witness carries an explicit scope. Scope is owner-id / ledger based. Display-name `D6-%` inference is rejected. Unscoped ranking SQL fails closed. Ranking / TopN witnesses fail closed without identity-pin extras or `resultDigest`. `builder` rejects duplicate display names across owners.
- [ ] Result you see: `npm test` green. Unscoped `ORDER BY … LIMIT 1` fails. Name-only scoped TopN with no owner predicate fails. Duplicate display name across volumes fails at build.
- [ ] Verification
  - [ ] Unit: scope parser cases (owner-namespace / pool / shared-read / reject name-prefix / ranking-without-pin / duplicate name)
  - [ ] Live: generate `--volumes D6` coverage unchanged. Port adv-1 `A0` attack scripts as metamorphic fixtures under current trunk (red), to turn green only after PR3. See RFC §6.3 and §6.6
  - [ ] Perf: coverage time delta vs trunk on D6 DB. Fail if coverage alone adds more than 5% wall to generate+check path

### PR3. Frozen ranking pools for today's global winners

- [ ] Depends on: PR2
- [ ] Files: `ranking-pools.mjs`, `shared-baseline.mjs`, unsafe witnesses in D4/D6/R as needed
- [ ] One change: migrate by RFC class A–E. Do not winner-only freeze, do not blind volume-prefix narrow, do not unilaterally namespace-clone R-forwarded cohorts. Baseline for answer equality is the full exam-profile DB.
- [ ] Result you see: full exam check passes. Adv-1 `A0` attacks stop stealing D6-010/015. Adv-3 probes show D6-015 fourth-tier control retained, R012 still fails with D6-015 null CE, D6-001/005/002/009 keep full-profile membership, D4-012 no longer renames D6-010's LIMIT winner.
- [ ] Verification
  - [ ] Unit: pool rejects post-freeze inserts; winner-only D6-015 pool fails because low-tier extra drops to 0; R-namespace clone without CE retarget fails a sharedFixture coupling test
  - [ ] Live: diff migrated result sets vs trunk full DB (not D6-only). Replay adv-1 and adv-3 scripts as acceptance fixtures
  - [ ] Perf: full generate wall must not regress more than 5% vs 37.3s hot baseline. Median of 3 runs

### PR4. Base snapshot cache and overlay apply

- [ ] Depends on: PR2
- [ ] Files: `generate.mjs`, manifest, CLI (`--base-snapshot` / cache dir under caller `.deploy` or `$TMPDIR`, not in git)
- [ ] One change: persist Tier0+1 expanded state. Cache key is `(contractHash, catalogHash, seed, resources, tenants, days, interval, anchor, timeZone, storageGapHours, alarmsPerResourcePerDay, examProfile, tier1ModuleHash)`. Tier2 volume lists are overlay inputs only. A volume-only generate loads the snapshot and applies overlays.
- [ ] Result you see: warm D6 generate ≥2x vs cold D6 at baseline flags. Witness rows match cold generate. Adv-2 key-collision cases miss the cache when gap/alarm/examProfile change.
- [ ] Verification
  - [ ] Unit: same key → same snapshot sha; flip `storageGapHours`, `alarmsPerResourcePerDay`, or `examProfile` → miss; Tier2 volume set alone → still hit same base
  - [ ] Live: cold vs warm D6 generate, then exam check on both DBs for D6
  - [ ] Perf: warm D6 median of 5 alternating runs `<= 13.0s` vs cold ~25.9–26.0s. Warm path cpu profile shows shared `kpi-write` absent. Validate may remain ~9s until PR5. Record copy method (APFS clone vs bytes)

### PR5. Incremental validate on overlay path

- [ ] Depends on: PR4
- [ ] Files: `validate.mjs`, generate overlay hooks
- [ ] One change: warm overlay path validates new/changed owners plus cross-table edges they touch, instead of re-scanning the entire shared universe every time. Cold full path keeps today's full validate.
- [ ] Result you see: warm D6 path improves further. Full cold path stays correct.
- [ ] Verification
  - [ ] Unit: overlay validate catches a planted Tier2 FK break and a planted cross-owner edit
  - [ ] Live: warm generate + exam check for D6 and for `D6,D5`
  - [ ] Perf: after PR4's 2x gate, measure warm D6 again. Record validate share from cpu profile. Fail if validate remains more than 25% of warm wall without a documented reason

### PR6. Optional ScenarioAtom catalog

- [ ] Depends on: PR3
- [ ] Files: atom modules + registry. Only if R-series or new exams still duplicate cohort builds after pools land
- [ ] One change: reusable atoms with single ownership. Exams declare `uses: [atomId]`. No second owner may rebuild the same atom.
- [ ] Result you see: at least one duplicated R/D cohort becomes a single atom with forwarded witnesses
- [ ] Verification
  - [ ] Unit: double-register atom fails
  - [ ] Live: generate volumes that use the atom. Witness rows match pre-atom DB
  - [ ] Perf: no full-generate regression beyond 5%

## Unproven until execution

- Warm-cache 2x on this machine (phase subtraction says ~2.4x for D6 if validate stays full. PR4 must run a real overlay and the benchmark checklist)
- Whether D6 `addExtraTimes` forces rewriting every PonDeviceKPI owner on cache hit, eating part of the 2.4x headroom
- Whether every unsafe witness can keep answers identical with owner predicates alone, or some question texts must change
- Whether grandfathering minimum-only ranking witnesses until edit-time is safe enough, or PR3 must bulk-add pins for D2/B2/D6-001 class questions
- Whether incremental validate can stay sound for every cross-table rule in `validate.mjs`
- Whether ScenarioAtom (PR6) earns its place after PR3

## Verified adversary findings

adv-1 (rerun OK):

- Name-prefix scope does not stop `D6-窃取-01` from winning D6-010 on id ASC ties
- Same-display-name higher-power clone steals D6-015 Top3
- Tier1-only pool cannot preserve D6-010's winner

adv-3 (rerun OK):

- Full vs `--volumes D6` already differ for additive witnesses. Equality baseline must be full exam-profile
- Winner-only freeze drops D6-015 fourth-tier control
- R-namespace clone breaks D6-015 null CE against R012
- Site-narrow breaks D6-013 main (2 categories → 1)
- D4-012/D5-024 change D6-010 LIMIT winner while extras stay at minimum 1
- D4-032 extra still passes after CE because background `光接入设备-01` remains
- Blind `D6-%` / `R-%` narrowing empties or under-floors D6-001/002/005/009 and several R forwards

adv-2 (accepted):

- Warm path can still hit ~2.4x with full validate left in place (cold D6 25.877s → ~10.6s residual)
- Proposed cache key omitted `storageGapHours`, `alarmsPerResourcePerDay`, and `examProfile`. Same key, different Tier0/1 bytes. Proven with sha mismatch

## Prototype note

Scratch comparison lives at `$TMPDIR/data-construct-proto.*/compare-models.mjs`. It is throwaway. It favored scoped ranking plus cache, with scenario catalog as an optional later layer. That matches this PR order.
