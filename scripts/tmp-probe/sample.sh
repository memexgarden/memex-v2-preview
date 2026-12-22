#!/bin/bash
while :; do
  echo "=== $(date -u +%T) $(sysctl -n vm.loadavg) $(sysctl -n vm.swapusage)"
  top -l 2 -s 1 -n 7 -o cpu -stats pid,command,cpu,mem | tail -8
  sleep 13
done
