#!/usr/bin/env bash
# Every test, a few at a time, plus a check that each script parses. Needs only node and python3.
cd "$(dirname "$0")/.." || exit 1
one() {
  local out cmd
  case "$1" in site/*) cmd="node --check" ;; *.py) cmd=python3 ;; *) cmd=node ;; esac
  if out=$($cmd "$1" 2>&1); then echo "ok    $1"; else printf 'FAIL  %s\n%s\n' "$1" "$out"; return 1; fi
}
export -f one
printf '%s\n' site/*.js tests/*.test.js tests/*_test.py | xargs -P 4 -I{} bash -c 'one {}'
