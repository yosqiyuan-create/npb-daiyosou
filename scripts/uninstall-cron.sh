#!/bin/bash
# ZimaBoard の自動実行を止める
set -euo pipefail
( crontab -l 2>/dev/null | grep -v "# npb-daiyosou" || true ) | crontab -
echo "止めました"
