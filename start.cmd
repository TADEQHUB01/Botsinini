@echo off
cd /d "%~dp0"
node --use-system-ca bot.js %*
