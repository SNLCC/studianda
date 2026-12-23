Attribute VB_Name = "StudiandaTypeset"
Option Explicit

' ============================================================
' Studianda Word add-in - typesetting automation (M4).
'
' Separate module on purpose: the main Studianda module is already large and Word
' reports a hidden-module compile error when the typesetting code lives there.
' Shared helpers used here are Public in the Studianda / StudiandaMessages modules:
'   SD_Log, SD_Fail, SD_Info, SD_BeginUndo, SD_EndUndo, SD_Msg
'
' Keep this module ASCII-only (VBA import is unreliable with non-ASCII encodings).
' ============================================================

Private Const TYPESET_TEMPLATE_FILE As String = "studianda-typeset-template.txt"
Private Const SAMPLE_FORMAT_FILE As String = "studianda-sample-format.txt"
Private Const BIB_BOOKMARK As String = "SD_BIBLIOGRAPHY"
Private SD_TypesetOldAlerts As Long

Private Function SD_FontSong() As String
    SD_FontSong = ChrW(&H5B8B) & ChrW(&H4F53)
End Function

Private Function SD_FontHei() As String
    SD_FontHei = ChrW(&H9ED1) & ChrW(&H4F53)
End Function

' Ribbon: pick a school template (.dotx/.dotm/.dot) and apply it.
Public Sub SD_TypesetFromTemplate(control As IRibbonControl)
    Dim path As String
    On Error GoTo failed
    path = SD_PickTemplateFile()
    If Len(path) = 0 Then Exit Sub
    SD_ApplyTypesetTemplate path
    Exit Sub
failed:
    SD_Fail "SD_TypesetFromTemplate failed: " & Err.Description
End Sub

' Ribbon: built-in thesis preset.

' Automation hook used by the Word E2E: template path in %TEMP%\studianda-typeset-template.txt.
Public Sub SD_TypesetFromTemplateFromScript()
    On Error GoTo failed
    Dim path As String, fso As Object, ts As Object
    Set fso = CreateObject("Scripting.FileSystemObject")
    path = Environ("TEMP") & "\" & TYPESET_TEMPLATE_FILE
    If Not fso.FileExists(path) Then
        SD_Fail SD_Msg("typeset_template_missing")
        Exit Sub
    End If
    Set ts = fso.OpenTextFile(path, 1)
    path = Trim$(ts.ReadAll)
    path = Replace(path, vbCr, "")
    path = Replace(path, vbLf, "")
    path = Replace(path, vbTab, "")
    path = Trim$(path)
    ts.Close
    If Len(path) = 0 Then
        SD_Fail SD_Msg("typeset_template_missing")
        Exit Sub
    End If
    SD_ApplyTypesetTemplate path
    Exit Sub
failed:
    SD_Fail "SD_TypesetFromTemplateFromScript failed: " & Err.Description
End Sub


Private Function SD_PickTemplateFile() As String
    Dim dialog As Object
    On Error Resume Next
    Set dialog = Application.FileDialog(3)
    If dialog Is Nothing Then Exit Function
    dialog.Title = SD_Msg("typeset_template_title")
    dialog.AllowMultiSelect = False
    dialog.Filters.Clear
    dialog.Filters.Add SD_Msg("typeset_template_filter"), "*.dotx; *.dotm; *.dot"
    Err.Clear
    If dialog.Show = -1 Then
        If dialog.SelectedItems.Count > 0 Then SD_PickTemplateFile = dialog.SelectedItems(1)
    End If
    Err.Clear
    On Error GoTo 0
End Function

Private Sub SD_ApplyTypesetTemplate(ByVal templatePath As String)
    SD_Log "typeset: enter apply"
    On Error GoTo failed
    SD_Log "typeset: path=[" & templatePath & "]"
    If Len(Dir$(templatePath)) = 0 Then
        SD_Fail SD_Msg("typeset_template_missing") & vbCrLf & templatePath
        Exit Sub
    End If
    SD_Log "typeset: dir checked"
    Dim doc As Document, tpl As Document
    Set doc = ActiveDocument
    SD_Log "typeset: begin template apply: " & templatePath
    SD_BeginUndo "Studianda: apply template"
    On Error Resume Next
    SD_Log "typeset: opening template document"
    Set tpl = Application.Documents.Add(Template:=templatePath)
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo failed
        SD_EndUndo
        SD_Fail SD_Msg("typeset_template_attach_failed") & vbCrLf & templatePath
        Exit Sub
    End If
    On Error GoTo failed
    SD_Log "typeset: template opened, copying page setup"
    SD_CopyTypesetPageSetup tpl, doc
    SD_Log "typeset: copying styles"
    SD_CopyTypesetStyles tpl, doc
    tpl.Close 0
    SD_Log "typeset: template closed"
    SD_FormatTypesetBibliography False
    SD_EndUndo
    SD_Log "typeset: template applied"
    SD_Info SD_Msg("typeset_done_template")
    Exit Sub
