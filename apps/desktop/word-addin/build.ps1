# Rebuild apps/desktop/word-addin/Studianda.dotm from Studianda.bas + ribbon.xml.
#
# Windows-only: writing the VBA module needs Microsoft Word (VBProject) and the
# per-user setting HKCU\Software\Microsoft\Office\16.0\Word\Security\AccessVBOM=1.
# This script sets AccessVBOM for the duration and restores the old value.
# Word shows a "Microsoft Word security statement" dialog the first time VBProject
# is touched: close it with the X button, then the script continues.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File build.ps1            # full rebuild + install to STARTUP
#   powershell -ExecutionPolicy Bypass -File build.ps1 -RibbonOnly # only customUI XML (no Word needed)
#   powershell -ExecutionPolicy Bypass -File build.ps1 -NoInstall  # rebuild, do not touch STARTUP
param(
  [switch]$RibbonOnly,
  [switch]$NoInstall,
  [string]$StartupDir = (Join-Path $env:APPDATA 'Microsoft\Word\STARTUP')
)
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$dotm = Join-Path $dir 'Studianda.dotm'
$basPath = Join-Path $dir 'Studianda.bas'
$ribbonPath = Join-Path $dir 'ribbon.xml'
$logPath = Join-Path $dir 'build.log'
function Step([string]$m) {
  Add-Content -Path $logPath -Value ((Get-Date).ToString('HH:mm:ss') + ' ' + $m)
  Write-Output $m
}
Set-Content -Path $logPath -Value ('start ' + (Get-Date).ToString('HH:mm:ss'))

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Update-Ribbon {
  $xml = [System.IO.File]::ReadAllText($ribbonPath, [System.Text.Encoding]::UTF8)
  $doc = New-Object System.Xml.XmlDocument
  $doc.LoadXml($xml)
  $ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
  $ns.AddNamespace('c', $doc.DocumentElement.NamespaceURI)
  # Word silently ignores the whole tab if the <tabs> wrapper is missing.
  if ($null -eq $doc.SelectSingleNode('/c:customUI/c:ribbon/c:tabs', $ns)) {
    throw 'ribbon.xml is missing the <tabs> wrapper'
  }
  $zip = [System.IO.Compression.ZipFile]::Open($dotm, [System.IO.Compression.ZipArchiveMode]::Update)
  try {
    $entry = $zip.GetEntry('customUI/customUI.xml')
    if ($null -eq $entry) { throw 'customUI/customUI.xml missing in dotm' }
    $entry.Delete()
    $newEntry = $zip.CreateEntry('customUI/customUI.xml')
    $stream = $newEntry.Open()
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($xml)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()

    # Original Ribbon icons (apps/desktop/word-addin/icons, drawn from scratch):
    # Word needs them as package parts with customUI/_rels relationships.
    $iconMap = [ordered]@{
      sdIconInsert = 'insert.png'
      sdIconUpdate = 'update.png'
      sdIconUnlink = 'unlink.png'
      sdIconTest   = 'test.png'
      sdIconBibliography = 'bibliography.png'
      sdIconAuthorNote = 'authornote.png'
      sdIconCiteStyles = 'citestyle.png'
      sdIconJournalAbbr = 'journalabbr.png'
    }
    $oldImages = @($zip.Entries | Where-Object { $_.FullName -like 'customUI/images/*' })
    foreach ($old in $oldImages) { $old.Delete() }
    $oldRels = $zip.GetEntry('customUI/_rels/customUI.xml.rels')
    if ($null -ne $oldRels) { $oldRels.Delete() }

    $rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + "`r`n" +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "`r`n"
    foreach ($relId in $iconMap.Keys) {
      $file = Join-Path (Join-Path $dir 'icons') $iconMap[$relId]
      if (-not (Test-Path $file)) { throw ('missing ribbon icon: ' + $file) }
      $target = 'images/' + $iconMap[$relId]
      $iconEntry = $zip.CreateEntry('customUI/' + $target)
      $iconStream = $iconEntry.Open()
      $iconBytes = [System.IO.File]::ReadAllBytes($file)
      $iconStream.Write($iconBytes, 0, $iconBytes.Length)
      $iconStream.Close()
      $rels += '  <Relationship Id="' + $relId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="' + $target + '"/>' + "`r`n"
    }
    $rels += '</Relationships>' + "`r`n"
    $relsEntry = $zip.CreateEntry('customUI/_rels/customUI.xml.rels')
    $relsStream = $relsEntry.Open()
    $relsBytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($rels)
    $relsStream.Write($relsBytes, 0, $relsBytes.Length)
    $relsStream.Close()

    # OOXML requires a content type for the png parts, otherwise Word refuses to open
    # the whole template ("文档可能已损坏").
    $ctEntry = $zip.GetEntry('[Content_Types].xml')
    if ($null -eq $ctEntry) { throw '[Content_Types].xml missing in dotm' }
    $ctStream = $ctEntry.Open()
    $ctReader = New-Object System.IO.StreamReader($ctStream)
    $ct = $ctReader.ReadToEnd()
    $ctReader.Close()
    $ctEntry.Delete()
    if ($ct -notmatch 'Extension="png"') {
      $ct = $ct.Replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>')
    }
    $ctNew = $zip.CreateEntry('[Content_Types].xml')
    $ctWrite = $ctNew.Open()
    $ctBytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($ct)
    $ctWrite.Write($ctBytes, 0, $ctBytes.Length)
    $ctWrite.Close()
    Step 'ribbon image content types ensured'

    # Identity part: lets the app distinguish its own template from a same-named foreign
    # add-in without opening Word. The part name is stored uncompressed in the ZIP directory.
    $identOld = $zip.GetEntry('customUI/studianada-addin.xml')
    if ($null -ne $identOld) { $identOld.Delete() }
    $ident = $zip.CreateEntry('customUI/studianada-addin.xml')
    $identStream = $ident.Open()
    $identBytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes('<studiandaWordAddin version="1"/>')
    $identStream.Write($identBytes, 0, $identBytes.Length)
    $identStream.Close()
    Step 'ribbon identity part added'
    Step 'ribbon icons added'
  } finally {
    $zip.Dispose()
  }
  Step 'ribbon replaced'
}

