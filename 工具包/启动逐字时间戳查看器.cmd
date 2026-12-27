@echo off
chcp 65001 >nul
start "" pythonw "%~dp0逐字时间戳可视化查看器.py" %*
