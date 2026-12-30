# Local OSS publisher signature. The private key and temporary trust anchor are
# used only on GitHub-hosted ephemeral Windows runners, never user machines.
param(
  [Parameter(Mandatory = $true)][ValidateSet('Prepare','Sign','Verify','Cleanup')][string]$Action,
  [string]$PePath
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Local release signing is restricted to GitHub-hosted ephemeral runners.'
}
$marker = Join-Path $env:RUNNER_TEMP 'y3-local-signing-thumbprint'
function Fingerprint($cert) {
  $cert.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant()
}
function Require-Fingerprint($cert) {
  if ($null -eq $cert -or (Fingerprint $cert) -ne $env:Y3_WINDOWS_CERT_SHA256.ToLowerInvariant()) {
    throw 'Unexpected Y3 local release certificate.'
  }
}
if ($Action -eq 'Prepare') {
  if ($env:Y3_WINDOWS_CERT_SHA256 -notmatch '^[a-fA-F0-9]{64}$' -or -not $env:Y3_WINDOWS_SIGNING_PFX_BASE64 -or -not $env:Y3_WINDOWS_SIGNING_PFX_PASSWORD) {
    throw 'Missing Y3 Windows local release signing configuration.'
  }
  $pfxBytes = [Convert]::FromBase64String($env:Y3_WINDOWS_SIGNING_PFX_BASE64)
  $password = ConvertTo-SecureString $env:Y3_WINDOWS_SIGNING_PFX_PASSWORD -AsPlainText -Force
  $pfx = Join-Path $env:RUNNER_TEMP 'y3-local-release.pfx'
  $cer = Join-Path $env:RUNNER_TEMP 'y3-local-release.cer'
  try {
    [IO.File]::WriteAllBytes($pfx, $pfxBytes)
    $candidate = Get-PfxData -FilePath $pfx -Password $password
    $certs = @($candidate.EndEntityCertificates)
    if ($certs.Count -ne 1) { throw 'Expected one Y3 local code signing certificate.' }
    $candidateCert = $certs[0]
    Require-Fingerprint $candidateCert
    if ($candidateCert.Subject -ne 'CN=Y3 Code Open Source' -or $candidateCert.Subject -ne $candidateCert.Issuer) { throw 'Expected the explicitly self-signed OSS publisher certificate.' }
    # Get-PfxData returns X509Certificate2, not a certificate-provider item
    # with PowerShell's EnhancedKeyUsageList adapter. Decode the actual EKU extension.
    $extensions = @($candidateCert.Extensions | Where-Object {$_.Oid.Value -eq '2.5.29.37'})
    if ($extensions.Count -ne 1) { throw 'Expected one certificate EKU extension.' }
    $eku = [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($extensions[0], $extensions[0].Critical)
    if (@($eku.EnhancedKeyUsages | Where-Object {$_.Value -eq '1.3.6.1.5.5.7.3.3'}).Count -ne 1) {
      throw 'Expected Code Signing extended key usage.'
    }
    $thumb = $candidateCert.Thumbprint
    foreach ($store in @('My','Root')) {
      if (Test-Path "Cert:\CurrentUser\$store\$thumb") { throw 'Signing certificate unexpectedly already exists on runner.' }
    }
    # Write cleanup marker before importing anything. The current-user root is
    # used solely to verify Authenticode integrity on this disposable runner.
    # No trust store changes or root CA installation are performed on clients.
    Set-Content -LiteralPath $marker -Value $thumb -NoNewline
    $cert = Import-PfxCertificate -FilePath $pfx -Password $password -CertStoreLocation Cert:\CurrentUser\My
    Require-Fingerprint $cert
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    Import-Certificate -FilePath $cer -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
    "Y3_WINDOWS_SIGNER_THUMBPRINT=$thumb" >> $env:GITHUB_ENV
    $architecture = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $tools = Get-ChildItem -LiteralPath "$([Environment]::GetFolderPath('ProgramFilesX86'))\Windows Kits\10\bin" -Recurse -Filter signtool.exe |
      Where-Object { $_.FullName -match '\\(arm64|x64)\\signtool\.exe$' } |
      Sort-Object FullName -Descending
    $tool = $tools | Where-Object {$_.Directory.Name -eq $architecture} | Select-Object -First 1
    if (!$tool) { $tool = $tools | Where-Object {$_.Directory.Name -eq 'x64'} | Select-Object -First 1 }
    if (!$tool) { throw 'Windows SDK signtool.exe not found.' }
    "Y3_WINDOWS_SIGNTOOL=$($tool.FullName)" >> $env:GITHUB_ENV
  } finally {
    Remove-Item -LiteralPath $pfx,$cer -Force -ErrorAction SilentlyContinue
  }
  return
}
if ($Action -eq 'Cleanup') {
  if (Test-Path -LiteralPath $marker) {
    $thumb = Get-Content -LiteralPath $marker -Raw
    if ($thumb -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Invalid cleanup marker.' }
    foreach ($store in @('My','Root')) {
      $item = "Cert:\CurrentUser\$store\$thumb"
      if (Test-Path $item) {
        if ($store -eq 'My') { Remove-Item -LiteralPath $item -DeleteKey -Force }
        else { Remove-Item -LiteralPath $item -Force }
      }
    }
    Remove-Item -LiteralPath $marker -Force
  }
  return
}
if (-not $PePath -or -not (Test-Path -LiteralPath $PePath -PathType Leaf)) { throw 'Missing PE file.' }
if ($env:Y3_WINDOWS_SIGNER_THUMBPRINT -notmatch '^[a-fA-F0-9]{40}$') { throw 'Missing local signing identity.' }
$certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$env:Y3_WINDOWS_SIGNER_THUMBPRINT"
Require-Fingerprint $certificate
if ($Action -eq 'Sign') {
  # Sign before electron-builder computes updater digests and blockmaps.
  & $env:Y3_WINDOWS_SIGNTOOL sign /sha1 $certificate.Thumbprint /s My /fd SHA256 $PePath
  if ($LASTEXITCODE -ne 0) { throw 'Local Authenticode signing failed.' }
}
$actual = Get-AuthenticodeSignature -LiteralPath $PePath
Require-Fingerprint $actual.SignerCertificate
if ($actual.Status -ne 'Valid') { throw "Authenticode verification failed: $($actual.Status)" }
& $env:Y3_WINDOWS_SIGNTOOL verify /pa /q $PePath
if ($LASTEXITCODE -ne 0) { throw 'Authenticode signature integrity verification failed.' }
