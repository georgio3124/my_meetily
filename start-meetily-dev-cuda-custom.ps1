# Usage : .\start-meetily-dev-cuda-custom.ps1
# Executer depuis un Developer PowerShell for VS avec les outils C++ installes.
# Prerequis : Node.js, Rust, CMake et CUDA Toolkit.
# L'architecture 75 correspond a la RTX 2060 ; adapter pour un autre GPU.
param(
    [ValidatePattern('^\d+$')]
    [string]$CudaArchitecture = '75',
    # Compiler les binaires natifs de developpement sans ouvrir l'application.
    [switch]$BuildOnly
)

$ErrorActionPreference = 'Stop'

function Invoke-Checked {
    param(
        [string]$Command,
        [string[]]$Arguments
    )

    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Echec de '$Command $($Arguments -join ' ')' (code $LASTEXITCODE)."
    }
}

$originalEnvironment = @{}
foreach ($name in @('Path', 'CMAKE_CUDA_ARCHITECTURES', 'CMAKE_CUDA_STANDARD', 'CMAKE_CXX_STANDARD', 'CUDA_PATH', 'CUDAToolkit_ROOT', 'CudaToolkitDir', 'CudaToolkitCustomDir', 'NVCC_PREPEND_FLAGS', 'RUSTUP_TOOLCHAIN', 'CMAKE_DISABLE_FIND_PACKAGE_OpenSSL')) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

