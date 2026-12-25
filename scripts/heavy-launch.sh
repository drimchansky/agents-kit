#!/bin/sh

heavy_launch_refuse() {
  printf '%s\n' "heavy-launch: expected --label <text> --receipt <absolute-path> [--log <absolute-path>]... [--managed-fallback | --subagent] -- <command> [args...]" >&2
  exit 125
}

heavy_launch_add_log() {
  heavy_launch_rest=$1
  heavy_launch_quoted=
  while :; do
    case $heavy_launch_rest in
      *\'*)
        heavy_launch_quoted=$heavy_launch_quoted${heavy_launch_rest%%\'*}"'\\''"
        heavy_launch_rest=${heavy_launch_rest#*\'}
        ;;
      *) break ;;
    esac
  done
  heavy_launch_logs="$heavy_launch_logs --log '$heavy_launch_quoted$heavy_launch_rest'"
}

heavy_launch_present() {
  for heavy_launch_module in "$@"; do
    heavy_launch_missing=$heavy_launch_root/$heavy_launch_module
    [ -f "$heavy_launch_missing" ] || return 1
  done
}

heavy_launch_strips_types() {
  heavy_launch_probe=$(env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -p process.features.typescript 2>/dev/null </dev/null)
  heavy_launch_code=$?
  case $heavy_launch_code:$heavy_launch_probe in
    129:* | 130:* | 143:*) exit "$heavy_launch_code" ;;
    0:strip | 0:transform) return 0 ;;
    *) return 1 ;;
  esac
}

heavy_launch_report() {
  printf '%s\n' "heavy-run queue unavailable: $1" >&2
}

heavy_launch_isolated() {
  exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
}

heavy_launch_queue() {
  set -- node "$heavy_launch_root/scripts/heavy-run.ts" run --worker-node-env --label "$heavy_launch_label" --receipt "$heavy_launch_receipt" "$@"
  [ "$heavy_launch_mode" != --subagent ] || set -- -u CLAUDE_CODE_SESSION_ID "$@"
  heavy_launch_isolated "$@"
}

heavy_launch_deliver() {
  if [ -f "$heavy_launch_receipt" ]; then
    IFS= read -r heavy_launch_record 2>/dev/null <"$heavy_launch_receipt"
    case $heavy_launch_record in
      *'"complete":true'*) sleep 1 ;;
    esac
  elif [ ! -e "$heavy_launch_receipt" ]; then
    set -C
    if { true >"$heavy_launch_receipt"; } 2>/dev/null || [ ! -e "$heavy_launch_receipt" ]; then heavy_launch_claimed=1; fi
    set +C
  fi
  kill -s "$heavy_launch_received" "$heavy_launch_helper" 2>/dev/null
  [ -z "$heavy_launch_claimed" ] || kill -s TERM "$heavy_launch_helper" 2>/dev/null
}

heavy_launch_relay() {
  heavy_launch_interrupted=1
  [ -z "$heavy_launch_helper" ] || kill -0 "$heavy_launch_helper" 2>/dev/null || heavy_launch_gone=1
  [ -z "$heavy_launch_received" ] || return
  heavy_launch_received=$1
  heavy_launch_cancelled=$2
  [ -z "$heavy_launch_helper" ] || heavy_launch_deliver
}

heavy_launch_collect() {
  heavy_launch_status=127
  while :; do
    heavy_launch_interrupted=
    wait "$heavy_launch_helper" 2>/dev/null
    heavy_launch_code=$?
    if [ -z "$heavy_launch_gone" ] || [ "$heavy_launch_code" != 127 ]; then heavy_launch_status=$heavy_launch_code; fi
    [ -n "$heavy_launch_interrupted" ] || return 0
  done
}

