#requires -Version 5.1
# SketchBox development launcher: reuses/starts Vite, copies the existing
# compiled executable to D:\SketchBox_DevRun, and launches it.
# It never recompiles Rust and never falls back to a release executable;
# build the debug executable separately if it is missing.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'src-tauri\target\debug\sketchbox-viewer.exe'
$devRun = 'D:\SketchBox_DevRun'
$targetExe = Join-Path $devRun 'sketchbox-viewer.exe'
$devUrl = 'http://127.0.0.1:5174/'

if (Get-Process -Name 'sketchbox-viewer' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $targetExe -or $_.Path -eq $exe }) {
    throw 'Close the running SketchBox development instance before relaunching.'
}

function Test-SketchBoxDevServer {
    try {
        $response = Invoke-WebRequest -Uri $devUrl -UseBasicParsing -TimeoutSec 2
        return ($response.StatusCode -eq 200 -and $response.Content -match 'SketchBox')
    } catch {
        return $false
    }
}

if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    Write-Error "Missing debug executable: $exe`nBuild it with 'cargo build --manifest-path src-tauri/Cargo.toml --locked' before using this launcher."
    exit 1
}

if (Test-SketchBoxDevServer) {
    Write-Host "Reusing SketchBox Vite server at $devUrl"
} else {
    Write-Host "Starting Vite development server at $devUrl ..."
    Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'dev' -WorkingDirectory $root -WindowStyle Hidden | Out-Null
    $deadline = (Get-Date).AddSeconds(45)
    while (-not (Test-SketchBoxDevServer)) {
        if ((Get-Date) -gt $deadline) {
            Write-Error "SketchBox Vite server did not answer at $devUrl within 45 seconds. Check port 5174 and run 'npm run dev' manually."
            exit 1
        }
        Start-Sleep -Milliseconds 500
    }
    Write-Host "Vite development server ready."
}

if (-not (Test-Path -LiteralPath $devRun)) {
    New-Item -ItemType Directory -Path $devRun -Force | Out-Null
}

Copy-Item -LiteralPath $exe -Destination $targetExe -Force
Write-Host "Copied executable to $targetExe"

Start-Process -FilePath $targetExe -WorkingDirectory $devRun
Write-Host "Launched SketchBox from $devRun"
