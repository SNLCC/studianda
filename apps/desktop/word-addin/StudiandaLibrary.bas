Attribute VB_Name = "StudiandaLibrary"
Option Explicit

' Word ????????????P2 ??????????????????????
' ????????? SD_Msg??? ASCII???? ChrW ???

' ---------- Template library (P2: copy-sections mode) ----------
'
' The app owns the template library (import once, list, edit, delete, field checkboxes).
' This module only: posts a `typeset-library` request, waits for the app result, opens the
' template copy and copies the selected sections/styles/headers/footers/page numbers.
' The template file is only opened as a temporary document and closed without saving.

Public Sub SD_TypesetLibrary(control As IRibbonControl)
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_ApplyTypesetLibraryFlow port, token
    Exit Sub
failed:
    SD_Fail "SD_TypesetLibrary failed: " & Err.Description
End Sub

Public Sub SD_TypesetLibraryFromScript()
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_ApplyTypesetLibraryFlow port, token
    Exit Sub
failed:
    SD_Fail "SD_TypesetLibraryFromScript failed: " & Err.Description
End Sub

Private Sub SD_ApplyTypesetLibraryFlow(ByVal port As Long, ByVal token As String)
    Dim doc As Document
    Dim result As String
    Dim templatePath As String
    Dim applyMode As String
    Set doc = ActiveDocument
    result = SD_TypesetLibraryInApp(port, token, doc)
    If Len(result) = 0 Then Exit Sub
    templatePath = SD_JsonString(result, "filePath")
    applyMode = SD_JsonString(result, "mode")
    If Len(templatePath) = 0 Then
        SD_Fail SD_Msg("typeset_template_missing")
        Exit Sub
    End If
    SD_ApplyLibraryTemplate templatePath, applyMode, result
End Sub

