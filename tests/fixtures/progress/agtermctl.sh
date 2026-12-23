#!/bin/sh
call=$(printf '%s\t' "$@")
printf '%s\n' "$call" >> "$HOME/calls"
[ -e "$HOME/unreachable" ] && exit 1
[ "$2" = info ] && exit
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
[ -e "$HOME/patient" ] && turns=$((turns * 10))
while [ "$turns" -gt 0 ] && [ -d "$HOME" ]; do
  status=$(cat "$HOME/status")
  case "$wanted" in *" $status "*) exit 0 ;; esac
  sleep 0.05
  turns=$((turns - 1))
done
exit 124
