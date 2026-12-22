# Custom Windows CUDA Release installer for RTX 2060 (sm_75) and CUDA Toolkit 13.5.
# Builds the installer only; does not install or launch the application.
param(
    [string]$CudaPath = $env:CUDA_PATH,
    [ValidatePattern('^\d+$')]
    [string]$CudaArchitecture = '75'
)

$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
if (-not $CudaPath) {
    $CudaPath = Join-Path $env:ProgramFiles 'NVIDIA GPU Computing Toolkit\CUDA\v13.5'
}
$cuda = $CudaPath
$target = Join-Path $repo 'target\cuda-release-install'
$configPath = Join-Path ([System.IO.Path]::GetTempPath()) ("meetily-cuda-release-" + [guid]::NewGuid().ToString('N') + '.json')

function Invoke-Checked {
    param([string]$Command, [string[]]$Arguments)
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE" }
}

$originalEnvironment = @{}
foreach ($name in @(
    'CARGO_TARGET_DIR', 'CMAKE_PROJECT_INCLUDE', 'RUSTFLAGS', 'RUSTUP_TOOLCHAIN',
    'CUDA_PATH', 'CUDAToolkit_ROOT', 'CudaToolkitDir', 'CudaToolkitCustomDir',
    'CMAKE_CUDA_ARCHITECTURES', 'CMAKE_CUDA_STANDARD', 'CMAKE_CXX_STANDARD',
    'NVCC_PREPEND_FLAGS', 'PATH', 'CMAKE_DISABLE_FIND_PACKAGE_OpenSSL'
)) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

Push-Location $repo
try {
    # Match GitHub: Cargo 1.100 changed OUT_DIR layout, breaking native cache
    # verification and dependencies that still expect the earlier layout.
    $env:RUSTUP_TOOLCHAIN = '1.99.1'
    Invoke-Checked -Command rustc -Arguments @('--version')

    if (-not (Test-Path -LiteralPath (Join-Path $cuda 'bin\nvcc.exe') -PathType Leaf)) {
        throw "CUDA Toolkit missing: $cuda. Set CUDA_PATH or pass -CudaPath <path>."
    }

    $env:CARGO_TARGET_DIR = $target
    $env:CMAKE_PROJECT_INCLUDE = (Join-Path $repo '.github\force-portable-ggml.cmake').Replace('\', '/')
    $env:RUSTFLAGS = '-C target-cpu=x86-64-v2'
    $env:CUDA_PATH = $cuda
    $env:CUDAToolkit_ROOT = $cuda
    $env:CudaToolkitDir = $cuda.TrimEnd('\') + '\'
    $env:CudaToolkitCustomDir = $env:CudaToolkitDir
    $env:CMAKE_CUDA_ARCHITECTURES = $CudaArchitecture
    $env:CMAKE_CUDA_STANDARD = '17'
    $env:CMAKE_CXX_STANDARD = '17'
    $env:NVCC_PREPEND_FLAGS = '--std=c++17 -Xcompiler=/Zc:preprocessor'
    $env:PATH = "$cuda\bin\x64;$cuda\bin;$env:PATH"

    $resources = @{
        'templates' = 'templates'
        'binaries/onnxruntime' = '.'
    }
    foreach ($dll in @('cudart64_13.dll', 'cublas64_13.dll', 'cublasLt64_13.dll')) {
        $source = Join-Path $cuda "bin\x64\$dll"
        if (-not (Test-Path -LiteralPath $source)) { throw "Missing CUDA runtime: $source" }
        $resources[$source.Replace('\', '/')] = $dll
    }
    $config = @{
        build = @{
            beforeBundleCommand = @{
                script = 'node .github/verify-portable-ggml.cjs target/cuda-release-install/x86_64-pc-windows-msvc/release'
                cwd = $repo
            }
        }
        bundle = @{
            resources = $resources
            createUpdaterArtifacts = $false
            windows = @{ signCommand = $null }
        }
    } | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText($configPath, $config, [System.Text.UTF8Encoding]::new($false))

    Set-Location (Join-Path $repo 'frontend')
    Invoke-Checked -Command pnpm.cmd -Arguments @('install', '--frozen-lockfile')
    Set-Location $repo

    Write-Host "=== CUDA Release: llama-helper, sm_$CudaArchitecture ==="
    $env:CMAKE_DISABLE_FIND_PACKAGE_OpenSSL = 'TRUE'
    # CUDA 13.5/CCCL requires C++17 even during CMake compiler identification.
    # Pre-include the iterator header for llama.cpp without modifying Cargo sources.
    $env:NVCC_PREPEND_FLAGS = '--std=c++17 -Xcompiler=/Zc:preprocessor -I"' + $cuda + '\include\cccl" --pre-include=cuda/iterator'
    Invoke-Checked -Command cargo -Arguments @('build', '--locked', '--release', '-p', 'llama-helper', '--features', 'cuda')
    $env:NVCC_PREPEND_FLAGS = '--std=c++17 -Xcompiler=/Zc:preprocessor'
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
    Write-Host '=== CUDA Release: Meetily and NSIS installer with CUDA runtime DLLs ==='
    Invoke-Checked -Command pnpm.cmd -Arguments @(
        'exec', 'tauri', 'build',
        '--target', 'x86_64-pc-windows-msvc',
        '--features', 'cuda',
        '--bundles', 'nsis',
        '--config', $configPath
    )
    Set-Location $repo
    Write-Host '=== CUDA installer ready (not installed yet) ==='
    Get-ChildItem (Join-Path $target 'x86_64-pc-windows-msvc\release\bundle\nsis') -Filter '*.exe' |
        Select-Object FullName, Length, LastWriteTime | Format-List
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
