#!/bin/zsh
cd "$(dirname "$0")" || exit 1

URL="http://127.0.0.1:5173"
PORT=5173

if lsof -iTCP:${PORT} -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "Reading Workbench 已在运行，正在打开浏览器: ${URL}"
  open "${URL}"
  exit 0
fi

PYTHON_BIN="$(command -v python3 || command -v python)"
if [ -z "${PYTHON_BIN}" ]; then
  echo "未找到 Python 3，请先安装 Python 3。"
  read -k 1 "?按任意键退出..."
  exit 1
fi

echo "正在启动 Reading Workbench: ${URL}"
echo "关闭此窗口或按 Ctrl+C 可停止服务。"

(
  for _ in {1..30}; do
    if lsof -iTCP:${PORT} -sTCP:LISTEN -t >/dev/null 2>&1; then
      open "${URL}"
      exit 0
    fi
    sleep 0.2
  done
  open "${URL}"
) &

exec "${PYTHON_BIN}" -u server.py