failed:
    SD_Log "typeset: failed err=" & Err.Number & " " & Err.Description
    On Error Resume Next
    SD_EndUndo
    SD_Fail "SD_ApplyTypesetTemplate failed: " & Err.Description
End Sub

' Copy paper size / margins from the template (opened as a temporary document).
' Copy paper size / margins from the template document.
Private Sub SD_CopyTypesetPageSetup(ByVal tpl As Document, ByVal target As Document)
    Dim tps As PageSetup, ps As PageSetup
    On Error Resume Next
    Set tps = tpl.PageSetup
    Set ps = target.PageSetup
    ps.PaperSize = tps.PaperSize
    ps.Orientation = tps.Orientation
    ps.TopMargin = tps.TopMargin
    ps.BottomMargin = tps.BottomMargin
    ps.LeftMargin = tps.LeftMargin
    ps.RightMargin = tps.RightMargin
    ps.HeaderDistance = tps.HeaderDistance
    ps.FooterDistance = tps.FooterDistance
    ps.Gutter = tps.Gutter
    Err.Clear
    On Error GoTo 0
End Sub

' Copy EVERY style of the source document/template by its (localized) name, so custom school
' style names ("????" / "????" / journal styles) are covered too. Styles the target does
' not have yet are created, then formatted like the source style.
Private Sub SD_CopyTypesetStyles(ByVal source As Document, ByVal target As Document)
    Dim src As Object, tgt As Object, copied As Long, added As Long
    For Each src In source.Styles
        On Error Resume Next
        Set tgt = Nothing
        Set tgt = target.Styles(src.NameLocal)
        If tgt Is Nothing Then
            Set tgt = target.Styles.Add(src.NameLocal, src.Type)
            If Err.Number = 0 Then added = added + 1
            Err.Clear
        End If
        If Not tgt Is Nothing Then
            SD_CopyStylesFormat src, tgt
            copied = copied + 1
        End If
        Err.Clear
        On Error GoTo 0
    Next src
    SD_Log "typeset: styles copied=" & copied & " created=" & added
End Sub

Public Sub SD_CopyStylesFormat(ByVal src As Object, ByVal tgt As Object)
    On Error Resume Next
    tgt.Font.Name = src.Font.Name
    tgt.Font.NameFarEast = src.Font.NameFarEast
    tgt.Font.NameAscii = src.Font.NameAscii
    tgt.Font.Size = src.Font.Size
    tgt.Font.Bold = src.Font.Bold
    tgt.Font.Italic = src.Font.Italic
    tgt.ParagraphFormat.Alignment = src.ParagraphFormat.Alignment
    tgt.ParagraphFormat.LineSpacingRule = src.ParagraphFormat.LineSpacingRule
    tgt.ParagraphFormat.LineSpacing = src.ParagraphFormat.LineSpacing
    tgt.ParagraphFormat.SpaceBefore = src.ParagraphFormat.SpaceBefore
    tgt.ParagraphFormat.SpaceAfter = src.ParagraphFormat.SpaceAfter
    tgt.ParagraphFormat.FirstLineIndent = src.ParagraphFormat.FirstLineIndent
    tgt.ParagraphFormat.LeftIndent = src.ParagraphFormat.LeftIndent
    tgt.ParagraphFormat.RightIndent = src.ParagraphFormat.RightIndent
    tgt.ParagraphFormat.KeepWithNext = src.ParagraphFormat.KeepWithNext
    tgt.ParagraphFormat.OutlineLevel = src.ParagraphFormat.OutlineLevel
    Err.Clear
    On Error GoTo 0
End Sub

' ---------- Sample paper (.docx / .doc) ----------

' Ribbon: extract page setup + every style from a sample paper/document or template.
Public Sub SD_TypesetFromSample(control As IRibbonControl)
    Dim path As String
    On Error GoTo failed
    path = SD_PickSampleFile()
    If Len(path) = 0 Then Exit Sub
    SD_ApplySampleFormat path
    Exit Sub
failed:
    SD_Fail "SD_TypesetFromSample failed: " & Err.Description
