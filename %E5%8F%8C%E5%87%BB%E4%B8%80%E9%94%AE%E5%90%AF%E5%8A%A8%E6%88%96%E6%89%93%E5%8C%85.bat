@echo off
chcp 65001 >nul
title Parallax (DeepSeek x 豆包 双 AI 群聊桌面端 V0.3-RC6) - Windows 一键启动与本地打包工具
cd /d "%~dp0"

echo ============================================================================
echo   Parallax (DeepSeek x 豆包 双 AI 群聊客户端 V0.3-RC6)
echo   安全基线：API Key 仅驻留本地进程内存，严禁落盘，严禁上传第三方服务器
echo ============================================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 未检测到 Node.js 环境！
    echo 请先前往 https://nodejs.org/ 下载并安装 Node.js ^(推荐 LTS 20+ 版本^)，安装后再双击本脚本。
    echo.
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo [环境检查] 已检测到 Node.js %NODE_VER%
echo.
echo 请选择运行模式：
echo   [1] 一键安装依赖并启动本地安全服务 ^(自动打开浏览器 http://127.0.0.1:4747 ，推荐，最快^)
echo   [2] 在本机一键编译生成 Windows 桌面安装包 ^(release\Parallax-Setup-0.4.2.exe^)
echo.
set /p MODE="请输入数字 1 或 2 (直接回车默认选 1): "
if "%MODE%"=="" set MODE=1

if not exist "node_modules" (
    echo.
    echo [1/2] 正在安装项目依赖 ^(npm ci^)，首次运行约需 1~2 分钟，请稍候...
    call npm ci
    if %errorlevel% neq 0 (
        echo [提示] npm ci 返回非零，尝试使用 npm install...
        call npm install
    )
)

if "%MODE%"=="2" (
    echo.
    echo [2/2] 正在本机编译并打包 Windows 安装程序 ^(release\Parallax-Setup-0.4.2.exe^)...
    call npm run build
    call npx electron-builder --win nsis --x64
    if exist "release\Parallax-Setup-0.4.2.exe" (
        echo.
        echo [完成] 安装包已生成：release\Parallax-Setup-0.4.2.exe
        explorer "%~dp0release"
    ) else (
        echo [错误] 打包未成功，请检查上方终端日志。
    )
    pause
    exit /b 0
)

echo.
echo [2/2] 正在启动本地安全服务 ^(127.0.0.1:4747^)，即将自动打开浏览器...
echo       ^(关闭本窗口即可停止服务，内存中的 API Key 将立即自动销毁^)
echo.
call npm run serve
pause
