#!/bin/bash
# Mac の自動実行を止める
set -euo pipefail
PLIST="$HOME/Library/LaunchAgents/jp.urushihara.npb-daiyosou.plist"
launchctl unload "$PLIST" 2>/dev/null || true
if [ -f "$PLIST" ]; then mv "$PLIST" "$PLIST.disabled"; fi
echo "止めました（$PLIST.disabled に残しています）"
