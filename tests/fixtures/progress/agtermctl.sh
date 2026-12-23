#!/bin/sh
{ printf '%s\t' "$@"; echo; } >> "$HOME/calls"
if [ "$2" = info ]; then
  [ ! -e "$HOME/unreachable" ]
  exit
fi
shift 2
wanted=" "
turns=0
while [ $# -gt 0 ]; do
  case $1 in
    --until) wanted="$wanted$2 "; shift ;;
    --timeout) turns=$2; shift ;;
  esac
  shift
done
while [ "$turns" -gt 0 ] && [ -d "$HOME" ]; do
  status=$(cat "$HOME/status")
  case "$wanted" in *" $status "*) exit 0 ;; esac
  sleep 0.05
  turns=$((turns - 1))
done
exit 124