End Sub

' Automation hook used by the Word E2E: sample path in %TEMP%\studianda-sample-format.txt.
Public Sub SD_TypesetFromSampleFromScript()
    On Error GoTo failed
    Dim path As String
    path = SD_ReadPathFile(SAMPLE_FORMAT_FILE)
    If Len(path) = 0 Then
        SD_Fail SD_Msg("typeset_sample_missing")
        Exit Sub
    End If
    SD_ApplySampleFormat path
    Exit Sub
failed:
    SD_Fail "SD_TypesetFromSampleFromScript failed: " & Err.Description
End Sub

Private Function SD_PickSampleFile() As String
    Dim dialog As Object
    On Error Resume Next
    Set dialog = Application.FileDialog(3)
    If dialog Is Nothing Then Exit Function
    dialog.Title = SD_Msg("typeset_sample_title")
    dialog.AllowMultiSelect = False
    dialog.Filters.Clear
    dialog.Filters.Add SD_Msg("typeset_sample_filter"), "*.docx; *.doc; *.dotx; *.dotm; *.dot"
    Err.Clear
    If dialog.Show = -1 Then
        If dialog.SelectedItems.Count > 0 Then SD_PickSampleFile = dialog.SelectedItems(1)
    End If
    Err.Clear
    On Error GoTo 0
End Function

