#!/bin/bash
# Mac（常駐）で取り込み役を1日数回自動で動かす設定（launchd）。解除は scripts/uninstall-mac.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="jp.urushihara.npb-daiyosou"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PY="$(command -v python3)"
TIMES="10:30 12:30 13:30 17:00 17:45 18:30 22:00 23:30"
mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs"
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
  echo '<plist version="1.0"><dict>'
  echo "<key>Label</key><string>$LABEL</string>"
  echo "<key>ProgramArguments</key><array><string>$PY</string><string>$ROOT/ingest/npb_ingest.py</string><string>run</string></array>"
  echo "<key>WorkingDirectory</key><string>$ROOT</string>"
  echo '<key>StartCalendarInterval</key><array>'
  for t in $TIMES; do
    echo "<dict><key>Hour</key><integer>$((10#${t%%:*}))</integer><key>Minute</key><integer>$((10#${t##*:}))</integer></dict>"
  done
  echo '</array>'
  echo "<key>StandardOutPath</key><string>$ROOT/logs/launchd.out.log</string>"
  echo "<key>StandardErrorPath</key><string>$ROOT/logs/launchd.err.log</string>"
  echo '</dict></plist>'
} > "$PLIST"
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "設定しました: $PLIST"
echo "動く時刻: $TIMES（Mac の時計が日本時間である事）"
