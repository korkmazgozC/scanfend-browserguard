<#
.SYNOPSIS
  Scanfend Browser Guard: force-installs the extension in Chrome, Edge and Brave and writes its managed
  configuration (tenantId, enrollmentToken, apiBaseUrl) to the policy registry.

.DESCRIPTION
  Use it as an Intune platform script / remediation, a GPO startup script, or by hand.
  Machine scope (default) writes HKLM and needs administrator rights; User scope writes HKCU.
  Existing ExtensionInstallForcelist entries of other extensions are kept.
  Run with -Remove to undo everything this script wrote.

  -Source SelfHosted (default) installs the signed package from the project's GitHub releases
  (fixed id nboopkbmmaeimchbhnadgfjmaobiobpl, updates itself from the latest release; ADR-0016).
  Chrome and Edge install such packages only on domain-joined, Entra-joined or MDM-managed
  Windows devices. -Source Store installs from the Chrome Web Store / Edge Add-ons instead and
  needs the store ids. Brave reads the same Chromium policies under BraveSoftware\Brave and installs
  from the Chrome Web Store, so with -Source Store it uses -ChromeExtensionId (ADR-0022).

.EXAMPLE
  .\scanfend-policy.ps1 -TenantId <tenant-uuid> -EnrollmentToken <token> -ApiBaseUrl https://guard.example.com

