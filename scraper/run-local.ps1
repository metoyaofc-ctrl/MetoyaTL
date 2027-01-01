param(
  [string]$KeyPath = $env:GOOGLE_APPLICATION_CREDENTIALS,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

$env:GITHUB_ACTIONS = "false"
if (-not $env:IKIRU_BASE_URL) {
  $env:IKIRU_BASE_URL = "https://v1.ikiru.ws"
}

if ($DryRun) {
  $env:SCRAPER_DRY_RUN = "true"
  Write-Host "[run-local] Mode DRY-RUN aktif (tidak menulis ke Firestore)." -ForegroundColor Yellow
} else {
  if (-not $KeyPath -or -not (Test-Path $KeyPath)) {
    Write-Error "File kunci Firebase Admin tidak ditemukan. Gunakan parameter -KeyPath C:\path\ke\service-account.json atau set env GOOGLE_APPLICATION_CREDENTIALS (jangan simpan file JSON di dalam folder D:\MetoyaTL)."
    exit 1
  }
  $env:GOOGLE_APPLICATION_CREDENTIALS = (Resolve-Path $KeyPath).Path
  $env:SCRAPER_DRY_RUN = "false"
  Write-Host "[run-local] Mode LIVE aktif menggunakan kunci di luar repo." -ForegroundColor Green
}

node local-scrape.js
