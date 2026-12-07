#!/bin/bash
# ZimaBoard（Linux）で取り込み役を1日数回自動で動かす設定（cron）。解除は scripts/uninstall-cron.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$(command -v python3)"
MARK="# npb-daiyosou"
mkdir -p "$ROOT/logs"
LINES=""
for t in 10:30 12:30 13:30 17:00 17:45 18:30 22:00 23:30; do
  LINES="$LINES$((10#${t##*:})) $((10#${t%%:*})) * * * TZ=Asia/Tokyo cd '$ROOT' && '$PY' ingest/npb_ingest.py run >> '$ROOT/logs/cron.log' 2>&1 $MARK"$'\n'
done
( crontab -l 2>/dev/null | grep -v "$MARK" || true; printf '%s' "$LINES" ) | crontab -
echo "設定しました（crontab -l で確認できます）。cron は本体の時計で動くので、本体が日本時間である事を確認してください（date コマンド）。"