.EXAMPLE
  .\scanfend-policy.ps1 -Source Store -ChromeExtensionId <chrome-store-id> -EdgeExtensionId <edge-store-id> `
      -TenantId <tenant-uuid> -EnrollmentToken <token> -ApiBaseUrl https://guard.example.com

.EXAMPLE
  .\scanfend-policy.ps1 -Browser Chrome,Edge,Brave -TenantId <tenant-uuid> -EnrollmentToken <token> -ApiBaseUrl https://guard.example.com

.EXAMPLE
  .\scanfend-policy.ps1 -Remove
#>
[CmdletBinding()]
param(
  [string]$TenantId,
  [string]$EnrollmentToken,
  [string]$ApiBaseUrl,
  [string]$PrivacyNoticeUrl,
  [ValidateSet('SelfHosted', 'Store')][string]$Source = 'SelfHosted',
  [ValidateSet('Chrome', 'Edge', 'Brave')][string[]]$Browser = @('Chrome', 'Edge'),
  [string]$ChromeExtensionId,
  [string]$EdgeExtensionId,
  [ValidateSet('Machine', 'User')][string]$Scope = 'Machine',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$hive = if ($Scope -eq 'Machine') { 'HKLM:' } else { 'HKCU:' }

# Self-hosted package (apps/extension/signing.json): same id in both browsers.
$SelfHostedId = 'nboopkbmmaeimchbhnadgfjmaobiobpl'
$SelfHostedUpdate = 'https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml'

$browsers = @()
if ($Source -eq 'SelfHosted') {
  if ($Browser -contains 'Chrome') {
    $browsers += @{ Name = 'Chrome'; Id = $SelfHostedId; Base = "$hive\Software\Policies\Google\Chrome"; Update = $SelfHostedUpdate }
  }
  if ($Browser -contains 'Edge') {
    $browsers += @{ Name = 'Edge'; Id = $SelfHostedId; Base = "$hive\Software\Policies\Microsoft\Edge"; Update = $SelfHostedUpdate }
  }
  if ($Browser -contains 'Brave') {
    $browsers += @{ Name = 'Brave'; Id = $SelfHostedId; Base = "$hive\Software\Policies\BraveSoftware\Brave"; Update = $SelfHostedUpdate }
  }
} else {
  if ($ChromeExtensionId) {
    $browsers += @{ Name = 'Chrome'; Id = $ChromeExtensionId; Base = "$hive\Software\Policies\Google\Chrome"; Update = 'https://clients2.google.com/service/update2/crx' }
    if ($Browser -contains 'Brave') {
      $browsers += @{ Name = 'Brave'; Id = $ChromeExtensionId; Base = "$hive\Software\Policies\BraveSoftware\Brave"; Update = 'https://clients2.google.com/service/update2/crx' }
    }
  }
  if ($EdgeExtensionId) {
    $browsers += @{ Name = 'Edge'; Id = $EdgeExtensionId; Base = "$hive\Software\Policies\Microsoft\Edge"; Update = 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' }
  }
  if ($browsers.Count -eq 0) { throw 'With -Source Store give -ChromeExtensionId and/or -EdgeExtensionId.' }
}

foreach ($b in $browsers) {
  if ($b.Id -notmatch '^[a-p]{32}$') { throw "$($b.Name) extension id must be 32 letters a-p: $($b.Id)" }
}

if (-not $Remove) {
  if ($TenantId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { throw 'TenantId must be a UUID.' }
  if (-not $EnrollmentToken -or $EnrollmentToken.Length -lt 16) { throw 'EnrollmentToken is missing or too short.' }
  if ($ApiBaseUrl -notmatch '^https://') { throw 'ApiBaseUrl must start with https://' }
  if ($PrivacyNoticeUrl -and $PrivacyNoticeUrl -notmatch '^https://') { throw 'PrivacyNoticeUrl must start with https://' }
}

function Set-Forcelist([hashtable]$b) {
  $key = "$($b.Base)\ExtensionInstallForcelist"
  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
  $props = (Get-ItemProperty -Path $key).PSObject.Properties | Where-Object { $_.Name -match '^\d+$' }
  $entry = "$($b.Id);$($b.Update)"
  $existing = $props | Where-Object { $_.Value -like "$($b.Id);*" -or $_.Value -eq $b.Id }
  if ($existing) {
    foreach ($p in $existing) { Set-ItemProperty -Path $key -Name $p.Name -Value $entry }
    return
  }
  $next = 1
  $used = @($props | ForEach-Object { [int]$_.Name })
  while ($used -contains $next) { $next++ }
  New-ItemProperty -Path $key -Name "$next" -Value $entry -PropertyType String -Force | Out-Null
}

function Remove-Forcelist([hashtable]$b) {
  $key = "$($b.Base)\ExtensionInstallForcelist"
  if (-not (Test-Path $key)) { return }
  $props = (Get-ItemProperty -Path $key).PSObject.Properties | Where-Object { $_.Name -match '^\d+$' }
  foreach ($p in $props) {
    if ($p.Value -like "$($b.Id);*" -or $p.Value -eq $b.Id) { Remove-ItemProperty -Path $key -Name $p.Name }
  }
}

foreach ($b in $browsers) {
  $policyKey = "$($b.Base)\3rdparty\extensions\$($b.Id)\policy"
  if ($Remove) {
    Remove-Forcelist $b
    if (Test-Path "$($b.Base)\3rdparty\extensions\$($b.Id)") { Remove-Item -Path "$($b.Base)\3rdparty\extensions\$($b.Id)" -Recurse -Force }
    Write-Output "$($b.Name): removed"
    continue
  }
  Set-Forcelist $b
  if (-not (Test-Path $policyKey)) { New-Item -Path $policyKey -Force | Out-Null }
  $values = [ordered]@{ 'tenantId' = $TenantId; 'enrollmentToken' = $EnrollmentToken; 'apiBaseUrl' = $ApiBaseUrl }
  foreach ($name in $values.Keys) {
    New-ItemProperty -Path $policyKey -Name $name -Value $values[$name] -PropertyType String -Force | Out-Null
  }
  if ($PrivacyNoticeUrl) {
    New-ItemProperty -Path $policyKey -Name 'privacyNoticeUrl' -Value $PrivacyNoticeUrl -PropertyType String -Force | Out-Null
  } elseif ((Get-ItemProperty -Path $policyKey).PSObject.Properties.Name -contains 'privacyNoticeUrl') {
    Remove-ItemProperty -Path $policyKey -Name 'privacyNoticeUrl'
  }
  # Never echo the token.
  Write-Output "$($b.Name): force-install + managed configuration written ($Scope)"
}
