@echo off
setlocal
REM Lanzador opcional para Windows:
REM Lee el usuario de Windows (%USERNAME%) de las variables de entorno
REM y abre comparador.html con el nombre pre-rellenado (#user=...).

set "BASE_DIR=%~dp0"
set "TARGET_HTML=%BASE_DIR%comparador.html"

if not exist "%TARGET_HTML%" (
  echo No se encontro comparador.html en "%BASE_DIR%"
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$htmlPath = (Resolve-Path -LiteralPath '%TARGET_HTML%').Path;" ^
  "$uri = ([System.Uri]$htmlPath).AbsoluteUri + '#user=' + [System.Uri]::EscapeDataString($env:USERNAME);" ^
  "$edge = @((Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'), (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1;" ^
  "$chrome = @((Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'), (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe')) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1;" ^
  "if ($edge) { Start-Process -FilePath $edge -ArgumentList $uri } elseif ($chrome) { Start-Process -FilePath $chrome -ArgumentList $uri } else { Start-Process $uri }"

endlocal