# Generate an ASCII-only VBA module for Chinese UI messages.
#
# VBA import is unreliable with non-ASCII source, so messages.zh-CN.json is turned into
# ChrW(&HXXXX) expressions; the result is plain ASCII and safe to import.
function New-MessagesModule {
  $json = Get-Content -Path (Join-Path $dir 'messages.zh-CN.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $lines = @(
    'Attribute VB_Name = "StudiandaMessages"',
    'Option Explicit',
    '',
    'Public Function SD_Msg(ByVal key As String) As String',
    '    Select Case key'
  )
  foreach ($prop in $json.PSObject.Properties) {
    $tokens = @()
    foreach ($ch in $prop.Value.ToCharArray()) {
      $code = [int][char]$ch
      if ($code -ge 32 -and $code -le 126) {
        $text = [string]$ch
        if ($text -eq '"') { $text = '""' }
        $tokens += ('"' + $text + '"')
      } else {
        $tokens += ('ChrW(&H' + $code.ToString('X4') + ')')
      }
    }
    $lines += ('        Case "' + $prop.Name + '"')
    if ($tokens.Count -eq 0) {
      $lines += '            SD_Msg = ""'
    } else {
      # VBA has a ~1023-character physical line limit. Long messages (e.g. the unlink
      # confirmation) must be built from several statements; wrapping a single
      # expression with " _" produces "hidden module" compile errors in some Word builds.
      $chunkSize = 24
      $chunkCount = [math]::Ceiling($tokens.Count / $chunkSize)
      for ($chunk = 0; $chunk -lt $chunkCount; $chunk++) {
        $start = $chunk * $chunkSize
        $end = [Math]::Min($start + $chunkSize - 1, $tokens.Count - 1)
        $expr = $tokens[$start..$end] -join ' & '
        if ($chunk -eq 0) {
          $lines += ('            SD_Msg = ' + $expr)
        } else {
          $lines += ('            SD_Msg = SD_Msg & ' + $expr)
        }
      }
    }
  }
  $lines += '        Case Else'
  $lines += '            SD_Msg = key'
  $lines += '    End Select'
  $lines += 'End Function'
  $path = Join-Path $env:TEMP ('StudiandaMessages-' + $PID + '.bas')
  Set-Content -Path $path -Value ($lines -join "`r`n") -Encoding ASCII
  return $path
}

