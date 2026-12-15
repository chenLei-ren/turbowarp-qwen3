@echo off
chcp 65001 >nul
echo ============================================
echo  TurboWarp Qwen3 本地模型 - 本地服务器
echo ============================================
echo.
echo 本脚本在 8000 端口启动静态服务器。
echo TurboWarp 要求无沙盒扩展必须来自 http://localhost:8000/
echo.
echo 启动后请访问： http://localhost:8000/
echo 按 Ctrl+C 停止
echo.
cd /d "%~dp0"
python -m http.server 8000
if errorlevel 1 (
  echo.
  echo [错误] 启动失败。请确认已安装 Python 并加入 PATH，
  echo        或改用 Node: npx http-server -p 8000
  pause
)
