# Custom local Windows Release build using the official GitHub compiler settings.
# Requires pnpm 9.15.9, Rust 1.99.1, MSVC, CMake and Vulkan SDK 1.4.309.0.
param(
    [string]$VulkanSdk = $env:VULKAN_SDK
)

$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
if (-not $VulkanSdk) {
    $VulkanSdk = Join-Path $env:LOCALAPPDATA 'Temp\opencode\VulkanSDK-1.4.309.0'
}
$sdk = $VulkanSdk
$target = Join-Path $repo 'target\github-main-build'
$configPath = Join-Path ([System.IO.Path]::GetTempPath()) ("meetily-github-" + [guid]::NewGuid().ToString('N') + '.json')

function Invoke-Checked {
    param([string]$Command, [string[]]$Arguments)
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command failed with exit code $LASTEXITCODE"
    }
}

$originalEnvironment = @{}
foreach ($name in @(
    'CARGO_TARGET_DIR', 'CMAKE_PROJECT_INCLUDE', 'RUSTFLAGS', 'RUSTUP_TOOLCHAIN',
    'VULKAN_SDK', 'VK_SDK_PATH', 'Vulkan_LIBRARY', 'Vulkan_INCLUDE_DIR',
    'PATH', 'CMAKE_DISABLE_FIND_PACKAGE_OpenSSL'
)) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

Push-Location $repo
try {
    # Match GitHub: Cargo 1.100 changed OUT_DIR layout, breaking native cache
    # verification and dependencies that still expect the earlier layout.
    $env:RUSTUP_TOOLCHAIN = '1.99.1'
    Invoke-Checked -Command rustc -Arguments @('--version')

    foreach ($file in @('Bin\glslc.exe', 'Lib\vulkan-1.lib', 'Include\vulkan\vulkan.h')) {
        if (-not (Test-Path -LiteralPath (Join-Path $sdk $file) -PathType Leaf)) {
            throw "Vulkan SDK incomplete or missing: $sdk. Set VULKAN_SDK or pass -VulkanSdk <path>."
        }
    }

    # Same compiler settings as the official Windows workflow. A separate output
    # directory prevents reuse of an earlier CPU-only build's native cache.
    $env:CARGO_TARGET_DIR = $target
    $env:CMAKE_PROJECT_INCLUDE = (Join-Path $repo '.github\force-portable-ggml.cmake').Replace('\', '/')
    $env:RUSTFLAGS = '-C target-cpu=x86-64-v2'
    $env:VULKAN_SDK = $sdk
    $env:VK_SDK_PATH = $sdk
    $env:Vulkan_LIBRARY = Join-Path $sdk 'Lib\vulkan-1.lib'
    $env:Vulkan_INCLUDE_DIR = Join-Path $sdk 'Include'
    $env:PATH = "$sdk\Bin;$env:PATH"

    $config = @{
        build = @{
            beforeBundleCommand = @{
                script = 'node .github/verify-portable-ggml.cjs target/github-main-build/x86_64-pc-windows-msvc/release'
                cwd = $repo
            }
        }
        bundle = @{
            createUpdaterArtifacts = $false
            windows = @{ signCommand = $null }
        }
    } | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText($configPath, $config, [System.Text.UTF8Encoding]::new($false))

    Set-Location (Join-Path $repo 'frontend')
    Invoke-Checked -Command pnpm.cmd -Arguments @('install', '--frozen-lockfile')
    Set-Location $repo

    Write-Host '=== Official-style build: CPU llama-helper ==='
    $env:CMAKE_DISABLE_FIND_PACKAGE_OpenSSL = 'TRUE'
    Invoke-Checked -Command cargo -Arguments @('build', '--release', '-p', 'llama-helper')
    [Environment]::SetEnvironmentVariable(
        'CMAKE_DISABLE_FIND_PACKAGE_OpenSSL',
        $originalEnvironment['CMAKE_DISABLE_FIND_PACKAGE_OpenSSL'],
        'Process'
    )
    $helper = Join-Path $target 'release\llama-helper.exe'
    if (-not (Test-Path -LiteralPath $helper)) { throw "Missing helper: $helper" }
    $binaries = Join-Path $repo 'frontend\src-tauri\binaries'
    New-Item -ItemType Directory -Force -Path $binaries | Out-Null
    Copy-Item -LiteralPath $helper -Destination (Join-Path $binaries 'llama-helper-x86_64-pc-windows-msvc.exe') -Force

    Set-Location (Join-Path $repo 'frontend')
    Write-Host '=== Official-style build: Release app with Vulkan and NSIS installer ==='
    Invoke-Checked -Command pnpm.cmd -Arguments @(
        'exec', 'tauri', 'build',
        '--target', 'x86_64-pc-windows-msvc',
        '--features', 'vulkan',
        '--bundles', 'nsis',
        '--config', $configPath
    )

    Set-Location $repo
    $bundle = Join-Path $target 'x86_64-pc-windows-msvc\release\bundle\nsis'
    Write-Host '=== Build complete ==='
    Get-ChildItem -LiteralPath $bundle -Filter '*.exe' | Select-Object FullName, Length, LastWriteTime | Format-List
    Invoke-Checked -Command git -Arguments @('status', '--short')
}
finally {
    foreach ($name in $originalEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process')
    }
    if (Test-Path -LiteralPath $configPath) {
        Remove-Item -LiteralPath $configPath -Force
    }
    Pop-Location
}
