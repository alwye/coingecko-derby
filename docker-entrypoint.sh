#!/bin/sh
# Runs before the server in the Docker image.
# 1. If the races folder holds no race yet, copy in the recorded races from SEED_DIR, so a new
#    deploy shows replays and stats instead of an empty page. Set SEED_DIR to a missing folder
#    to start with no races.
# 2. Started as root: give the data folder to the node user, then run the command as node.
#    A new Fly volume mounts owned by root, and files copied onto it over ssh are root's too.
#    busybox su execs the shell in place (no fork), and the shell execs node, so node gets the
#    stop signal. Started as any other user: run the command as it is.
set -eu

dir="${DATA_DIR:-/data}"
seed="${SEED_DIR:-/app/docs/races}"

has_races() {
  for f in "$1"/*.json; do
    if [ -e "$f" ]; then return 0; fi
  done
  return 1
}

mkdir -p "$dir/races"
if ! has_races "$dir/races" && [ -d "$seed" ]; then
  for f in "$seed"/*.json; do
    if [ -e "$f" ]; then cp "$f" "$dir/races/"; fi
  done
fi

if [ "$(id -u)" = 0 ]; then
  chown -R node:node "$dir"
  exec su -s /bin/sh -c 'exec "$0" "$@"' -- node "$@"
fi

exec "$@"
