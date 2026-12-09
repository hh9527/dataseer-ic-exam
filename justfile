set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

test:
    npm test

[positional-arguments]
test-data contract catalog:
    IC_GENERATION_CONTRACT="$1" IC_SOURCE_CATALOG="$2" npm run test:data

[positional-arguments]
test-matrix contract catalog:
    IC_GENERATION_CONTRACT="$1" IC_SOURCE_CATALOG="$2" npm run test:matrix

# 完整测评数据，固定日期题需选择覆盖题面的 anchor。
[positional-arguments]
generate output contract catalog *args:
    node data/ic/generate.mjs --output "$1" --contract "$2" --catalog "$3" --resources 150 --tenants 30 --days 31 --interval-minutes 60 --exam-profile "${@:4}"

[positional-arguments]
check-data database anchor *args:
    node data/ic/coverage.mjs "$1" "$PWD/questions" "$2" "${@:3}"

[positional-arguments]
shift-time source output anchor:
    node data/ic/shift-time.mjs --source "$1" --output "$2" --anchor-utc "$3"