Push-Location $PSScriptRoot
try {
    # Garder la disposition OUT_DIR attendue par Tauri et ONNX Runtime.
    $env:RUSTUP_TOOLCHAIN = '1.99.1'
    Invoke-Checked -Command rustc -Arguments @('--version')

    # Retrouver CUDA meme dans un terminal ouvert avant son installation.
    $cudaPath = $null
    $cudaCandidates = @(
        $env:CUDA_PATH
        [Environment]::GetEnvironmentVariable('CUDA_PATH', 'User')
        [Environment]::GetEnvironmentVariable('CUDA_PATH', 'Machine')
    )
    foreach ($candidate in $cudaCandidates) {
        if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate 'bin\nvcc.exe'))) {
            $cudaPath = (Resolve-Path -LiteralPath $candidate).Path
            break
        }
    }
    if (-not $cudaPath) {
        $nvcc = Get-Command nvcc.exe -ErrorAction SilentlyContinue
        if ($nvcc) {
            $cudaPath = Split-Path -Parent (Split-Path -Parent $nvcc.Source)
        }
    }
    if (-not $cudaPath) {
        throw 'CUDA Toolkit introuvable. Installez-le puis rouvrez PowerShell, ou definissez CUDA_PATH.'
    }

    $env:CUDA_PATH = $cudaPath
    $env:Path = (Join-Path $cudaPath 'bin') + ';' + $env:Path
    # Les DLL CUDA 13.5 sont dans bin\x64, contrairement aux anciens toolkits.
    $cudaRuntime = Join-Path $cudaPath 'bin\x64'
    if (Test-Path -LiteralPath $cudaRuntime) {
        $env:Path = $cudaRuntime + ';' + $env:Path
    }
    # CMake et l'integration CUDA de Visual Studio utilisent des variables distinctes.
    $env:CUDAToolkit_ROOT = $cudaPath
    $env:CudaToolkitDir = $cudaPath.TrimEnd('\') + '\'
    $env:CudaToolkitCustomDir = $env:CudaToolkitDir
    # CCCL recent exige C++17 et le preprocesseur conforme MSVC, aussi pour Whisper.
    $env:NVCC_PREPEND_FLAGS = "$($env:NVCC_PREPEND_FLAGS) --std=c++17 -Xcompiler=/Zc:preprocessor"
    $env:CMAKE_CUDA_STANDARD = '17'
    $env:CMAKE_CXX_STANDARD = '17'
    Write-Host "CUDA Toolkit : $cudaPath"

    # Les binaires dev peuvent dependre du CRT Debug, non redistribuable.
    # Le rendre accessible uniquement au processus de developpement.
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (Test-Path -LiteralPath $vswhere) {
        $vsPath = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if ($LASTEXITCODE -eq 0 -and $vsPath) {
            $debugCrt = Get-ChildItem -Path (Join-Path $vsPath 'VC\Redist\MSVC\*\debug_nonredist\x64\Microsoft.VC*.DebugCRT') -Directory -ErrorAction SilentlyContinue |
                Sort-Object FullName -Descending | Select-Object -First 1
            if ($debugCrt) {
                $env:Path = $debugCrt.FullName + ';' + $env:Path
            }
        }
    }
    $kits = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' -ErrorAction SilentlyContinue
    if ($kits -and $kits.KitsRoot10) {
        $debugUcrt = Get-ChildItem -Path (Join-Path $kits.KitsRoot10 'bin\*\x64\ucrt\ucrtbased.dll') -ErrorAction SilentlyContinue |
            Sort-Object FullName -Descending | Select-Object -First 1
        if ($debugUcrt) {
            $env:Path = $debugUcrt.DirectoryName + ';' + $env:Path
        }
    }

    foreach ($tool in @('node', 'npm', 'cargo', 'rustc', 'cmake', 'nvcc')) {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "Outil manquant : $tool. Installez les prerequis, puis rouvrez Developer PowerShell for VS."
        }
    }

    Invoke-Checked -Command nvcc -Arguments @('--version')
    $env:CMAKE_CUDA_ARCHITECTURES = $CudaArchitecture

    $pnpmVersion = $null
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
        $pnpmVersion = & pnpm --version
        if ($LASTEXITCODE -ne 0) {
            throw 'Impossible de verifier la version de pnpm.'
        }
    }
    if ($pnpmVersion -ne '9.15.9') {
        Write-Host 'Installation de pnpm 9.15.9...'
        Invoke-Checked -Command npm -Arguments @('install', '-g', 'pnpm@9.15.9')
    }

    Set-Location (Join-Path $PSScriptRoot 'frontend')
    Invoke-Checked -Command pnpm -Arguments @('install', '--frozen-lockfile')

    Set-Location $PSScriptRoot
    Write-Host "Compilation de llama-helper avec CUDA (architecture $CudaArchitecture)..."
    # CUDA 13.5/CCCL ne fournit plus ces iterateurs par inclusion transitive
    # de cub.cuh. Ajouter l'en-tete sans modifier les sources du cache Cargo.
    $previousNvccFlags = $env:NVCC_PREPEND_FLAGS
    try {
        # Comme le workflow GitHub, le helper sans HTTPS n'utilise pas OpenSSL.
        $env:CMAKE_DISABLE_FIND_PACKAGE_OpenSSL = 'TRUE'
        $ccclInclude = Join-Path $cudaPath 'include\cccl'
        if (Test-Path -LiteralPath (Join-Path $ccclInclude 'cuda\iterator')) {
            $env:NVCC_PREPEND_FLAGS = "$previousNvccFlags -I`"$ccclInclude`" --pre-include=cuda/iterator"
        }
        Invoke-Checked -Command cargo -Arguments @('build', '-p', 'llama-helper', '--features', 'cuda')
    }
    finally {
        [Environment]::SetEnvironmentVariable('NVCC_PREPEND_FLAGS', $previousNvccFlags, 'Process')
        [Environment]::SetEnvironmentVariable(
            'CMAKE_DISABLE_FIND_PACKAGE_OpenSSL',
            $originalEnvironment['CMAKE_DISABLE_FIND_PACKAGE_OpenSSL'],
            'Process'
        )
    }

    $rustInfo = & rustc -vV
    if ($LASTEXITCODE -ne 0) {
        throw 'Impossible de determiner la cible Rust.'
    }
    $hostLine = $rustInfo | Select-String '^host:\s*(\S+)$'
    if (-not $hostLine) {
        throw 'Cible host absente de la sortie de rustc -vV.'
    }
    $hostTriple = $hostLine.Matches[0].Groups[1].Value

    # Respecter aussi un repertoire target personnalise dans la configuration Cargo.
    $metadataJson = & cargo metadata --no-deps --format-version 1
    if ($LASTEXITCODE -ne 0) {
        throw 'Impossible de determiner le repertoire de sortie Cargo.'
    }
    $metadata = ($metadataJson -join "`n") | ConvertFrom-Json
    $helper = Join-Path $metadata.target_directory 'debug\llama-helper.exe'
    if (-not (Test-Path -LiteralPath $helper)) {
        throw "Executable introuvable : $helper. Ce script attend une compilation native sans cible Cargo personnalisee."
    }

    $binaries = Join-Path $PSScriptRoot 'frontend\src-tauri\binaries'
    New-Item -ItemType Directory -Force -Path $binaries | Out-Null
    Copy-Item -LiteralPath $helper -Destination (Join-Path $binaries "llama-helper-$hostTriple.exe") -Force

    if ($BuildOnly) {
        Set-Location (Join-Path $PSScriptRoot 'frontend\src-tauri')
        Write-Host 'Compilation native de Meetily avec CUDA (sans lancement)...'
        Invoke-Checked -Command cargo -Arguments @('build', '--no-default-features', '--features', 'platform-default,cuda')
    }
    else {
        Set-Location (Join-Path $PSScriptRoot 'frontend')
        Write-Host 'Compilation et lancement de Meetily avec CUDA...'
        Invoke-Checked -Command pnpm -Arguments @('run', 'tauri:dev:cuda')
    }
}
finally {
    foreach ($name in $originalEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process')
    }
    Pop-Location
}
