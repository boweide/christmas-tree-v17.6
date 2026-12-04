@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0"

echo ================================================
echo    圣诞树 v17.6 - 一键部署到 GitHub Pages
echo ================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [!] 没找到 Node.js。
  echo     先装一个: https://nodejs.org
  echo     装完重开这个窗口, 再双击本文件。
  echo.
  pause
  exit /b 1
)

echo 第 1 步: 生成 token (只需一次)
echo   https://github.com/settings/tokens/new?scopes=repo^&description=christmas-tree-deploy
echo   勾选 repo, 有效期随便选, 复制生成的 ghp_... 那串字符。
echo.
echo 第 2 步: 下面会提示粘贴 token, 粘贴后按回车(屏幕上不显示是正常的)。
echo.
echo 第 3 步: 等 1-3 分钟, 最后会打印 https://你的用户名.github.io/christmas-tree-v17.6/
echo.
echo ------------------------------------------------
echo.

node deploy.mjs %*
set "RC=%ERRORLEVEL%"

echo.
if "%RC%"=="0" (
  echo [OK] 部署完成, 把上面打印的网址发到手机就能用了。
) else (
  echo [X] 失败了, 看上面最后几行提示; 也可以整段截图发我。
)
echo.
pause
endlocal