' Return the `acceptedTypesetLibrary:{...}` substring, or "" when cancelled/failed.
' Also sends the document's sections (page, first paragraph preview/style) so the app
' window can show a section-mapping table ("which part of my document gets which template
' section").
Private Function SD_TypesetLibraryInApp(ByVal port As Long, ByVal token As String, ByVal doc As Document) As String
    Dim body As String
    Dim resp As String
    Dim requestId As String
    Dim raw As String
    Dim status As String
    Dim elapsedMs As Long
    Dim idx As Long
    Dim i As Long
    body = "{""kind"":""typeset-library"",""sectionCount"":" & CStr(doc.Sections.Count) & ",""sections"":["
    For i = 1 To doc.Sections.Count
        If i > 1 Then body = body & ","
        body = body & "{""index"":" & CStr(i)
        body = body & ",""startPage"":" & CStr(SD_SectionStartPage(doc, i))
        body = body & ",""previewText"":""" & SD_LibJsonEscape(SD_SectionPreview(doc, i)) & """"
        body = body & ",""firstStyle"":""" & SD_LibJsonEscape(SD_SectionStyle(doc, i)) & """}"
    Next i
    ' Current formatting snapshot: lets the app show "current vs profile" diffs before applying.
    body = body & "]," & SD_CurrentFormatJson(doc) & "}"
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "typeset library request failed: " & SD_LastError
        Exit Function
    End If
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then Exit Function
    SD_Log "typeset library request " & requestId
    Application.StatusBar = SD_Msg("typeset_library_pick")
    SD_HostFailureCount = 0
    Do While elapsedMs < 86400000
        SD_Sleep 400
        elapsedMs = elapsedMs + 400
        raw = SD_Http(port, token, "GET", "/api/v1/word-addin/requests/" & requestId, "")
        If SD_HostGone(raw) Then
            SD_Log "app unavailable, abort wait"
            Exit Do
        End If
        If SD_LastHttpStatus = 404 Then
            Application.StatusBar = False
            Exit Function
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                idx = InStr(raw, """acceptedTypesetLibrary""")
                If idx > 0 Then SD_TypesetLibraryInApp = Mid$(raw, idx)
                SD_Log "typeset library accepted"
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_Log "typeset library cancelled"
                Application.StatusBar = False
                Exit Function
            ElseIf status = "expired" Then
                Application.StatusBar = False
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "typeset library timed out"
End Function

Private Function SD_SectionStartPage(ByVal doc As Document, ByVal index As Long) As Long
    On Error Resume Next
    SD_SectionStartPage = 0
    SD_SectionStartPage = doc.Sections(index).Range.Information(3)
    Err.Clear
    On Error GoTo 0
End Function

Private Function SD_SectionPreview(ByVal doc As Document, ByVal index As Long) As String
    On Error Resume Next
    Dim text As String
    text = doc.Sections(index).Range.Paragraphs(1).Range.Text
    text = Replace(text, vbCr, " ")
    text = Replace(text, vbLf, " ")
    text = Replace(text, vbTab, " ")
    text = Trim$(text)
    If Len(text) > 60 Then text = Left$(text, 60)
    SD_SectionPreview = text
    Err.Clear
    On Error GoTo 0
End Function

Private Function SD_SectionStyle(ByVal doc As Document, ByVal index As Long) As String
    On Error Resume Next
    SD_SectionStyle = ""
    SD_SectionStyle = doc.Sections(index).Range.Paragraphs(1).Style.NameLocal
    Err.Clear
    On Error GoTo 0
End Function

Public Function SD_LibJsonEscape(ByVal text As String) As String
    Dim out As String, i As Long, ch As String, code As Long
    For i = 1 To Len(text)
        ch = Mid$(text, i, 1)
        code = Asc(ch)
        If code = 34 Then
            out = out & "\"""
        ElseIf code = 92 Then
            out = out & "\\"
        ElseIf code < 32 Then
            ' Word ranges can contain control marks (CR/LF/FF/VT). Raw control chars are
            ' invalid inside JSON strings, so collapse them to spaces.
            out = out & " "
        Else
            out = out & ch
        End If
    Next i
    SD_LibJsonEscape = out
End Function

Public Sub SD_ApplyLibraryTemplate(ByVal templatePath As String, ByVal applyMode As String, ByVal result As String)
    Dim doc As Document
    Dim tpl As Document
    Dim coverMode As String
    Dim sectionMap() As Long
    Dim sectionTotal As Long
    On Error GoTo failed
    If Len(Dir$(templatePath)) = 0 Then
        SD_Fail SD_Msg("typeset_template_missing") & vbCrLf & templatePath
        Exit Sub
    End If
    coverMode = SD_JsonString(result, "coverMode")
    SD_ParseLongArray result, "sectionMap", sectionMap, sectionTotal
    If applyMode = "merge" Then
        SD_Log "typeset: merge mode selected"
        SD_ApplyLibraryMerge templatePath, result
        Exit Sub
    End If
    Set doc = ActiveDocument
    SD_Log "typeset: library apply begin: " & templatePath
    On Error Resume Next
    Set tpl = Application.Documents.Add(Template:=templatePath)
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo failed
        SD_Fail SD_Msg("typeset_template_attach_failed") & vbCrLf & templatePath
        Exit Sub
    End If
    On Error GoTo failed
    ' Snapshot first: Word can crash on programmatic Undo after page-setup/header edits,
    ' so "revert last apply" restores from this file instead.
    SD_SaveLibrarySnapshot doc, result
    SD_BeginUndo "Studianda: apply template from library"
    ' Whole-page cover first (it replaces the first section's content), then page setup /
    ' headers / styles overwrite the formatting of that section with the template's.
    If coverMode = "keep" Or coverMode = "fill" Then SD_CopyLibraryCover tpl, doc
    SD_CopyLibrarySections tpl, doc, result, sectionMap, sectionTotal
    SD_CopyLibraryStyles tpl, doc, result
    If SD_JsonBool(result, "bibliographyFormat", True) Then SD_FormatTypesetBibliography False
    If coverMode = "fill" Then SD_ApplyCoverReplacements doc, result
    SD_EndUndo
    tpl.Close 0
    SD_Log "typeset: library template applied (copy-sections)"
    SD_Info SD_Msg("typeset_library_done")
    Exit Sub
failed:
    On Error Resume Next
    SD_EndUndo
    If Not tpl Is Nothing Then tpl.Close 0
    SD_Fail "SD_ApplyLibraryTemplate failed: " & Err.Description
End Sub

' Copy the template's whole first section (cover) into the target's first section.
' Only when the target has 2+ sections: with a single-section document the whole body
' would be replaced by the cover.
Private Sub SD_CopyLibraryCover(ByVal tpl As Document, ByVal target As Document)
    On Error Resume Next
    If tpl.Sections.Count < 1 Then Exit Sub
    If target.Sections.Count < 2 Then
        SD_Log "typeset: cover copy skipped (target has one section)"
        Exit Sub
    End If
    target.Sections(1).Range.FormattedText = tpl.Sections(1).Range.FormattedText
    Err.Clear
    On Error GoTo 0
    SD_Log "typeset: cover section copied"
End Sub

Private Sub SD_CopyLibrarySections(ByVal tpl As Document, ByVal target As Document, ByVal applyFlags As String, ByRef sectionMap() As Long, ByVal sectionTotal As Long)
    Dim docSec As Long
    Dim tplIndex As Long
    If SD_JsonBool(applyFlags, "pageSetup", True) Then
        target.PageSetup.OddAndEvenPagesHeaderFooter = tpl.PageSetup.OddAndEvenPagesHeaderFooter
        target.PageSetup.DifferentFirstPageHeaderFooter = tpl.PageSetup.DifferentFirstPageHeaderFooter
    End If
    For docSec = 1 To target.Sections.Count
        tplIndex = 0
        If sectionTotal > 0 Then
            If docSec <= sectionTotal Then tplIndex = sectionMap(docSec - 1)
        Else
            tplIndex = docSec
        End If
        If tplIndex >= 1 And tplIndex <= tpl.Sections.Count Then
            If SD_JsonBool(applyFlags, "pageSetup", True) Then SD_CopyLibraryPageSetup tpl.Sections(tplIndex), target.Sections(docSec)
            If SD_JsonBool(applyFlags, "headersOdd", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Headers(1), target.Sections(docSec).Headers(1)
            If SD_JsonBool(applyFlags, "headersEven", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Headers(3), target.Sections(docSec).Headers(3)
            If SD_JsonBool(applyFlags, "headersFirst", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Headers(2), target.Sections(docSec).Headers(2)
            If SD_JsonBool(applyFlags, "footersOdd", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Footers(1), target.Sections(docSec).Footers(1)
            If SD_JsonBool(applyFlags, "footersEven", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Footers(3), target.Sections(docSec).Footers(3)
            If SD_JsonBool(applyFlags, "footersFirst", True) Then SD_CopyLibraryHeaderFooter tpl.Sections(tplIndex).Footers(2), target.Sections(docSec).Footers(2)
            If SD_JsonBool(applyFlags, "pageNumbers", True) Then SD_CopyLibraryPageNumbers tpl.Sections(tplIndex), target.Sections(docSec)
        End If
    Next docSec
End Sub

Private Sub SD_ParseLongArray(ByVal json As String, ByVal key As String, ByRef values() As Long, ByRef total As Long)
    Dim needle As String
    Dim p As Long
    Dim rest As String
    Dim closePos As Long
    Dim parts() As String
    Dim i As Long
    total = 0
    needle = """" & key & """:["
    p = InStr(json, needle)
    If p = 0 Then Exit Sub
    rest = Mid$(json, p + Len(needle))
    closePos = InStr(rest, "]")
    If closePos = 0 Then Exit Sub
    rest = Left$(rest, closePos - 1)
    If Len(Trim$(rest)) = 0 Then Exit Sub
    parts = Split(rest, ",")
    ReDim values(0 To UBound(parts))
    For i = 0 To UBound(parts)
        values(i) = CLng(Val(Trim$(parts(i))))
        total = total + 1
    Next i
End Sub

Private Sub SD_CopyLibraryPageSetup(ByVal sourceSection As Section, ByVal targetSection As Section)
    Dim s As PageSetup
    Dim t As PageSetup
    On Error Resume Next
    Set s = sourceSection.PageSetup
    Set t = targetSection.PageSetup
    t.PaperSize = s.PaperSize
    t.Orientation = s.Orientation
    t.TopMargin = s.TopMargin
    t.BottomMargin = s.BottomMargin
    t.LeftMargin = s.LeftMargin
    t.RightMargin = s.RightMargin
    t.HeaderDistance = s.HeaderDistance
    t.FooterDistance = s.FooterDistance
    t.Gutter = s.Gutter
    t.DifferentFirstPageHeaderFooter = s.DifferentFirstPageHeaderFooter
    t.OddAndEvenPagesHeaderFooter = s.OddAndEvenPagesHeaderFooter
    Err.Clear
    On Error GoTo 0
End Sub

Private Sub SD_CopyLibraryHeaderFooter(ByVal sourceHeader As HeaderFooter, ByVal targetHeader As HeaderFooter)
    On Error Resume Next
    targetHeader.LinkToPrevious = False
    If Len(Trim$(sourceHeader.Range.Text)) > 0 Then
        targetHeader.Range.FormattedText = sourceHeader.Range.FormattedText
    End If
    Err.Clear
    On Error GoTo 0
End Sub

Private Sub SD_CopyLibraryPageNumbers(ByVal sourceSection As Section, ByVal targetSection As Section)
    On Error Resume Next
    targetSection.Footers(1).PageNumbers.NumberStyle = sourceSection.Footers(1).PageNumbers.NumberStyle
    targetSection.Footers(1).PageNumbers.RestartNumberingAtSection = sourceSection.Footers(1).PageNumbers.RestartNumberingAtSection
    If sourceSection.Footers(1).PageNumbers.RestartNumberingAtSection Then
        targetSection.Footers(1).PageNumbers.StartingNumber = sourceSection.Footers(1).PageNumbers.StartingNumber
    End If
    Err.Clear
    On Error GoTo 0
End Sub

Private Sub SD_CopyLibraryStyles(ByVal tpl As Document, ByVal target As Document, ByVal applyFlags As String)
    Dim src As Style
    Dim tgt As Style
    Dim styleName As String
    On Error Resume Next
    For Each src In tpl.Styles
        styleName = src.NameLocal
        If Len(styleName) > 0 Then
            If SD_LibraryStyleWanted(styleName, applyFlags) Then
                Set tgt = Nothing
                Set tgt = target.Styles(styleName)
                If tgt Is Nothing Then
                    Set tgt = target.Styles.Add(styleName, src.Type)
                End If
                If Not tgt Is Nothing Then
                    SD_CopyStylesFormat src, tgt
                End If
            End If
        End If
        Err.Clear
        Set tgt = Nothing
        Set src = Nothing
    Next src
    On Error GoTo 0
End Sub

Private Function SD_LibraryStyleWanted(ByVal styleName As String, ByVal applyFlags As String) As Boolean
    Dim bodyName As String
    Dim captionName As String
    Dim level As Long
    bodyName = ChrW(&H6B63) & ChrW(&H6587)
    captionName = ChrW(&H9898) & ChrW(&H6CE8)
    If styleName = bodyName Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "body", True)
        Exit Function
    End If
    If LCase$(styleName) = "normal" Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "body", True)
        Exit Function
    End If
    If styleName = captionName Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "caption", True)
        Exit Function
    End If
    If LCase$(styleName) = "caption" Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "caption", True)
        Exit Function
    End If
    level = SD_LibraryHeadingLevel(styleName)
    If level = 1 Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "heading1", True)
        Exit Function
    End If
    If level = 2 Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "heading2", True)
        Exit Function
    End If
    If level = 3 Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "heading3", True)
        Exit Function
    End If
    If level = 4 Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "heading4", True)
        Exit Function
    End If
    If level = 5 Then
        SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "heading5", True)
        Exit Function
    End If
    ' ????????????????????????????????????????????????????????????????????????????????????????????????????????????
    SD_LibraryStyleWanted = SD_JsonBool(applyFlags, "body", True)