function Update-VbaModule {
  # VBA import is unreliable with non-ASCII encodings; never put Chinese (or a BOM) in the .bas.
  # Check the raw bytes: Get-Content would silently strip a UTF-8 BOM, so a BOM sneaked in before.
  $bytes = [System.IO.File]::ReadAllBytes($basPath)
  $nonAscii = @($bytes | Where-Object { $_ -gt 127 })
  if ($nonAscii.Count -gt 0) {
    throw ('Studianda.bas must stay pure ASCII (found ' + $nonAscii.Count + ' non-ASCII byte(s), e.g. a UTF-8 BOM)')
  }
  $source = [System.Text.Encoding]::ASCII.GetString($bytes)
  $importPath = Join-Path $env:TEMP ('Studianda-import-' + $PID + '.bas')
  Set-Content -Path $importPath -Value $source -Encoding ASCII
  $messagesPath = New-MessagesModule

  $secKey = 'HKCU:\Software\Microsoft\Office\16.0\Word\Security'
  $old = (Get-ItemProperty $secKey -Name AccessVBOM -ErrorAction SilentlyContinue).AccessVBOM
  try {
    # Set inside try so any failure after the registry write still reaches the restore block.
    Set-ItemProperty -Path $secKey -Name AccessVBOM -Value 1 -Type DWord
    Step 'AccessVBOM=1 (temporary; original value will be restored in finally)'
    # Lingering Word owner files (~$Studianda.dotm) make the template read-only.
    Get-ChildItem $dir -Force -Filter '~$*' | Remove-Item -Force -ErrorAction SilentlyContinue
    # The VBA import/save runs in a small VBScript helper: PowerShell's COM binding
    # intermittently blocks in Word's SaveAs2 (invisible modal state / "Save As" loop),
    # while the same import/save through cscript works reliably.
    $tempDotm = Join-Path $env:TEMP ('Studianda-vba-' + $PID + '.dotm')
    Remove-Item $tempDotm -Force -ErrorAction SilentlyContinue
    $vbsPath = Join-Path $dir 'vba-build.vbs'
    $typesetPath = Join-Path $dir 'StudiandaTypeset.bas'
    if (Test-Path $typesetPath) {
      $typesetBytes = [System.IO.File]::ReadAllBytes($typesetPath)
      if (@($typesetBytes | Where-Object { $_ -gt 127 }).Count -gt 0) {
        throw 'StudiandaTypeset.bas must stay pure ASCII'
      }
    }
    # REMOVE: drops a component that was imported in an earlier revision (the add-in base dotm
    # keeps imported modules) so a deleted/renamed module cannot linger as a compile error.
    $cscriptArgs = @($vbsPath, $dotm, $tempDotm, $messagesPath, $importPath, 'REMOVE:SDAppEvents')
    if (Test-Path $typesetPath) { $cscriptArgs += $typesetPath }
    $libraryPath = Join-Path $dir 'StudiandaLibrary.bas'
    if (Test-Path $libraryPath) {
      $libraryBytes = [System.IO.File]::ReadAllBytes($libraryPath)
      if (@($libraryBytes | Where-Object { $_ -gt 127 }).Count -gt 0) { throw 'StudiandaLibrary.bas must stay pure ASCII' }
      $cscriptArgs += $libraryPath
    }
    # P2: queued-action module + Application-events class (import order matters: class last).
    foreach ($extraName in @('StudiandaQueue.bas')) {
      $extraPath = Join-Path $dir $extraName
      if (-not (Test-Path $extraPath)) { continue }
      $extraBytes = [System.IO.File]::ReadAllBytes($extraPath)
      if (@($extraBytes | Where-Object { $_ -gt 127 }).Count -gt 0) { throw ($extraName + ' must stay pure ASCII') }
      $cscriptArgs += $extraPath
    }
    $output = & cscript //nologo @cscriptArgs 2>&1
    $text = ($output | Out-String).Trim()
    if ($text) { Step ('vba build: ' + ($text -replace "`r?`n", ' | ')) }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tempDotm)) {
      throw 'VBA build failed (cscript helper returned an error)'
    }
    Copy-Item $tempDotm $dotm -Force
    Remove-Item $tempDotm -Force -ErrorAction SilentlyContinue
    Step 'vba module replaced'
  } finally {
    if ($null -eq $old) {
      Remove-ItemProperty -Path $secKey -Name AccessVBOM -ErrorAction SilentlyContinue
    } else {
      Set-ItemProperty -Path $secKey -Name AccessVBOM -Value $old -Type DWord
    }
    Step 'AccessVBOM restored'
    Remove-Item $importPath -Force -ErrorAction SilentlyContinue
  }
}

if (-not $RibbonOnly) {
  Update-VbaModule
}
Update-Ribbon
# Word writes the local Office profile's display name into core.xml on save.
# Never carry that personal metadata into the tracked or packaged template.
& (Join-Path $dir '../../../scripts/sanitize-dotm-metadata.ps1') -Path $dotm

if (-not $NoInstall) {
  New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null
  Get-ChildItem $StartupDir -Force -Filter '~$Studianda*' -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Copy-Item -Path $dotm -Destination (Join-Path $StartupDir 'Studianda.dotm') -Force
  Step ('installed to ' + $StartupDir)
}

Step 'done'
