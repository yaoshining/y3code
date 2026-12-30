# Synthetic certificate only, no project or user signing secrets.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'The certificate smoke test may only run on a disposable GitHub-hosted runner.'
}
$work = Join-Path $env:RUNNER_TEMP ('y3-sign-test-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
$script = Join-Path $PSScriptRoot 'y3-windows-local-sign.ps1'
$thumb = $null
try {
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Y3 Code Open Source' -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy Exportable -KeyLength 2048 -NotAfter (Get-Date).AddDays(1)
  $thumb = $cert.Thumbprint
  $env:Y3_WINDOWS_CERT_SHA256 = $cert.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant()
  $env:Y3_WINDOWS_SIGNING_PFX_PASSWORD = [Guid]::NewGuid().ToString('N')
  $pfx = Join-Path $work 'fixture.pfx'
  Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString $env:Y3_WINDOWS_SIGNING_PFX_PASSWORD -AsPlainText -Force) | Out-Null
  $env:Y3_WINDOWS_SIGNING_PFX_BASE64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($pfx))
  Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumb" -DeleteKey -Force
  & $script -Action Prepare
  # Prepare writes public runner configuration for subsequent workflow steps.
  # Read only the two public assignments for this single-process fixture.
  foreach ($line in Get-Content -LiteralPath $env:GITHUB_ENV) {
    if ($line -match '^(Y3_WINDOWS_SIGNER_THUMBPRINT|Y3_WINDOWS_SIGNTOOL)=(.+)$') {
      [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
  }
  Remove-Item Env:\Y3_WINDOWS_SIGNING_PFX_BASE64,Env:\Y3_WINDOWS_SIGNING_PFX_PASSWORD
  $fixture = Join-Path $work 'fixture.exe'
  Copy-Item -LiteralPath "$env:WINDIR\System32\cmd.exe" -Destination $fixture
  & $script -Action Sign -PePath $fixture
  & $script -Action Verify -PePath $fixture
  # Exercise the same PE handling for native addons and libraries.
  foreach ($extension in @('dll','node')) {
    $native = Join-Path $work ("fixture." + $extension)
    Copy-Item -LiteralPath "$env:WINDIR\System32\kernel32.dll" -Destination $native
    & $script -Action Sign -PePath $native
    & $script -Action Verify -PePath $native
  }
  $stream = [IO.File]::Open($fixture, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite)
  try {
    [void]$stream.Seek(4096, [IO.SeekOrigin]::Begin)
    $byte = $stream.ReadByte()
    if ($byte -lt 0) { throw 'Invalid PE fixture.' }
    [void]$stream.Seek(4096, [IO.SeekOrigin]::Begin)
    $stream.WriteByte([byte]($byte -bxor 1))
  } finally { $stream.Dispose() }
  $rejected = $false
  try { & $script -Action Verify -PePath $fixture } catch { $rejected = $true }
  if (-not $rejected) { throw 'Tampered signed PE was incorrectly accepted.' }
  Write-Host 'Local signing, expected certificate, and changed-content rejection passed.'
} finally {
  & $script -Action Cleanup
  if ($thumb) {
    foreach ($store in @('My','Root')) {
      $item = "Cert:\CurrentUser\$store\$thumb"
      if (Test-Path $item) { throw 'Fixture signing certificate was not removed.' }
    }
  }
  Remove-Item -LiteralPath $work -Recurse -Force
}