End Function

Private Function SD_LibraryHeadingLevel(ByVal styleName As String) As Long
    Dim digits As String
    Dim headingName As String
    headingName = ChrW(&H6807) & ChrW(&H9898)
    If Len(styleName) > Len(headingName) Then
        If Left$(styleName, Len(headingName)) = headingName Then
            digits = Trim$(Mid$(styleName, Len(headingName) + 1))
        End If
    End If
    If Len(digits) = 0 Then
        If LCase$(Left$(styleName, 7)) = "heading" Then digits = Trim$(Mid$(styleName, 8))
    End If
    If Len(digits) = 1 Then
        If digits >= "1" And digits <= "9" Then SD_LibraryHeadingLevel = CLng(digits)
    End If
End Function

' ---------- Revert last template apply (snapshot) ----------
'
' Word ???????????? Undo ???????????????/??????????????????????????????????????????????????????????????????????????????
' ???????????????????????????/????????????/??????/??????/????????????????????????????????????????????????????????????????????????
' ????????????????????????????????? %TEMP%\studianda-typeset-backup.txt???????????????????????????

Public Sub SD_TypesetRevert(control As IRibbonControl)
    SD_RestoreLibrarySnapshot False
End Sub

Public Sub SD_TypesetRevertFromScript()
    SD_RestoreLibrarySnapshot True
