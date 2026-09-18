# Copia el proyecto a Lightsail / mini PC (Ubuntu).
# Uso (PowerShell, en esta carpeta del repo):
#   .\deploy\subir-a-lightsail.ps1 -HostName 54.x.x.x -User ubuntu -Key $HOME\LightsailDefaultKey.pem
#
param(
    [Parameter(Mandatory = $true)][string]$HostName,
    [string]$User = "ubuntu",
    [string]$Key = "",
    [string]$Dest = "~/Botsinibananini"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$excludes = @(
    "node_modules",
    ".wwebjs_auth",
    ".git"
)

$tar = Join-Path $env:TEMP "ajustech-bots.tgz"
if (Test-Path $tar) { Remove-Item $tar -Force }

Write-Host "Empacando $root (sin node_modules)..."
tar -czf $tar --exclude=node_modules --exclude=.wwebjs_auth --exclude=.git -C $root .

$ssh = @()
if ($Key) { $ssh += "-i"; $ssh += $Key }
$ssh += "-o"; $ssh += "StrictHostKeyChecking=accept-new"
$target = "${User}@${HostName}"

Write-Host "Subiendo a ${target}:${Dest}"
ssh @ssh $target "mkdir -p $Dest"
scp @ssh $tar "${target}:/tmp/ajustech-bots.tgz"
ssh @ssh $target "mkdir -p $Dest && tar -xzf /tmp/ajustech-bots.tgz -C $Dest && rm /tmp/ajustech-bots.tgz && bash $Dest/deploy/setup-ubuntu.sh"

Write-Host "Hecho. SSH: ssh $($ssh -join ' ') $target"
