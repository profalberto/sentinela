@echo off
setlocal
cd /d "%~dp0"
title SENTINELA - Rede e Ativos
color 0B

echo.
echo  ====================================================================
echo    SENTINELA . REDE ^& ATIVOS
echo    SuperMercado Dona Novinha - Itacoatiara/AM
echo  ====================================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
  echo  [ERRO] Python nao foi encontrado no PATH.
  echo.
  echo  Instale o Python 3.11 ou superior em https://www.python.org/downloads/
  echo  e marque a opcao "Add Python to PATH" durante a instalacao.
  echo.
  pause
  exit /b 1
)

python -c "import fastapi, uvicorn, fpdf, segno" >nul 2>nul
if errorlevel 1 (
  echo  Instalando dependencias necessarias...
  echo.
  python -m pip install --upgrade pip
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo  [ERRO] Nao foi possivel instalar as dependencias.
    echo  Verifique a conexao com a internet e tente novamente.
    echo.
    pause
    exit /b 1
  )
)

python run.py
if errorlevel 1 (
  echo.
  echo  O servidor foi encerrado com erro. Leia as mensagens acima.
  pause
)

endlocal