End Sub

Private Function SD_BackupFilePath() As String
    SD_BackupFilePath = Environ("TEMP") & "\studianda-typeset-backup.txt"
End Function

Private Function SD_Enc(ByVal value As String) As String
    Dim out As String
    out = Replace(value, "|", "&#124;")
    out = Replace(out, vbCr, "&#13;")
    out = Replace(out, vbLf, "&#10;")
    SD_Enc = out
End Function

Private Function SD_Dec(ByVal value As String) As String
    Dim out As String
    out = Replace(value, "&#124;", "|")
    out = Replace(out, "&#13;", vbCr)
    out = Replace(out, "&#10;", vbLf)
    SD_Dec = out
End Function

Private Sub SD_SaveLibrarySnapshot(ByVal doc As Document, ByVal applyFlags As String)
    On Error Resume Next
    Dim fso As Object, ts As Object, i As Long, k As Long, styleCount As Long
    Dim ps As PageSetup, hf As HeaderFooter, pn As Object, st As Style
    Dim line As String
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set ts = fso.CreateTextFile(SD_BackupFilePath(), True)
    ts.WriteLine "SDTSB1"
    ts.WriteLine CStr(doc.Sections.Count)
    For i = 1 To doc.Sections.Count
        Set ps = doc.Sections(i).PageSetup
        line = "SEC|" & CStr(ps.PaperSize) & "|" & CStr(ps.Orientation) & "|" & CStr(ps.TopMargin) & "|" & CStr(ps.BottomMargin) & "|" & CStr(ps.LeftMargin) & "|" & CStr(ps.RightMargin) & "|" & CStr(ps.HeaderDistance) & "|" & CStr(ps.FooterDistance) & "|" & CStr(ps.Gutter) & "|" & CStr(ps.DifferentFirstPageHeaderFooter) & "|" & CStr(ps.OddAndEvenPagesHeaderFooter)
        ts.WriteLine line
        For k = 1 To 3
            Set hf = doc.Sections(i).Headers(k)
            ts.WriteLine "HDR|" & CStr(hf.LinkToPrevious) & "|" & SD_Enc(hf.Range.Text)
        Next k
        For k = 1 To 3
            Set hf = doc.Sections(i).Footers(k)
            ts.WriteLine "FTR|" & CStr(hf.LinkToPrevious) & "|" & SD_Enc(hf.Range.Text)
        Next k
        Set pn = doc.Sections(i).Footers(1).PageNumbers
        ts.WriteLine "PN|" & CStr(pn.NumberStyle) & "|" & CStr(pn.RestartNumberingAtSection) & "|" & CStr(pn.StartingNumber)
    Next i
    styleCount = 0
    For Each st In doc.Styles
        If st.Type = 1 Then styleCount = styleCount + 1
    Next st
    ts.WriteLine "STYCOUNT|" & CStr(styleCount)
    For Each st In doc.Styles
        If st.Type = 1 Then
            line = "STY|" & st.NameLocal & "|" & st.Font.Name & "|" & st.Font.NameFarEast & "|" & st.Font.NameAscii & "|" & CStr(st.Font.Size) & "|" & CStr(st.Font.Bold) & "|" & CStr(st.Font.Italic) & "|" & CStr(st.ParagraphFormat.Alignment) & "|" & CStr(st.ParagraphFormat.LineSpacingRule) & "|" & CStr(st.ParagraphFormat.LineSpacing) & "|" & CStr(st.ParagraphFormat.SpaceBefore) & "|" & CStr(st.ParagraphFormat.SpaceAfter) & "|" & CStr(st.ParagraphFormat.FirstLineIndent) & "|" & CStr(st.ParagraphFormat.LeftIndent) & "|" & CStr(st.ParagraphFormat.RightIndent) & "|" & CStr(st.ParagraphFormat.KeepWithNext) & "|" & CStr(st.ParagraphFormat.OutlineLevel)
            ts.WriteLine line
        End If
    Next st
    If doc.Bookmarks.Exists("SD_BIBLIOGRAPHY") Then
        Dim bib As Range
        Set bib = doc.Bookmarks("SD_BIBLIOGRAPHY").Range
        ts.WriteLine "BIB|" & CStr(bib.Font.Size) & "|" & CStr(bib.ParagraphFormat.FirstLineIndent) & "|" & CStr(bib.ParagraphFormat.LeftIndent) & "|" & CStr(bib.ParagraphFormat.RightIndent)
    Else
        ts.WriteLine "BIB|none"
    End If
    ts.Close
    Err.Clear
    On Error GoTo 0
    SD_Log "typeset: revert snapshot saved"
