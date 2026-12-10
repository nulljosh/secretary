#!/bin/sh
# Start an outbound call: ./scripts/call.sh <to> "<goal>"   (goal may also be @file)
# A goal starting "APPROVED ORDER:" lets Millie place exactly that order, paid at the door.
set -eu
cd "$(dirname "$0")/.."
to=$1; goal=$2
case $goal in @*) goal=$(cat "${goal#@}");; esac
python3 -c 'import json,sys; print(json.dumps({"to":sys.argv[1],"goal":sys.argv[2]}))' "$to" "$goal" |
curl -sS -X POST https://secretary.jaybulb.com/call/start \
  -H "Authorization: Bearer $(cat .trigger_secret.local)" \
  -H "Content-Type: application/json" --data-binary @-
echo
