$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $taskRoot
try {
  node scripts/check.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Validation failed.' }
  node --test tests/core.test.cjs tests/background.test.cjs tests/blocking.test.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Tests failed.' }
  New-Item -ItemType Directory -Force -Path (Join-Path $taskRoot 'dist') | Out-Null
  $taskManifest = Get-Content -LiteralPath (Join-Path $taskRoot 'extension/manifest.json') -Raw | ConvertFrom-Json
  $archive = Join-Path $taskRoot "dist/slop-shield-$($taskManifest.version).zip"
  Add-Type -AssemblyName System.IO.Compression
  $taskExtensionRoot = (Resolve-Path -LiteralPath (Join-Path $taskRoot 'extension')).Path
  $taskArchiveStream = [System.IO.File]::Open($archive, [System.IO.FileMode]::Create)
  $taskZip = New-Object System.IO.Compression.ZipArchive($taskArchiveStream, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($taskAsset in Get-ChildItem -LiteralPath $taskExtensionRoot -Recurse -File) {
      $taskEntryName = $taskAsset.FullName.Substring($taskExtensionRoot.Length + 1).Replace('\', '/')
      $taskEntry = $taskZip.CreateEntry($taskEntryName, [System.IO.Compression.CompressionLevel]::Optimal)
      $taskEntryStream = $taskEntry.Open()
      $taskAssetStream = [System.IO.File]::OpenRead($taskAsset.FullName)
      try { $taskAssetStream.CopyTo($taskEntryStream) }
      finally { $taskAssetStream.Dispose(); $taskEntryStream.Dispose() }
    }
  } finally { $taskZip.Dispose(); $taskArchiveStream.Dispose() }
  Write-Host "Packaged extension: $archive"
} finally {
  Pop-Location
}