End Sub

Private Sub SD_RestoreLibrarySnapshot(ByVal skipConfirm As Boolean)
    Dim path As String
    path = SD_BackupFilePath()
    On Error GoTo failed
    If Len(Dir$(path)) = 0 Then
        SD_Info SD_Msg("typeset_revert_none")
        Exit Sub
    End If
    If Not skipConfirm Then
        If MsgBox(SD_Msg("typeset_revert_confirm"), vbQuestion + vbYesNo) <> vbYes Then Exit Sub
    End If
    Dim fso As Object, ts As Object, lineText As String
    Dim doc As Document
    Dim parts() As String
    Dim i As Long, k As Long, n As Long, count As Long
    Dim ps As PageSetup, hf As HeaderFooter, pn As Object, targetStyle As Style
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set ts = fso.OpenTextFile(path, 1)
    If ts.ReadLine <> "SDTSB1" Then
        ts.Close
        SD_Fail SD_Msg("typeset_revert_failed")
        Exit Sub
    End If
    Set doc = ActiveDocument
    SD_BeginUndo "Studianda: revert template apply"
    count = CLng(ts.ReadLine)
    For i = 1 To count
        lineText = ts.ReadLine
        If Left$(lineText, 4) = "SEC|" Then
            parts = Split(lineText, "|")
            If UBound(parts) >= 11 Then
                Set ps = doc.Sections(i).PageSetup
                ps.PaperSize = CLng(parts(1))
                ps.Orientation = CLng(parts(2))
                ps.TopMargin = CDbl(parts(3))
                ps.BottomMargin = CDbl(parts(4))
                ps.LeftMargin = CDbl(parts(5))
                ps.RightMargin = CDbl(parts(6))
                ps.HeaderDistance = CDbl(parts(7))
                ps.FooterDistance = CDbl(parts(8))
                ps.Gutter = CDbl(parts(9))
                ps.DifferentFirstPageHeaderFooter = CBool(parts(10))
                ps.OddAndEvenPagesHeaderFooter = CBool(parts(11))
            End If
        End If
        For k = 1 To 3
            lineText = ts.ReadLine
            parts = Split(lineText, "|")
            If UBound(parts) >= 2 Then
                Set hf = doc.Sections(i).Headers(k)
                hf.LinkToPrevious = CBool(parts(1))
                If Not CBool(parts(1)) Then hf.Range.Text = SD_Dec(parts(2))
            End If
        Next k
        For k = 1 To 3
            lineText = ts.ReadLine
            parts = Split(lineText, "|")
            If UBound(parts) >= 2 Then
                Set hf = doc.Sections(i).Footers(k)
                hf.LinkToPrevious = CBool(parts(1))
                If Not CBool(parts(1)) Then hf.Range.Text = SD_Dec(parts(2))
            End If
        Next k
        lineText = ts.ReadLine
        parts = Split(lineText, "|")
        If UBound(parts) >= 3 Then
            Set pn = doc.Sections(i).Footers(1).PageNumbers
            pn.NumberStyle = CLng(parts(1))
            pn.RestartNumberingAtSection = CBool(parts(2))
            If pn.RestartNumberingAtSection Then pn.StartingNumber = CLng(parts(3))
        End If
    Next i
    lineText = ts.ReadLine
    parts = Split(lineText, "|")
    If UBound(parts) >= 1 Then count = CLng(parts(1)) Else count = 0
    For n = 1 To count
        lineText = ts.ReadLine
        parts = Split(lineText, "|")
        If UBound(parts) >= 17 Then
            Set targetStyle = Nothing
            Set targetStyle = doc.Styles(parts(1))
            If Not targetStyle Is Nothing Then
                targetStyle.Font.Name = parts(2)
                targetStyle.Font.NameFarEast = parts(3)
                targetStyle.Font.NameAscii = parts(4)
                targetStyle.Font.Size = CDbl(parts(5))
                targetStyle.Font.Bold = CBool(parts(6))
                targetStyle.Font.Italic = CBool(parts(7))
                targetStyle.ParagraphFormat.Alignment = CLng(parts(8))
                targetStyle.ParagraphFormat.LineSpacingRule = CLng(parts(9))
                targetStyle.ParagraphFormat.LineSpacing = CDbl(parts(10))
                targetStyle.ParagraphFormat.SpaceBefore = CDbl(parts(11))
                targetStyle.ParagraphFormat.SpaceAfter = CDbl(parts(12))
                targetStyle.ParagraphFormat.FirstLineIndent = CDbl(parts(13))
                targetStyle.ParagraphFormat.LeftIndent = CDbl(parts(14))
                targetStyle.ParagraphFormat.RightIndent = CDbl(parts(15))
                targetStyle.ParagraphFormat.KeepWithNext = CBool(parts(16))
                targetStyle.ParagraphFormat.OutlineLevel = CLng(parts(17))
            End If
        End If
    Next n
    lineText = ts.ReadLine
    parts = Split(lineText, "|")
    If UBound(parts) >= 4 Then
        If parts(1) <> "none" Then
            If doc.Bookmarks.Exists("SD_BIBLIOGRAPHY") Then
                Dim bib As Range
                Set bib = doc.Bookmarks("SD_BIBLIOGRAPHY").Range
                bib.Font.Size = CDbl(parts(1))
                bib.ParagraphFormat.FirstLineIndent = CDbl(parts(2))
                bib.ParagraphFormat.LeftIndent = CDbl(parts(3))
                bib.ParagraphFormat.RightIndent = CDbl(parts(4))
            End If
        End If
    End If
    ts.Close
    SD_EndUndo
    fso.DeleteFile path, True
    SD_Log "typeset: reverted last template apply"
    SD_Info SD_Msg("typeset_revert_done")
    Exit Sub