heavy_launch_refusal() {
  env -u NODE_OPTIONS -u NODE_V8_COVERAGE node - "$heavy_launch_receipt" <<'RECEIPT'
const fs = require("node:fs");
try {
  const fd = fs.openSync(process.argv[2], fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  if (!fs.fstatSync(fd).isFile()) throw new Error();
  const r = JSON.parse(fs.readFileSync(fd, "utf8"));
  if (r.complete !== true || r.launch !== "not-started" || r.code !== null ||
      r.signal !== null || r.cancellation !== null || typeof r.reason !== "string" || !r.reason.trim() ||
      typeof r.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(r.id)) throw new Error();
  process.stdout.write(r.reason.trim().replace(/\s*[\r\n]+\s*/g, " "));
} catch { process.exitCode = 1; }
RECEIPT
}

heavy_launch_label=
heavy_launch_receipt=
heavy_launch_logs=
heavy_launch_mode=
while [ "$1" != -- ]; do
  case $1 in
    --label)
      [ -z "$heavy_launch_label" ] || heavy_launch_refuse
      case $2 in *[![:space:]]*) heavy_launch_label=$2 ;; *) heavy_launch_refuse ;; esac
      ;;
    --receipt)
      [ -z "$heavy_launch_receipt" ] || heavy_launch_refuse
      case $2 in /*) heavy_launch_receipt=$2 ;; *) heavy_launch_refuse ;; esac
      ;;
    --log)
      case $2 in /*) heavy_launch_add_log "$2" ;; *) heavy_launch_refuse ;; esac
      ;;
    --managed-fallback | --subagent)
      [ -z "$heavy_launch_mode" ] || heavy_launch_refuse
      heavy_launch_mode=$1
      shift
      continue
      ;;
    *) heavy_launch_refuse ;;
  esac
  shift 2
done
shift
[ -n "$heavy_launch_label" ] && [ -n "$heavy_launch_receipt" ] || heavy_launch_refuse
case $1 in '' | -*) heavy_launch_refuse ;; esac

case $0 in
  */*) heavy_launch_root=${0%/*} ;;
  *) heavy_launch_root=. ;;
esac
heavy_launch_root=$(CDPATH= cd -P -- "$heavy_launch_root/.." && pwd -P)

if ! heavy_launch_present scripts/heavy-run.ts scripts/watchdog.ts scripts/watchdog-events.ts scripts/silence-watch.ts references/hooks/watchdog.mts; then
  heavy_launch_report "helper missing at $heavy_launch_missing"
  exec "$@"
fi
if ! heavy_launch_strips_types; then
  heavy_launch_report "node cannot strip TypeScript types"
  exec "$@"
fi
if [ -e "$heavy_launch_receipt" ] || [ -L "$heavy_launch_receipt" ]; then
  printf '%s\n' "heavy-launch: receipt already exists at $heavy_launch_receipt" >&2
  exit 125
fi

eval "set -- $heavy_launch_logs -- \"\$@\""

heavy_launch_helper=
heavy_launch_received=
heavy_launch_claimed=
heavy_launch_gone=
trap 'heavy_launch_relay INT 130' INT
trap 'heavy_launch_relay TERM 143' TERM
trap 'heavy_launch_relay HUP 129' HUP
if { true 5<&0; } 2>/dev/null; then
  { heavy_launch_queue "$@" <&5 5<&- & } 5<&0
else
  heavy_launch_queue "$@" &
fi
heavy_launch_helper=$!
[ -z "$heavy_launch_received" ] || heavy_launch_deliver
heavy_launch_collect
heavy_launch_helper=

if [ -n "$heavy_launch_claimed" ]; then
  trap '' INT TERM HUP
  rm -f "$heavy_launch_receipt"
  case $heavy_launch_status in 125 | 143) heavy_launch_status=$heavy_launch_cancelled ;; esac
fi
[ "$heavy_launch_status" = 125 ] && heavy_launch_reason=$(heavy_launch_refusal) || exit "$heavy_launch_status"
trap - INT TERM HUP
[ -z "$heavy_launch_received" ] || exit "$heavy_launch_status"
heavy_launch_report "$heavy_launch_reason"

if [ "$heavy_launch_mode" = --managed-fallback ]; then
  if heavy_launch_present scripts/direct-run.ts scripts/heavy-run.ts scripts/watchdog.ts scripts/watchdog-events.ts scripts/silence-watch.ts scripts/watchdog-recovery.ts references/hooks/watchdog.mts; then
    heavy_launch_isolated node "$heavy_launch_root/scripts/direct-run.ts" --worker-node-env --run-id-file "$heavy_launch_receipt.run-ids" "$@"
  fi
  printf '%s\n' "heavy-launch: managed fallback unavailable, helper missing at $heavy_launch_missing" >&2
fi
while [ "$1" = --log ]; do shift 2; done
shift
exec "$@"