Private Function SD_ReadPathFile(ByVal fileName As String) As String
    Dim fso As Object, ts As Object, raw As String
    On Error Resume Next
    Set fso = CreateObject("Scripting.FileSystemObject")
    If fso Is Nothing Then Exit Function
    If Not fso.FileExists(Environ("TEMP") & "\" & fileName) Then Exit Function
    Set ts = fso.OpenTextFile(Environ("TEMP") & "\" & fileName, 1)
    raw = ts.ReadAll
    ts.Close
    raw = Replace(raw, vbCr, "")
    raw = Replace(raw, vbLf, "")
    raw = Replace(raw, vbTab, "")
    SD_ReadPathFile = Trim$(raw)
    Err.Clear
    On Error GoTo 0
End Function

Private Function SD_DocIsOpen(ByVal path As String) As Boolean
    Dim d As Document
    For Each d In Application.Documents
        If StrComp(d.FullName, path, vbTextCompare) = 0 Then
            SD_DocIsOpen = True
            Exit Function
        End If
    Next d
End Function

Private Sub SD_ApplySampleFormat(ByVal samplePath As String)
    On Error GoTo failed
    If Len(Dir$(samplePath)) = 0 Then
        SD_Fail SD_Msg("typeset_sample_missing") & vbCrLf & samplePath
        Exit Sub
    End If
    Dim doc As Document, sample As Document
    Dim alreadyOpen As Boolean
    Set doc = ActiveDocument
    SD_Log "typeset: sample begin: " & samplePath
    SD_BeginUndo "Studianda: apply sample format"
    alreadyOpen = SD_DocIsOpen(samplePath)
    On Error Resume Next
    If alreadyOpen Then
        Set sample = Application.Documents(samplePath)
    Else
        Set sample = Application.Documents.Open(FileName:=samplePath, ConfirmConversions:=False, ReadOnly:=True, AddToRecentFiles:=False, Visible:=False)
    End If
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo failed
        SD_EndUndo
        SD_Fail SD_Msg("typeset_sample_failed") & vbCrLf & samplePath
        Exit Sub
    End If
    On Error GoTo failed
    SD_CopyTypesetPageSetup sample, doc
    SD_CopyTypesetStyles sample, doc
    If Not alreadyOpen Then sample.Close 0
    SD_FormatTypesetBibliography False
    SD_EndUndo
    SD_Log "typeset: sample applied"
    SD_Info SD_Msg("typeset_done_sample")
    Exit Sub
failed:
    On Error Resume Next
    SD_EndUndo
    SD_Fail "SD_ApplySampleFormat failed: " & Err.Description
End Sub
' ---------- Typeset settings panel ----------
'
' The dialog lives in the app (poll `/word-addin/requests`). The add-in posts the current
' values, waits for "accepted", then applies them to the document. Values are integers:
' margins in twips (1pt = 20), sizes in half-points (12pt = 24), line rule 0/1/2,
' first-line indent in characters.
'
' Index order of the Long array shared with the app:
'   0 topTw, 1 bottomTw, 2 leftTw, 3 rightTw, 4 bodyHalfPts, 5 lineRule,
'   6 indentChars, 7 h1HalfPts, 8 h2HalfPts, 9 h3HalfPts, 10 bibHalfPts

Public Sub SD_TypesetSettings(control As IRibbonControl)
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_ApplyTypesetSettingsFlow port, token
    Exit Sub
failed:
    SD_Fail "SD_TypesetSettings failed: " & Err.Description
End Sub

Public Sub SD_TypesetSettingsFromScript()
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_ApplyTypesetSettingsFlow port, token
    Exit Sub
failed:
    SD_Fail "SD_TypesetSettingsFromScript failed: " & Err.Description
End Sub

Private Sub SD_ApplyTypesetSettingsFlow(ByVal port As Long, ByVal token As String)
    Dim values() As Long
    SD_ReadTypesetValues values
    Dim outcome As Integer
    outcome = SD_TypesetSettingsInApp(port, token, values)
    If outcome = 0 Then Exit Sub
    If outcome = -1 Then
        SD_Fail SD_Msg("typeset_settings_app_required") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_ApplyTypesetValues values
End Sub

Private Sub SD_ReadTypesetValues(ByRef values() As Long)
    ReDim values(10)
    Dim doc As Document
    Set doc = ActiveDocument
    On Error Resume Next
    values(0) = CLng(doc.PageSetup.TopMargin * 20)
    values(1) = CLng(doc.PageSetup.BottomMargin * 20)
    values(2) = CLng(doc.PageSetup.LeftMargin * 20)
    values(3) = CLng(doc.PageSetup.RightMargin * 20)
    values(4) = CLng(doc.Styles(-1).Font.Size * 2)
    values(5) = CLng(doc.Styles(-1).ParagraphFormat.LineSpacingRule)
    If values(5) < 0 Or values(5) > 2 Then values(5) = 0
    values(6) = CLng(doc.Styles(-1).ParagraphFormat.CharacterUnitFirstLineIndent)
    values(7) = CLng(doc.Styles(-2).Font.Size * 2)
    values(8) = CLng(doc.Styles(-3).Font.Size * 2)
    values(9) = CLng(doc.Styles(-4).Font.Size * 2)
    values(10) = CLng(doc.Styles(-1).Font.Size * 2)
    If doc.Bookmarks.Exists(BIB_BOOKMARK) Then values(10) = CLng(doc.Bookmarks(BIB_BOOKMARK).Range.Font.Size * 2)
    Err.Clear
    On Error GoTo 0
    If values(0) < 200 Then values(0) = 1440
    If values(1) < 200 Then values(1) = 1440
    If values(2) < 200 Then values(2) = 1701
    If values(3) < 200 Then values(3) = 1417
    If values(4) < 16 Then values(4) = 24
    If values(6) < 0 Or values(6) > 4 Then values(6) = 0
    If values(7) < 16 Then values(7) = 32
    If values(8) < 16 Then values(8) = 28
    If values(9) < 16 Then values(9) = 24
    If values(10) < 14 Then values(10) = 21
End Sub

Private Function SD_TypesetSettingsInApp(ByVal port As Long, ByVal token As String, ByRef values() As Long) As Integer
    Dim body As String, resp As String, requestId As String, raw As String, status As String, acceptedJson As String
    body = "{""kind"":""typeset-settings"",""typeset"":{" & _
        """topMarginTw"":" & values(0) & "," & _
        """bottomMarginTw"":" & values(1) & "," & _
        """leftMarginTw"":" & values(2) & "," & _
        """rightMarginTw"":" & values(3) & "," & _
        """bodySizeHalfPts"":" & values(4) & "," & _
        """bodyLineRule"":" & values(5) & "," & _
        """bodyIndentChars"":" & values(6) & "," & _
        """heading1HalfPts"":" & values(7) & "," & _
        """heading2HalfPts"":" & values(8) & "," & _
        """heading3HalfPts"":" & values(9) & "," & _
        """bibliographyHalfPts"":" & values(10) & "}}"
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "typeset settings request failed: " & SD_LastError
        SD_TypesetSettingsInApp = -1
        Exit Function
    End If
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then
        SD_TypesetSettingsInApp = -1
        Exit Function
    End If
    SD_Log "typeset settings request " & requestId
    Application.StatusBar = SD_Msg("typeset_settings_pick")
    Dim elapsedMs As Long, idx As Long
    Do While elapsedMs < 180000
        SD_Sleep 400
        elapsedMs = elapsedMs + 400
        raw = SD_Http(port, token, "GET", "/api/v1/word-addin/requests/" & requestId, "")
        If SD_LastHttpStatus = 404 Then
            Application.StatusBar = False
            SD_TypesetSettingsInApp = -1
            Exit Function
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                idx = InStr(raw, """acceptedTypeset""")
                If idx > 0 Then
                    acceptedJson = Mid$(raw, idx)
                    values(0) = SD_JsonLong(acceptedJson, "topMarginTw")
                    values(1) = SD_JsonLong(acceptedJson, "bottomMarginTw")
                    values(2) = SD_JsonLong(acceptedJson, "leftMarginTw")
                    values(3) = SD_JsonLong(acceptedJson, "rightMarginTw")
                    values(4) = SD_JsonLong(acceptedJson, "bodySizeHalfPts")
                    values(5) = SD_JsonLong(acceptedJson, "bodyLineRule")
                    values(6) = SD_JsonLong(acceptedJson, "bodyIndentChars")
                    values(7) = SD_JsonLong(acceptedJson, "heading1HalfPts")
                    values(8) = SD_JsonLong(acceptedJson, "heading2HalfPts")
                    values(9) = SD_JsonLong(acceptedJson, "heading3HalfPts")
                    values(10) = SD_JsonLong(acceptedJson, "bibliographyHalfPts")
                End If
                SD_Log "typeset settings accepted"
                SD_TypesetSettingsInApp = 1
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_Log "typeset settings cancelled"
                SD_TypesetSettingsInApp = 0
                Application.StatusBar = False
                Exit Function
            ElseIf status = "expired" Then
                SD_TypesetSettingsInApp = -1
                Application.StatusBar = False
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "typeset settings timed out"
    SD_TypesetSettingsInApp = -1
End Function

Private Sub SD_ApplyTypesetValues(ByRef values() As Long)
    On Error GoTo failed
    Dim doc As Document
    Set doc = ActiveDocument
    SD_BeginUndo "Studianda: apply typeset settings"
    With doc.PageSetup
        .TopMargin = values(0) / 20
        .BottomMargin = values(1) / 20
        .LeftMargin = values(2) / 20
        .RightMargin = values(3) / 20
    End With
    doc.Styles(-1).Font.Size = values(4) / 2
    doc.Styles(-1).ParagraphFormat.LineSpacingRule = values(5)
    On Error Resume Next
    doc.Styles(-1).ParagraphFormat.CharacterUnitFirstLineIndent = values(6)
    If Err.Number <> 0 Then
        Err.Clear
        doc.Styles(-1).ParagraphFormat.FirstLineIndent = values(6) * doc.Styles(-1).Font.Size
    End If
    Err.Clear
    On Error GoTo failed
    doc.Styles(-2).Font.Size = values(7) / 2
    doc.Styles(-3).Font.Size = values(8) / 2
    doc.Styles(-4).Font.Size = values(9) / 2
    SD_FormatTypesetBibliography False
    If doc.Bookmarks.Exists(BIB_BOOKMARK) Then
        doc.Bookmarks(BIB_BOOKMARK).Range.Font.Size = values(10) / 2
    End If
    SD_EndUndo
    SD_Log "typeset settings applied: topTw=" & values(0) & " bodyHalfPts=" & values(4) & " bibHalfPts=" & values(10)
    SD_Info SD_Msg("typeset_settings_done")
    Exit Sub
failed:
    On Error Resume Next
    SD_EndUndo
    SD_Fail "SD_ApplyTypesetValues failed: " & Err.Description
End Sub


' Bibliographies get a 2-character hanging indent; the preset also sets the five-size font.
Public Sub SD_FormatTypesetBibliography(ByVal setFont As Boolean)
    Dim doc As Document
    Set doc = ActiveDocument
    If Not doc.Bookmarks.Exists(BIB_BOOKMARK) Then Exit Sub
    Dim block As Range
    Set block = doc.Bookmarks(BIB_BOOKMARK).Range
    On Error Resume Next
    block.ParagraphFormat.LeftIndent = doc.Styles(-1).Font.Size * 2
    block.ParagraphFormat.FirstLineIndent = -doc.Styles(-1).Font.Size * 2
    block.ParagraphFormat.CharacterUnitLeftIndent = 2
    block.ParagraphFormat.CharacterUnitFirstLineIndent = -2
    If setFont Then
        block.Font.Name = "Times New Roman"
        block.Font.NameFarEast = SD_FontSong()
        block.Font.Size = 10.5
        block.Font.Bold = False
    End If
    Err.Clear
    On Error GoTo 0
End Sub
