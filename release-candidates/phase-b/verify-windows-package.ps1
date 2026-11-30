# Read-only verification. Never execute a package or change Windows trust settings.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$PackagePath,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSha256,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$TrustedSignerCertificateSha256
)
$ErrorActionPreference='Stop'
$item=Get-Item -LiteralPath $PackagePath
if($item.PSIsContainer -or $item.Extension -ne '.exe' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected package type'}
$stream=[IO.File]::Open($item.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
$sha=[Security.Cryptography.SHA256]::Create()
try {
 $hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()
 if($hash -ne $ExpectedSha256.ToLowerInvariant()){throw 'Package digest mismatch'}
 $sig=Get-AuthenticodeSignature -LiteralPath $item.FullName
 if($sig.Status -ne 'Valid' -or $null -eq $sig.SignerCertificate){throw 'Trusted Windows signature required'}
 $fingerprint=([BitConverter]::ToString($sha.ComputeHash($sig.SignerCertificate.RawData))).Replace('-','').ToLowerInvariant()
 if($fingerprint -ne $TrustedSignerCertificateSha256.ToLowerInvariant()){throw 'Unexpected publisher certificate'}
 $stream.Position=0
 $again=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()
 if($again -ne $hash){throw 'Package changed during verification'}
 [ordered]@{product='CHS-SOFTWARE-001';platform='windows-x64';sha256=$hash;signerCertificateSha256=$fingerprint;nativeSignatureVerified=$true;installAllowed=$false;productionReleaseEnabled=$false} | ConvertTo-Json -Compress
} finally {$sha.Dispose();$stream.Dispose()}
