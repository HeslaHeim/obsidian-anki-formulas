# Only for the optional Windows desktop integration tests. Writes inside .lab.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$lab = Join-Path $root '.lab'
$downloads = Join-Path $lab 'downloads'
New-Item -ItemType Directory -Path $downloads -Force | Out-Null
foreach ($path in @($lab, $downloads)) {
    if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Test directories must be ordinary local folders.'
    }
}

function Get-FormulaFixture {
    param([string]$File, [string]$Uri, [string]$Sha256)
    $dest = Join-Path $downloads $File
    if (-not (Test-Path -LiteralPath $dest)) {
        & curl.exe --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --max-time 100 --retry 3 --output $dest $Uri
        if ($LASTEXITCODE -ne 0) { throw "Failed to fetch $File" }
    }
    if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Unrecognized $File. Review its origin and version before running the lab."
    }
    Write-Host "Verified $File"
}

Get-FormulaFixture 'AnkiConnect.ankiaddon' 'https://ankiweb.net/shared/download/2055492159?v=2.1&p=261100' 'EC3A17FE23D802B6FC37E04AB263FB79A5C0B82990FCD340E9EA1A27EC7BB975'
Get-FormulaFixture 'python.zip' 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' '9E35319BFFEDAB8B36AD44D8F377CB4F1733BCEC257A0B6D04D94F01486DDB38'
$py = Join-Path $lab 'py'
if (-not (Test-Path -LiteralPath $py)) {
    Expand-Archive -LiteralPath (Join-Path $downloads 'python.zip') -DestinationPath $py
}
$signature = Get-AuthenticodeSignature -LiteralPath (Join-Path $py 'python.exe')
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation') {
    throw 'Python signature check failed.'
}
Write-Host 'Ready for npm run test:desktop. No Anki instance was contacted.'
