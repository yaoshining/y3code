# Local OSS publisher signature. The private key is held only on GitHub-hosted
# ephemeral Windows runners. Neither runner nor user trust stores are modified.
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
    # Write cleanup marker before importing the project key into My.
    # Do not import a self-signed root into either the runner or user trust store.
    Set-Content -LiteralPath $marker -Value $thumb -NoNewline
    $cert = Import-PfxCertificate -FilePath $pfx -Password $password -CertStoreLocation Cert:\CurrentUser\My
    Require-Fingerprint $cert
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
    Remove-Item -LiteralPath $pfx -Force -ErrorAction SilentlyContinue
  }
  return
}
if ($Action -eq 'Cleanup') {
  if (Test-Path -LiteralPath $marker) {
    $thumb = Get-Content -LiteralPath $marker -Raw
    if ($thumb -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Invalid cleanup marker.' }
    $item = "Cert:\CurrentUser\My\$thumb"
    if (Test-Path $item) { Remove-Item -LiteralPath $item -DeleteKey -Force }
    Remove-Item -LiteralPath $marker -Force
  }
  return
}
if (-not $PePath -or -not (Test-Path -LiteralPath $PePath -PathType Leaf)) { throw 'Missing PE file.' }
if ($env:Y3_WINDOWS_SIGNER_THUMBPRINT -notmatch '^[a-fA-F0-9]{40}$') { throw 'Missing local signing identity.' }
$certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$env:Y3_WINDOWS_SIGNER_THUMBPRINT"
Require-Fingerprint $certificate

# WinVerifyTrust with WTD_UI_NONE and no online revocation requests validates
# the actual PE digest and Authenticode signature without trusting its root.
# For this explicitly self-signed, pinned leaf the only expected failure is
# CERT_E_UNTRUSTEDROOT. Bad digest, missing signature, expiry, usage and other
# policy failures are not accepted. The smoke test mutates a signed PE.
if (-not ('Y3LocalWinTrust' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Y3LocalWinTrust {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct FileInfo {
    public uint cbStruct;
    [MarshalAs(UnmanagedType.LPWStr)] public string filePath;
    public IntPtr fileHandle;
    public IntPtr knownSubject;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct TrustData {
    public uint cbStruct;
    public IntPtr policyCallbackData, sipClientData;
    public uint uiChoice, revocationChecks, unionChoice;
    public IntPtr fileInfo;
    public uint stateAction;
    public IntPtr stateData, urlReference;
    public uint provFlags, uiContext;
    public IntPtr signatureSettings;
  }
  [DllImport("wintrust.dll", ExactSpelling=true)]
  static extern uint WinVerifyTrust(IntPtr hwnd, ref Guid action, ref TrustData data);
  public static uint Verify(string path) {
    var file = new FileInfo { cbStruct=(uint)Marshal.SizeOf<FileInfo>(), filePath=path };
    IntPtr memory=Marshal.AllocHGlobal(Marshal.SizeOf<FileInfo>());
    Marshal.StructureToPtr(file,memory,false);
    var data = new TrustData {
      cbStruct=(uint)Marshal.SizeOf<TrustData>(), uiChoice=2, revocationChecks=0,
      unionChoice=1, fileInfo=memory, stateAction=1, provFlags=0x1010
    };
    var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
    try { return WinVerifyTrust(new IntPtr(-1), ref action, ref data); }
    finally {
      data.stateAction=2;
      WinVerifyTrust(new IntPtr(-1),ref action,ref data);
      Marshal.DestroyStructure<FileInfo>(memory);
      Marshal.FreeHGlobal(memory);
    }
  }
}
'@
}
# Get-AuthenticodeSignature may prefer a Microsoft catalog signature over
# an embedded signature on copied OS binaries. Inspect the actual embedded
# WIN_CERTIFICATE PKCS#7 signature instead and verify it cryptographically.
function Get-EmbeddedSigner([string]$path) {
  $bytes = [IO.File]::ReadAllBytes($path)
  if ($bytes.Length -lt 256) { throw 'Invalid PE size.' }
  $pe = [BitConverter]::ToUInt32($bytes, 60)
  if ($pe -gt ($bytes.Length - 24) -or [BitConverter]::ToUInt32($bytes,[int]$pe) -ne 0x4550) {
    throw 'Invalid PE signature.'
  }
  $optional = [int]$pe + 24
  $optionalSize = [BitConverter]::ToUInt16($bytes,[int]$pe + 20)
  $magic = [BitConverter]::ToUInt16($bytes,$optional)
  $directoryOffset = if ($magic -eq 0x10b) { 96 } elseif ($magic -eq 0x20b) { 112 } else { throw 'Invalid PE optional header.' }
  $security = $optional + $directoryOffset + 32
  if ($optionalSize -lt ($directoryOffset + 40) -or $security -gt ($bytes.Length - 8)) { throw 'Missing PE certificate table.' }
  $offset = [BitConverter]::ToUInt32($bytes,$security)
  $size = [BitConverter]::ToUInt32($bytes,$security + 4)
  if ($offset -eq 0 -or $size -lt 8 -or ([uint64]$offset + [uint64]$size) -gt $bytes.Length) {
    throw 'Invalid embedded Authenticode certificate table.'
  }
  $length = [BitConverter]::ToUInt32($bytes,[int]$offset)
  $type = [BitConverter]::ToUInt16($bytes,[int]$offset + 6)
  if ($length -lt 8 -or $length -gt $size -or $type -ne 2 -or ([Math]::Ceiling($length / 8) * 8) -ne $size) {
    throw 'Expected one embedded PKCS#7 Authenticode signature.'
  }
  $content = [byte[]]::new([int]$length - 8)
  [Array]::Copy($bytes, [int]$offset + 8, $content, 0, $content.Length)
  $cms = [System.Security.Cryptography.Pkcs.SignedCms]::new()
  $cms.Decode($content)
  if ($cms.SignerInfos.Count -ne 1) { throw 'Expected exactly one embedded Authenticode signer.' }
  $cms.CheckSignature($true)
  return $cms.SignerInfos[0].Certificate
}
# The Windows SIP recognizes PE .dll extensions; a Node addon is a PE DLL
# with another suffix. Sign/verify identical bytes as a temporary .dll, then
# copy back only after successful validation.
$working = $PePath
$addon = [IO.Path]::GetExtension($PePath) -eq '.node'
if ($addon) {
  $working = Join-Path $env:RUNNER_TEMP ("y3-sign-addon-" + [Guid]::NewGuid() + ".dll")
  Copy-Item -LiteralPath $PePath -Destination $working
}
try {
  if ($Action -eq 'Sign') {
    & $env:Y3_WINDOWS_SIGNTOOL sign /sha1 $certificate.Thumbprint /s My /fd SHA256 $working
    if ($LASTEXITCODE -ne 0) { throw 'Local Authenticode signing failed.' }
  }
  $signer = Get-EmbeddedSigner $working
  Require-Fingerprint $signer
  $result = [Y3LocalWinTrust]::Verify($working)
  if ($result -ne 0 -and $result -ne [uint32]2148204809) {
    throw ('Authenticode integrity verification failed: 0x{0:X8}' -f $result)
  }
  if ($addon -and $Action -eq 'Sign') { Copy-Item -LiteralPath $working -Destination $PePath -Force }
  if ($Action -eq 'Verify') { Write-Output (Fingerprint $signer) }
} finally {
  if ($addon) { Remove-Item -LiteralPath $working -Force -ErrorAction SilentlyContinue }
}
