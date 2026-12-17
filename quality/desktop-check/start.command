#!/bin/zsh -f
# User-started macOS launcher. Never installs packages or grants permissions.
set -u
umask 077
unset NODE_OPTIONS
here="${0:A:h}"
if [[ -f "$here/程式/runner.mjs" ]]; then here="$here/程式"; fi
cd "$here" || exit 1
for runtime in "$HOME/.nvm/versions/node/v24.22.1/bin/node" /usr/local/bin/node /opt/homebrew/bin/node; do
  if [[ -x "$runtime" ]] && "$runtime" -e 'process.exit(Number(process.versions.node.split(".")[0])===24?0:1)'; then
    if [[ "${1:-}" == "--check" ]]; then exec "$runtime" runner.mjs --check; fi
    if (( $# )); then print '啟動參數無效。'; exit 1; fi
    print '正在準備桌機驗收。模型準備完成後，請由操作員逐輪按下開鏡。'
    print '請保留這個終端機視窗。若要提早結束，請先停止鏡頭再關閉測試分頁。'
    "$runtime" runner.mjs
    result=$?
    if (( result != 0 )); then
      print '打開失敗。請確認這個資料夾還在原專案內，並已安裝 Chrome 及專案依賴。'
      if [[ -t 0 ]]; then read -r '?按 Return 關閉。'; fi
    fi
    exit "$result"
  fi
done
print '找不到 Node.js 24。請在本專案使用 .nvmrc 指定的版本。'
if [[ -t 0 ]]; then read -r '?按 Return 關閉。'; fi
exit 1