failed:
    On Error Resume Next
    ts.Close
    SD_EndUndo
    SD_Fail "SD_RestoreLibrarySnapshot failed: " & Err.Description
End Sub

' ---------- Merge mode (template copy + current body) ----------
'
' ?????????????????????????????????????????????????????????????????????????????? {{??????}} ?????????????????????????????????
' {{??????}}??????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????

Private Function SD_BodyPlaceholder() As String
    SD_BodyPlaceholder = "{{" & ChrW(&H6B63) & ChrW(&H6587) & "}}"
End Function

Private Function SD_MergeOutputPathFile() As String
    SD_MergeOutputPathFile = Environ("TEMP") & "\studianda-merge-output.txt"
End Function

Private Function SD_ReadSmallFile(ByVal path As String) As String
    Dim fso As Object, ts As Object, raw As String
    On Error Resume Next
    Set fso = CreateObject("Scripting.FileSystemObject")
    If fso Is Nothing Then Exit Function
    If Not fso.FileExists(path) Then Exit Function
    Set ts = fso.OpenTextFile(path, 1)
    raw = ts.ReadAll
    ts.Close
    raw = Replace(raw, vbCr, "")
    raw = Replace(raw, vbLf, "")
    SD_ReadSmallFile = Trim$(raw)
    Err.Clear
    On Error GoTo 0
End Function

Private Function SD_PickMergeOutputPath() As String
    Dim dialog As Object
    On Error Resume Next
    Set dialog = Application.FileDialog(2)
    If dialog Is Nothing Then Exit Function
    dialog.Title = SD_Msg("typeset_merge_output_pick")
    dialog.Filters.Clear
    dialog.Filters.Add "Word (*.docx)", "*.docx"
    dialog.FileName = "Studianda-typeset.docx"
    If dialog.Show = -1 Then
        If dialog.SelectedItems.Count > 0 Then SD_PickMergeOutputPath = dialog.SelectedItems(1)
        If Len(SD_PickMergeOutputPath) = 0 Then SD_PickMergeOutputPath = dialog.FileName
    End If
    Err.Clear
    On Error GoTo 0
End Function

Private Sub SD_ApplyLibraryMerge(ByVal templatePath As String, ByVal result As String)
    On Error GoTo failed
    Dim src As Document, work As Document
    Dim outputPath As String
    Dim coverMode As String
    coverMode = SD_JsonString(result, "coverMode")
    Set src = ActiveDocument
    outputPath = SD_ReadSmallFile(SD_MergeOutputPathFile())
    If Len(outputPath) = 0 Then outputPath = SD_PickMergeOutputPath()
    If Len(outputPath) = 0 Then Exit Sub
    SD_Log "typeset: merge begin template=" & templatePath & " output=" & outputPath
    On Error Resume Next
    Set work = Application.Documents.Add(Template:=templatePath)
    If Err.Number <> 0 Then
        Err.Clear
        On Error GoTo failed
        SD_Fail SD_Msg("typeset_template_attach_failed") & vbCrLf & templatePath
        Exit Sub
    End If
    On Error GoTo failed
    ' Merge mode keeps the template whole (cover, sections, headers, images) and only
    ' inserts the current document body at the template's body placeholder (see SD_BodyPlaceholder).
    SD_MergeCopyMissingStyles src, work
    SD_MergeBody src, work
    If SD_JsonBool(result, "cover", True) Then
        ' coverMode=fill is the new explicit option; coverAssignments keeps the old
        ' merge-mode behavior (fill {{placeholder}} values) working.
        If coverMode = "fill" Or InStr(result, """coverAssignments""") > 0 Or InStr(result, """coverReplacements""") > 0 Then
            SD_ApplyCoverReplacements work, result
        End If
    End If
    work.SaveAs2 outputPath, 16
    work.Close 0
    SD_Log "typeset: merge done " & outputPath
    SD_Info Replace(SD_Msg("typeset_merge_done"), "{path}", outputPath)
    Exit Sub
