#!/bin/sh
# Text someone as Millie: ./scripts/sms.sh +16045551234 "message"
set -eu
cd "$(dirname "$0")/.."
[ $# -eq 2 ] || { echo "usage: $0 <to> <body>" >&2; exit 1; }
body=$(printf '%s' "$2" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))')
curl -sS -X POST https://secretary.jaybulb.com/sms/start \
  -H "Authorization: Bearer $(cat .trigger_secret.local)" \
  -H 'content-type: application/json' \
  -d "{\"to\":\"$1\",\"body\":$body}"
