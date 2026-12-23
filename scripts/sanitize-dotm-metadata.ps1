# Replace the author/last-modified-by values Word writes from the local Office
# profile before a generated .dotm is committed or packaged. Only the two text
# fields in docProps/core.xml change; VBA, ribbon, images and all other parts
# remain byte-for-byte identical after decompression.
param(
  [Parameter(Mandatory = $true)]
  [string]$Path,
  [string]$Author = 'Studianda contributors'
)
$ErrorActionPreference = 'Stop'
$resolved = (Resolve-Path -LiteralPath $Path).Path
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($resolved, [System.IO.Compression.ZipArchiveMode]::Update)
try {
  $entry = $zip.GetEntry('docProps/core.xml')
  if ($null -eq $entry) { throw 'docProps/core.xml is missing in the Office document' }
  $reader = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
  try { $xml = $reader.ReadToEnd() } finally { $reader.Close() }
  foreach ($field in @('dc:creator', 'cp:lastModifiedBy')) {
    $pattern = '<' + $field + '>[^<]*</' + $field + '>'
    if ($xml -notmatch $pattern) { throw ('metadata field is missing: ' + $field) }
    $xml = [regex]::Replace($xml, $pattern, '<' + $field + '>' + [System.Security.SecurityElement]::Escape($Author) + '</' + $field + '>')
  }
  $entry.Delete()
  $newEntry = $zip.CreateEntry('docProps/core.xml')
  $stream = $newEntry.Open()
  try {
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($xml)
    $stream.Write($bytes, 0, $bytes.Length)
  } finally { $stream.Close() }
} finally { $zip.Dispose() }
Write-Output ('sanitized Office core metadata: ' + $resolved)
