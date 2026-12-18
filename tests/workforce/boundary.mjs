import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Fixed guest-only probe. Never interpolate a repository, model response or host path.
const checks = [
  "$ErrorActionPreference='Stop'",
  "$Host.UI.RawUI.WindowTitle='AutomatedHandoff - synthetic probe only'",
  "Write-Host 'Worker dispatch disabled'",
  "$adapters=@([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.NetworkInterfaceType -ne 'Loopback' -and $_.OperationalStatus -eq 'Up' })",
  "if ($adapters.Count) { throw 'Active non-loopback interface' }",
  "Write-Host 'PASS: no active non-loopback interface'",
  "$keys=@(Get-ChildItem Env: | Where-Object { $_.Name -match 'TOKEN|API_KEY|CREDENTIAL|ACCESS_KEY|SSH_AUTH_SOCK|GIT_ASKPASS|FIREBASE|ANTHROPIC' })",
  "if ($keys.Count) { throw 'Potential credential variable present' }",
  "$paths=@('.ssh','.aws','.claude','.git-credentials','.config\\gcloud','AppData\\Roaming\\gcloud','AppData\\Roaming\\configstore\\firebase-tools.json')",
  "foreach ($path in $paths) { if (Test-Path -LiteralPath (Join-Path $HOME $path)) { throw 'Potential credential store present' } }",
  "Write-Host 'PASS: selected credential indicators absent'",
  "$drives=@([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Network' })",
  "if ($drives.Count) { throw 'Network drive detected' }",
  "Write-Host 'PASS: no network drives detected'",
  "$tools=@(Get-Command -Name firebase,gh,git,az,gcloud,aws -CommandType Application -ErrorAction SilentlyContinue)",
  "if ($tools.Count) { throw 'Source control or deployment executable present' }",
  "Write-Host 'PASS: selected deployment and source control tools absent'",
  "$file=Join-Path $env:TEMP ([guid]::NewGuid().ToString())",
  "try { [IO.File]::WriteAllText($file,'synthetic'); if ([IO.File]::ReadAllText($file) -ne 'synthetic') { throw 'Guest scratch mismatch' } } finally { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file } }",
  "Write-Host 'PASS: guest scratch file created and removed'",
  "Write-Host 'PROBE COMPLETE - manual review required, no dispatch' -ForegroundColor Green",
].join('; ')
const probe = "try { " + checks + " } catch { Write-Host 'BLOCKED - check the last completed step' -ForegroundColor Red }; Read-Host 'Press Enter to finish'"

export function configuration() {
  const command = probe.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return [
    '<Configuration>',
    '  <vGPU>Disable</vGPU>',
    '  <Networking>Disable</Networking>',
    '  <AudioInput>Disable</AudioInput>',
    '  <VideoInput>Disable</VideoInput>',
    '  <PrinterRedirection>Disable</PrinterRedirection>',
    '  <ClipboardRedirection>Disable</ClipboardRedirection>',
    '  <ProtectedClient>Enable</ProtectedClient>',
    '  <LogonCommand>',
    '    <Command>powershell.exe -NoLogo -NoProfile -Command "' + command + '"</Command>',
    '  </LogonCommand>',
    '</Configuration>', ''
  ].join('\r\n')
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const [output,...extra]=process.argv.slice(2)
    if (!output?.toLowerCase().endsWith('.wsb') || extra.length) throw Error('Usage: node boundary.mjs <new-file.wsb>')
    writeFileSync(resolve(output),configuration(),{flag:'wx',mode:0o600})
    console.log(JSON.stringify({mode:'configuration-only',guestVerified:false,dispatchAllowed:false}))
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
}