failed:
    On Error Resume Next
    If Not work Is Nothing Then work.Close 0
    SD_Fail "SD_ApplyLibraryMerge failed: " & Err.Description
End Sub

Private Sub SD_MergeCopyMissingStyles(ByVal src As Document, ByVal work As Document)
    Dim st As Style, tgt As Style
    On Error Resume Next
    For Each st In src.Styles
        If st.Type = 1 Then
            Set tgt = Nothing
            Set tgt = work.Styles(st.NameLocal)
            If tgt Is Nothing Then
                Set tgt = work.Styles.Add(st.NameLocal, 1)
                If Not tgt Is Nothing Then SD_CopyStylesFormat st, tgt
            End If
        End If
        Err.Clear
        Set tgt = Nothing
    Next st
    On Error GoTo 0
End Sub

Private Function SD_FindBodyPlaceholder(ByVal work As Document) As Range
    Dim r As Range
    On Error Resume Next
    Set r = work.Content.Duplicate
    With r.Find
        .ClearFormatting
        .Text = SD_BodyPlaceholder()
        .Forward = True
        .Wrap = 0
        .MatchCase = False
        If .Execute Then
            Set SD_FindBodyPlaceholder = r
            Exit Function
        End If
    End With
    Err.Clear
    Set r = work.Content.Duplicate
    r.Collapse 0
    Set SD_FindBodyPlaceholder = r
    On Error GoTo 0
End Function

Private Sub SD_MergeBody(ByVal src As Document, ByVal work As Document)
    Dim target As Range, srcRange As Range
    On Error Resume Next
    Set target = SD_FindBodyPlaceholder(work)
    Set srcRange = src.Content.Duplicate
    If Len(srcRange.Text) > 1 Then srcRange.MoveEnd 1, -1
    target.FormattedText = srcRange.FormattedText
    Err.Clear
    On Error GoTo 0
End Sub

' Replace cover text only inside the cover range (first section, or the first 30
' paragraphs when the document has a single section). The body is never touched.
Private Sub SD_ApplyCoverReplacements(ByVal doc As Document, ByVal result As String)
    Dim items() As String, total As Long, i As Long, s As Long
    Dim item As String, pos As Long, findText As String, replaceText As String
    Dim rng As Range
    SD_ParseStringArray result, "coverReplacements", items, total
    If total = 0 Then
        ' Backward compatibility: placeholder assignments key=value -> {{key}}.
        SD_ParseStringArray result, "coverAssignments", items, total
        If total = 0 Then Exit Sub
        Set rng = SD_CoverRange(doc)
        For i = 0 To total - 1
            item = items(i)
            pos = InStr(item, "=")
            If pos > 1 Then
                findText = "{{" & Left$(item, pos - 1) & "}}"
                replaceText = Mid$(item, pos + 1)
                SD_ReplaceTextScoped rng, findText, replaceText
            End If
        Next i
        SD_Log "typeset: cover placeholders=" & total
        Exit Sub
    End If
    Set rng = SD_CoverRange(doc)
    For i = 0 To total - 1
        item = items(i)
        pos = InStr(item, "=")
        If pos > 1 Then
            findText = Left$(item, pos - 1)
            replaceText = Mid$(item, pos + 1)
            If Len(findText) > 0 Then SD_ReplaceTextScoped rng, findText, replaceText
        End If
    Next i
    SD_Log "typeset: cover replacements=" & total
End Sub

Private Function SD_CoverRange(ByVal doc As Document) As Range
    Dim r As Range
    On Error Resume Next
    If doc.Sections.Count > 1 Then
        Set SD_CoverRange = doc.Sections(1).Range
        Exit Function
    End If
    Set r = doc.Content.Duplicate
    If r.Paragraphs.Count > 30 Then
        r.SetRange r.Paragraphs(1).Range.Start, r.Paragraphs(30).Range.End
    End If
    Set SD_CoverRange = r
    Err.Clear
    On Error GoTo 0
End Function

Private Sub SD_ReplaceTextScoped(ByVal rng As Range, ByVal findText As String, ByVal replaceText As String)
    On Error Resume Next
    With rng.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = findText
        .Replacement.Text = replaceText
        .Forward = True
        .Wrap = 0
        .MatchCase = False
        .Execute Replace:=2
    End With
    Err.Clear
    On Error GoTo 0
End Sub

' ---------- Citation style library (app-managed) ----------
'
' ???????????????????????????/?????????????????????????????????????????????????????????????????????????????????/??????????????????
' ????????????????????????/citations/styles ???????????????????????? id???Word ???????????????????????????????????????

Public Sub SD_CitationStyles(control As IRibbonControl)
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_OpenCitationStyles port, token
    Exit Sub
failed:
    SD_Fail "SD_CitationStyles failed: " & Err.Description
End Sub

Public Sub SD_CitationStylesFromScript()
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    SD_OpenCitationStyles port, token
    Exit Sub
failed:
    SD_Fail "SD_CitationStylesFromScript failed: " & Err.Description
End Sub

Private Sub SD_OpenCitationStyles(ByVal port As Long, ByVal token As String)
    Dim resp As String, requestId As String, raw As String, status As String
    Dim elapsedMs As Long
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", "{""kind"":""citation-styles""}")
    If Len(resp) = 0 Then
        SD_Log "citation styles request failed: " & SD_LastError
        Exit Sub
    End If
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then Exit Sub
    SD_Log "citation styles request " & requestId
    Application.StatusBar = SD_Msg("citation_styles_pick")
    SD_HostFailureCount = 0
    Do While elapsedMs < 86400000
        SD_Sleep 400
        elapsedMs = elapsedMs + 400
        raw = SD_Http(port, token, "GET", "/api/v1/word-addin/requests/" & requestId, "")
        If SD_HostGone(raw) Then
            SD_Log "app unavailable, abort wait"
            Exit Do
        End If
        If SD_LastHttpStatus = 404 Then
            Application.StatusBar = False
            Exit Sub
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                SD_Log "citation styles window closed"
                Application.StatusBar = False
                Exit Sub
            ElseIf status = "cancelled" Then
                SD_Log "citation styles cancelled"
                Application.StatusBar = False
                Exit Sub
            ElseIf status = "expired" Then
                Application.StatusBar = False
                Exit Sub
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "citation styles timed out"
End Sub


' Current formatting snapshot (page margins/body style/headings/header text) for the
' "apply by profile" dry-run diff. Units match the typeset profile:
' margins/header distance in twips, font sizes in half-points.
Public Function SD_CurrentFormatJson(ByVal doc As Document) As String
    Dim parts As String
    Dim headingParts As String
    Dim ps As PageSetup
    Dim normal As Style
    Dim st As Style
    Dim lineRule As Long
    Dim indentChars As Long
    Dim i As Long
    On Error Resume Next
    Set ps = doc.Sections(1).PageSetup
    parts = """currentFormat"":{""page"":{"
    parts = parts & """topMarginTw"":" & CStr(CLng(ps.TopMargin * 20))
    parts = parts & ",""bottomMarginTw"":" & CStr(CLng(ps.BottomMargin * 20))
    parts = parts & ",""leftMarginTw"":" & CStr(CLng(ps.LeftMargin * 20))
    parts = parts & ",""rightMarginTw"":" & CStr(CLng(ps.RightMargin * 20))
    parts = parts & ",""headerTw"":" & CStr(CLng(ps.HeaderDistance * 20))
    parts = parts & ",""footerTw"":" & CStr(CLng(ps.FooterDistance * 20))
    parts = parts & "},"
    Set normal = doc.Styles(-1)
    lineRule = 0
    Select Case CLng(normal.ParagraphFormat.LineSpacingRule)
        Case 1
            lineRule = 1
        Case 2
            lineRule = 2
        Case Else
            lineRule = 0
    End Select
    indentChars = 0
    indentChars = CLng(normal.ParagraphFormat.CharacterUnitFirstLineIndent)
    If indentChars < 0 Or indentChars > 10 Then indentChars = 0
    parts = parts & """body"":{"
    parts = parts & """sizeHalfPt"":" & CStr(CLng(normal.Font.Size * 2))
    parts = parts & ",""lineRule"":" & CStr(lineRule)
    parts = parts & ",""indentChars"":" & CStr(indentChars)
    parts = parts & ",""eastAsia"":""" & SD_LibJsonEscape(normal.Font.NameFarEast) & """"
    parts = parts & ",""latin"":""" & SD_LibJsonEscape(normal.Font.NameAscii) & """"
    parts = parts & "},"
    headingParts = ""
    For i = 1 To 3
        Set st = Nothing
        Set st = doc.Styles(-1 - i)
        If Not st Is Nothing Then
            If Len(headingParts) > 0 Then headingParts = headingParts & ","
            headingParts = headingParts & "{""level"":" & CStr(i)
            headingParts = headingParts & ",""sizeHalfPt"":" & CStr(CLng(st.Font.Size * 2))
            headingParts = headingParts & ",""eastAsia"":""" & SD_LibJsonEscape(st.Font.NameFarEast) & """}"
        End If
        Err.Clear
    Next i
    parts = parts & """headings"":[" & headingParts & "],"
    parts = parts & """headerOdd"":""" & SD_LibJsonEscape(SD_CurrentHeaderText(doc)) & """"
    parts = parts & "}"
    Err.Clear
    On Error GoTo 0
    SD_CurrentFormatJson = parts
End Function

Private Function SD_CurrentHeaderText(ByVal doc As Document) As String
    Dim text As String
    On Error Resume Next
    text = doc.Sections(1).Headers(1).Range.Text
    text = Replace(text, vbCr, " ")
    text = Replace(text, vbLf, " ")
    text = Replace(text, vbTab, " ")
    text = Trim$(text)
    If Len(text) > 120 Then text = Left$(text, 120)
    Err.Clear
    On Error GoTo 0
    SD_CurrentHeaderText = text
End Function
