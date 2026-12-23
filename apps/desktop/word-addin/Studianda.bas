Attribute VB_Name = "Studianda"
Option Explicit

' Blocking sleep for picker polling (Word has no sub-second wait).
#If VBA7 Then
Public Declare PtrSafe Sub SD_Sleep Lib "kernel32" Alias "Sleep" (ByVal dwMilliseconds As Long)
#Else
Public Declare Sub SD_Sleep Lib "kernel32" Alias "Sleep" (ByVal dwMilliseconds As Long)
#End If

' ============================================================
' Studianda Word add-in (VBA phase)
'
' Bridge: read %APPDATA%\Studianda\word-addin.json (written atomically by Core
' after it starts listening, removed on clean shutdown), then validate with port+token
' via /api/v1/health. The data directory can move; the add-in does not depend on it.
'
' Citations: GB/T 7714 numeric style rendered by citeproc, same engine as the desktop writing view.
' Each in-text citation is a superscript plus a bookmark named SDCITE_<seq>; the seq -> document id
' map lives in document variable SD_CITE_IDS, and SD_BIBLIOGRAPHY bookmark covers the bibliography.
' That lets 'Update citations' renumber by document order and rebuild the bibliography.
'
' Keep this module ASCII-only: VBA import is unreliable with non-ASCII encodings.
' Localized UI text will come from Core later; never put non-ASCII in the .bas file.
' ============================================================

Private Const LOG_FILE As String = "studianada-addin.log"

Private Const PREFIX_CITE As String = "SDCITE_"
' Note-style citations are plain footnote/endnote text anchored by hidden bookmarks:
' SDNOTE_<seq>. Text must NOT live inside a content control (formatting a sub-range
' inside a control makes Word restyle the whole control), so bookmarks are used.
Private Const PREFIX_NOTE As String = "SDNOTE_"
Private Const BOOKMARK_BIB As String = "SD_BIBLIOGRAPHY"
Private Const VAR_IDS As String = "SD_CITE_IDS"
Private Const VAR_SEQ As String = "SD_CITE_SEQ"
Private Const VAR_STYLE As String = "SD_STYLE_ID"
Private Const VAR_LOCALE As String = "SD_LOCALE"
' Note style citation target: "footnote" (default) or "endnote".
Private Const VAR_NOTE_TARGET As String = "SD_NOTE_TARGET"
' Whether 'Update citations' also regenerates the bibliography (default true).
Private Const VAR_AUTO_BIB As String = "SD_AUTO_BIB"
' Whether rendered citations use the journal-abbreviation map (default false).
Private Const VAR_USE_ABBR As String = "SD_USE_ABBR"
' Whether the bibliography bookmark also covers its title paragraph (block inserted by this add-in).
Private Const VAR_BIB_HEADING As String = "SD_BIB_HEADING"
' Hidden bookmark prefix that marks author-note footnotes inserted by this add-in.
Private Const PREFIX_AUTHOR_NOTE As String = "SDAUTH_"
' In-text citation formatting: '' = follow style, 'sup' = superscript, 'normal' = plain.
Private Const VAR_CITE_FORMAT As String = "SD_CITE_FORMAT"
' Note-style anchors: content-control Tag prefix + documentId.
Private Const TAG_CITE As String = "SDCITE|"
' Note citations are also content controls, tagged SDNOTE|<documentId>.
Private Const TAG_NOTE As String = "SDNOTE|"
 ' Max per-pick citation locators kept (matches the app/core selection limit of 50).
Private Const MAX_PICK_LOCATORS As Long = 50
Private Const DEFAULT_STYLE As String = "gbt7714-numeric"

' Set to True by automation scripts so no MsgBox blocks Word.
Public SD_Silent As Boolean
' When the document formatting is forced to normal text, ignore CSL <sup> tags too.
Private SD_SuppressSuperscript As Boolean
Public SD_LastError As String
' Word 2007+ UndoRecord: groups one action's edits into a single Ctrl+Z step.
Private SD_UndoRecord As Object
Public SD_LastHttpStatus As Long
Public SD_HostFailureCount As Long
' Document ids from the last /citations/render that are no longer in the library
' (deleted, or moved to the app trash). Editing such a document would renumber
' around the dangling citation, so callers stop and ask the user to fix it first.
Private SD_MissingIds() As String
Private SD_MissingTotal As Long
' Bibliography title returned by the last render (style/locale dependent).
Private SD_BibTitle As String
' P2 queue: gAutoConfirm is set by SD_SetSilent (E2E/script) so the confirmation dialog is skipped.
Public gAutoConfirm As Boolean
' Per-item citation locators (page numbers) returned by the app picker (acceptedItems).
' They apply to the next inserted cluster only; SD_JoinIds bakes them into the new
' anchor Tag and then clears them (SD_JoinIds is called once per insertion).
Private SD_PickLocIds() As String
Private SD_PickLocLabels() As String
Private SD_PickLocValues() As String
Private SD_PickLocTotal As Long

' ---------- Logging and diagnostics ----------

Public Sub SD_Log(ByVal msg As String)
    On Error Resume Next
    Dim fso As Object, ts As Object
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set ts = fso.OpenTextFile(Environ("TEMP") & "\" & LOG_FILE, 8, True)
    ts.WriteLine Now & " " & msg
    ts.Close
End Sub

Public Sub SD_SetSilent()
    SD_Silent = True
    gAutoConfirm = True
End Sub

' Word runs AutoExec from global templates at startup; AutoOpen/AutoNew run for each document
' opened/created from a global template. That is our no-timer hook for the P2 queued actions
' (Word has no Application.OnTime); the ribbon entry is the manual fallback.
Public Sub AutoExec()
    On Error Resume Next
    SD_QueuePoke
End Sub

Public Sub AutoOpen()
    On Error Resume Next
    SD_QueuePoke
End Sub

Public Sub AutoNew()
    On Error Resume Next
    SD_QueuePoke
End Sub

Public Sub SD_SetVerbose()
    SD_Silent = False
End Sub

Public Sub SD_Fail(ByVal msg As String)
    SD_Log "ERROR " & msg
    If Not SD_Silent Then MsgBox msg, vbExclamation, "Studianda"
End Sub

Public Sub SD_Info(ByVal msg As String)
    If Not SD_Silent Then MsgBox msg, vbInformation, "Studianda"
End Sub
' Group all document edits of one action into a single undo step (standard editor UX).
' UndoRecord exists in Word 2007+; On Error Resume Next keeps older Word usable.
Public Sub SD_BeginUndo(ByVal title As String)
    On Error Resume Next
    Set SD_UndoRecord = Nothing
    Set SD_UndoRecord = Application.UndoRecord
    If Not SD_UndoRecord Is Nothing Then SD_UndoRecord.StartCustomRecord title
    On Error GoTo 0
End Sub

Public Sub SD_EndUndo()
    On Error Resume Next
    If Not SD_UndoRecord Is Nothing Then SD_UndoRecord.EndCustomRecord
    Set SD_UndoRecord = Nothing
    On Error GoTo 0
End Sub

' ---------- Automation entry points (no-arg macros) ----------

Public Sub SD_TestSelf()
    On Error GoTo failed
    Selection.TypeText "[Studianda add-in OK]"
    SD_Log "SD_TestSelf ok"
    Exit Sub
failed:
    SD_Fail "SD_TestSelf failed: " & Err.Description
End Sub

' Automation hook: same flow as the Ribbon "Insert citation" button, without the
' IRibbonControl argument (used by end-to-end scripts).
Public Sub SD_InsertCitationViaApp()
    On Error GoTo failed
    SD_PickAndInsert
    Exit Sub
failed:
    SD_Fail "SD_InsertCitationViaApp failed: " & Err.Description
End Sub

Public Sub SD_InsertFromFile()
    On Error GoTo failed
    Dim fso As Object, ts As Object, docId As String, p As String
    Set fso = CreateObject("Scripting.FileSystemObject")
    p = Environ("TEMP") & "\studianda-addin-docid.txt"
    If Not fso.FileExists(p) Then
        SD_Fail "docid file missing: " & p
        Exit Sub
    End If
    Set ts = fso.OpenTextFile(p, 1)
    docId = Trim$(ts.ReadAll)
    ts.Close
    SD_Log "insert from file: " & docId
    SD_BeginUndo "Studianda: insert citation"
    If Not SD_Cite(docId) Then
        SD_EndUndo
        Exit Sub
    End If
    SD_EndUndo
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_InsertFromFile failed: " & Err.Description
End Sub

Public Function SD_Diagnosis() As String
    Dim p As String, raw As String, port As Long, token As String, out As String
    p = SD_BridgePath()
    out = "Studianda bridge" & vbCrLf & "file: " & p & vbCrLf
    raw = SD_ReadUtf8(p)
    If Len(raw) = 0 Then
        out = out & "status: MISSING or unreadable" & vbCrLf
    Else
        out = out & "status: found (version " & SD_JsonLong(raw, "version") & ")" & vbCrLf
        port = SD_JsonLong(raw, "port")
        token = SD_JsonString(raw, "token")
        out = out & "port: " & port & vbCrLf
        If SD_ProbeHealth(port, token) Then
            out = out & "health: OK" & vbCrLf
        Else
            out = out & "health: FAILED (" & SD_LastError & ")" & vbCrLf
        End If
    End If
    out = out & "log: " & Environ("TEMP") & "\" & LOG_FILE
    SD_Diagnosis = out
End Function

' ---------- Ribbon entry points ----------

' Ribbon button 'Test connection': show bridge/health diagnostics.
Public Sub SD_Test(control As IRibbonControl)
    On Error GoTo failed
    SD_Info SD_Diagnosis()
    Exit Sub
failed:
    SD_Fail "SD_Test failed: " & Err.Description
End Sub

' Ribbon button 'Insert citation': list library documents, insert superscript and refresh bibliography.
Public Sub SD_InsertCitation(control As IRibbonControl)
    On Error GoTo failed
    SD_PickAndInsert
    Exit Sub
failed:
    SD_Fail "SD_InsertCitation failed: " & Err.Description
End Sub

' Ribbon button 'Update citations': open the document settings panel in the
' Studianda window (style / language / apply to whole document). Falls back to a
' plain renumber+rebuild when the app is not running.
Public Sub SD_UpdateCitations(control As IRibbonControl)
    On Error GoTo failed
    SD_UpdateFlow
    Exit Sub
failed:
    SD_Fail "SD_UpdateCitations failed: " & Err.Description
End Sub

' Automation hook: same as the Ribbon button, no IRibbonControl argument.
Public Sub SD_UpdateCitationsFromScript()
    SD_UpdateFlow
End Sub

' Ribbon button 'Author note': insert author bio / corresponding author / funding /
' received date as first-page information. The text is collected in the Studianda
' window; Word inserts it as a custom-mark footnote so numbered content footnotes
' keep their numbering (no visible number for the 'unnumbered' mode).
Public Sub SD_InsertAuthorNote(control As IRibbonControl)
    On Error GoTo failed
    SD_AuthorNoteFlow
    Exit Sub
failed:
    SD_Fail "SD_InsertAuthorNote failed: " & Err.Description
End Sub

' Automation hook: same as the Ribbon button, no IRibbonControl argument.
Public Sub SD_InsertAuthorNoteFromScript()
    SD_AuthorNoteFlow
End Sub

Private Sub SD_UpdateFlow()
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If Not SD_EnsureMigrated() Then Exit Sub

    Dim bodyTotal As Long, noteTotal As Long
    If SD_HasBodyCitations() Then bodyTotal = SD_CountBodyAnchors()
    noteTotal = SD_CountNoteAnchors()
    If bodyTotal < 1 And noteTotal < 1 Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If
    Dim ids() As String, total As Long
    If Not SD_AllDocIds(ids, total) Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If

    Dim styleId As String, locale As String, citationFormat As String
    citationFormat = SD_CiteFormat()
    Dim useAbbr As Boolean
    useAbbr = SD_UseJournalAbbr()
    ' 1 = applied from the settings panel; 0 = user cancelled there; -1 = no app answer.
    Dim outcome As Integer
    outcome = SD_UpdateInApp(port, token, ids, total, bodyTotal + noteTotal, noteTotal > 0, styleId, locale, citationFormat, useAbbr)
    If outcome = 0 Then Exit Sub
    If outcome = -1 Then
        SD_Log "settings panel unavailable, refreshing with current settings"
        If SD_RefreshNow() Then SD_Info SD_Msg("references_updated")
        Exit Sub
    End If
    If Not SD_ApplySettings(styleId, locale, noteTotal > 0, (bodyTotal + noteTotal) > 0, citationFormat, useAbbr) Then Exit Sub
    SD_Info SD_Msg("references_updated")
    Exit Sub
failed:
    SD_Fail "SD_UpdateFlow failed: " & Err.Description
End Sub

' Create a document-settings request and wait for the panel result.
Private Function SD_UpdateInApp(ByVal port As Long, ByVal token As String, ByRef ids() As String, ByVal total As Long, ByVal citationCount As Long, ByVal noteDoc As Boolean, ByRef styleId As String, ByRef locale As String, ByRef citationFormat As String, ByRef useAbbr As Boolean) As Integer
    styleId = ""
    locale = ""
    Dim i As Long, body As String
    body = "{""kind"":""document-settings"",""styleId"":""" & SD_StyleId() & ""","
    body = body & """locale"":""" & SD_Locale() & ""","
    If noteDoc Then body = body & """noteStyle"":true,"
    Dim wireFormat As String
    wireFormat = citationFormat
    If wireFormat = "sup" Then wireFormat = "superscript"
    body = body & """citationFormat"":""" & wireFormat & ""","
    If useAbbr Then body = body & """useJournalAbbreviations"":true," Else body = body & """useJournalAbbreviations"":false,"
    If noteDoc Then body = body & """noteTarget"":""" & SD_NoteTarget() & ""","
    If SD_HasCitations() Then body = body & """hasCitations"":true,"
    body = body & """citationCount"":" & CStr(citationCount) & ",""documentIds"":["
    For i = 0 To total - 1
        If i > 0 Then body = body & ","
        body = body & """" & ids(i) & """"
    Next i
    body = body & "]}"

    Dim resp As String
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "settings request failed: " & SD_LastError
        SD_UpdateInApp = -1
        Exit Function
    End If
    Dim requestId As String
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then
        SD_Log "settings response missing id"
        SD_UpdateInApp = -1
        Exit Function
    End If
    SD_Log "settings request " & requestId

    Application.StatusBar = SD_Msg("pick_settings")
    Dim elapsedMs As Long, raw As String, status As String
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
            SD_Log "settings request disappeared (core restarted?)"
            SD_UpdateInApp = -1
            Exit Function
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                styleId = SD_JsonString(raw, "acceptedStyleId")
                locale = SD_JsonString(raw, "acceptedLocale")
                Dim acceptedFormat As String
                acceptedFormat = SD_JsonString(raw, "acceptedCitationFormat")
                If acceptedFormat = "superscript" Then acceptedFormat = "sup"
                If acceptedFormat = "sup" Or acceptedFormat = "normal" Or acceptedFormat = "follow" Then citationFormat = acceptedFormat
                useAbbr = SD_JsonBool(raw, "acceptedUseJournalAbbreviations", False)
                SD_Log "settings accepted: " & styleId & " / " & locale
                SD_UpdateInApp = 1
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_Log "settings cancelled by user"
                SD_UpdateInApp = 0
                Application.StatusBar = False
                Exit Function
            ElseIf status = "expired" Then
                SD_Log "settings request expired"
                SD_UpdateInApp = -1
                Application.StatusBar = False
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "settings timed out"
    SD_UpdateInApp = -1
End Function

' Persist style/language, then re-render every citation + the bibliography.
Private Function SD_ApplySettings(ByVal styleId As String, ByVal locale As String, ByVal noteDoc As Boolean, ByVal hasAnchors As Boolean, ByVal citationFormat As String, ByVal useAbbr As Boolean) As Boolean
    On Error GoTo failed
    If Len(styleId) = 0 Then styleId = SD_StyleId()
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Function
    End If
    ' Cross-family switching: convert every existing citation to the other anchor family.
    ' An empty document has no anchors, so choosing either family up front needs no work.
    Dim targetNote As Boolean
    targetNote = SD_StyleIsNote(port, token, styleId)
    If hasAnchors And (targetNote <> noteDoc) Then
        If Not SD_Confirm("switch_family_confirm") Then Exit Function
        If Not SD_EnsureMigrated() Then Exit Function
        If Not SD_CheckMissingAnchors(port, token) Then Exit Function
        SD_BeginUndo "Studianda: switch citation family"
        If Not SD_SwitchFamily(port, token, styleId, locale, SD_NoteTarget()) Then
            SD_EndUndo
            Exit Function
        End If
        If targetNote Then SD_WriteVar VAR_NOTE_TARGET, SD_NoteTarget()
        SD_EndUndo
    End If
    If Not SD_EnsureMigrated() Then Exit Function
    ' Do not write settings (and then renumber) while the document cites a deleted document.
    If hasAnchors Then
        If Not SD_CheckMissingAnchors(port, token) Then Exit Function
    End If
    SD_WriteVar VAR_STYLE, styleId
    SD_WriteVar VAR_USE_ABBR, IIf(useAbbr, "1", "0")
    On Error Resume Next
    If citationFormat = "sup" Or citationFormat = "normal" Then
        SD_WriteVar VAR_CITE_FORMAT, citationFormat
    Else
        ActiveDocument.Variables(VAR_CITE_FORMAT).Delete
    End If
    If Len(locale) = 0 Then
        ActiveDocument.Variables(VAR_LOCALE).Delete
    Else
        SD_WriteVar VAR_LOCALE, locale
    End If
    On Error GoTo 0
    SD_ApplySettings = SD_RefreshNow()
    Exit Function
failed:
    SD_Fail "SD_ApplySettings failed: " & Err.Description
    SD_ApplySettings = False
End Function

' ---------- Cross-family switching (in-text <-> footnote/endnote) ----------

' Yes/no confirmation for interactive use; automation (SD_Silent) always continues.
Private Function SD_Confirm(ByVal key As String) As Boolean
    If SD_Silent Then
        SD_Confirm = True
        Exit Function
    End If
    SD_Confirm = (MsgBox(SD_Msg(key), vbYesNo + vbQuestion, "Studianda") = vbYes)
End Function

' The footnote/endnote that contains a note-anchor control.
Private Function SD_ParentNote(ByVal cc As Object) As Object
    Dim doc As Document
    Set doc = ActiveDocument
    Dim noteItem As Object
    Dim pos As Long, story As Long
    On Error Resume Next
    pos = cc.Range.Start
    story = cc.Range.StoryType
    If story = 2 Then
        For Each noteItem In doc.Footnotes
            If pos >= noteItem.Range.Start And pos <= noteItem.Range.End Then
                Set SD_ParentNote = noteItem
                Exit Function
            End If
        Next noteItem
    ElseIf story = 3 Then
        For Each noteItem In doc.Endnotes
            If pos >= noteItem.Range.Start And pos <= noteItem.Range.End Then
                Set SD_ParentNote = noteItem
                Exit Function
            End If
        Next noteItem
    Else
        For Each noteItem In doc.Footnotes
            If pos >= noteItem.Range.Start And pos <= noteItem.Range.End Then
                Set SD_ParentNote = noteItem
                Exit Function
            End If
        Next noteItem
        For Each noteItem In doc.Endnotes
            If pos >= noteItem.Range.Start And pos <= noteItem.Range.End Then
                Set SD_ParentNote = noteItem
                Exit Function
            End If
        Next noteItem
    End If
    On Error GoTo 0
End Function

' Drop the bibliography block before a family switch: its bookmark can drift over the new
' note-reference characters while citations are converted, and deleting that range would
' then delete the footnotes. The caller rebuilds the bibliography after the conversion.
Private Sub SD_RemoveBibliographyBlock()
    Dim doc As Document
    Set doc = ActiveDocument
    Dim s As Long, e As Long
    On Error Resume Next
    If doc.Bookmarks.Exists(BOOKMARK_BIB) Then
        s = doc.Bookmarks(BOOKMARK_BIB).Start
        e = doc.Bookmarks(BOOKMARK_BIB).End
        doc.Bookmarks(BOOKMARK_BIB).Delete
        doc.Range(s, e).Delete
    End If
    Err.Clear
    On Error GoTo 0
End Sub
' Convert every citation to the other anchor family. Caller owns the UndoRecord.
Private Function SD_SwitchFamily(ByVal port As Long, ByVal token As String, ByVal styleId As String, ByVal locale As String, ByVal noteTarget As String) As Boolean
    If SD_StyleIsNote(port, token, styleId) Then
        SD_SwitchFamily = SD_BodyToNote(port, token, styleId, locale, noteTarget)
    Else
        SD_SwitchFamily = SD_NoteToBody(port, token, styleId, locale)
    End If
End Function

' In-text -> footnote/endnote: replace each citation label with a note reference whose
' note text carries the rendered note citation. Reverse order keeps earlier positions valid.
Private Function SD_BodyToNote(ByVal port As Long, ByVal token As String, ByVal styleId As String, ByVal locale As String, ByVal noteTarget As String) As Boolean
    On Error GoTo failed
    Dim doc As Document
    Set doc = ActiveDocument
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    If Not SD_BodyAnchors(controls, anchorIds, anchorTotal) Then Exit Function
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, anchorIds, anchorTotal, styleId, locale, labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citations." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function
    SD_RemoveBibliographyBlock
    Dim i As Long, pos As Long
    For i = anchorTotal - 1 To 0 Step -1
        If Len(labels(i)) > 0 Then
            pos = controls(i).Range.Start
            controls(i).Delete True
            Dim ref As Range
            Set ref = doc.Range(pos, pos)
            Dim noteItem As Object
            If noteTarget = "endnote" Then
                Set noteItem = doc.Endnotes.Add(ref)
            Else
                Set noteItem = doc.Footnotes.Add(ref)
            End If
            If Not SD_InsertNoteAnchor(noteItem, anchorIds(i), labels(i)) Then Exit Function
        End If
    Next i
    SD_RebuildBibliography entries, entryTotal
    SD_Log "switched " & anchorTotal & " cluster(s) from in-text to " & noteTarget
    SD_BodyToNote = True
    Exit Function
failed:
    SD_Fail "SD_BodyToNote failed: " & Err.Description
End Function

' Footnote/endnote -> in-text: insert the rendered label where the note reference was.
' A footnote that also contains user text is kept (only the citation is converted).
Private Function SD_NoteToBody(ByVal port As Long, ByVal token As String, ByVal styleId As String, ByVal locale As String) As Boolean
    On Error GoTo failed
    Dim doc As Document
    Set doc = ActiveDocument
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    If Not SD_NoteAnchors(controls, anchorIds, anchorTotal) Then Exit Function
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, anchorIds, anchorTotal, styleId, locale, labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citations." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function
    SD_RemoveBibliographyBlock
    Dim superscript As Boolean
    superscript = SD_IsSuperscript(port, token)
    Dim i As Long
    For i = anchorTotal - 1 To 0 Step -1
        If Len(labels(i)) = 0 Then
            SD_Fail SD_Msg("doc_missing")
            Exit Function
        End If
        Dim parent As Object, refPos As Long
        Set parent = SD_ParentNote(controls(i))
        If Not parent Is Nothing Then
            refPos = parent.Reference.Start
            controls(i).Delete True
            If Trim$(parent.Range.Text) = "" Then parent.Delete
            Dim cur As Long
            cur = SD_WriteHtmlAt(doc, refPos, labels(i), superscript)
            If cur > refPos Then
                Dim r As Range, cc As Object
                Set r = doc.Range(refPos, cur)
                Set cc = doc.ContentControls.Add(0, r)
                If Not cc Is Nothing Then cc.Tag = TAG_CITE & anchorIds(i)
            End If
        End If
    Next i
    SD_RebuildBibliography entries, entryTotal
    SD_Log "switched " & anchorTotal & " cluster(s) from notes to in-text"
    SD_NoteToBody = True
    Exit Function
failed:
    SD_Fail "SD_NoteToBody failed: " & Err.Description
End Function
' ---------- Author notes / first-page footnotes ----------

Private Sub SD_AuthorNoteFlow()
    On Error GoTo failed
    If Selection.StoryType <> wdMainTextStory Then
        SD_Fail SD_Msg("author_note_main_text")
        Exit Sub
    End If
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If

    Dim noteMode As String, noteMark As String, noteText As String
    Dim noteEveryLine As Boolean
    ' 1 = values confirmed in the app; 0 = user cancelled; -1 = no app answer.
    Dim outcome As Integer
    outcome = SD_AuthorNoteInApp(port, token, noteMode, noteMark, noteText, noteEveryLine)
    If outcome = 0 Then Exit Sub
    If outcome = -1 Then
        SD_Fail SD_Msg("author_note_app_required") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If

    SD_BeginUndo "Studianda: insert author note"
    If Not SD_ApplyAuthorNote(noteMode, noteMark, noteText, noteEveryLine) Then
        SD_EndUndo
        Exit Sub
    End If
    SD_EndUndo
    SD_Log "author note inserted: mode=" & noteMode & " mark=" & noteMark & " everyLine=" & CStr(noteEveryLine)
    Application.StatusBar = SD_Msg("author_note_inserted")
    SD_Sleep 1200
    Application.StatusBar = False
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_AuthorNoteFlow failed: " & Err.Description
End Sub

' Create an author-note request and wait for the panel result.
Private Function SD_AuthorNoteInApp(ByVal port As Long, ByVal token As String, ByRef noteMode As String, ByRef noteMark As String, ByRef noteText As String, ByRef noteEveryLine As Boolean) As Integer
    Dim body As String, resp As String, requestId As String, raw As String, status As String
    body = "{""kind"":""author-note""}"
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "author note request failed: " & SD_LastError
        SD_AuthorNoteInApp = -1
        Exit Function
    End If
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then
        SD_Log "author note response missing id"
        SD_AuthorNoteInApp = -1
        Exit Function
    End If
    SD_Log "author note request " & requestId

    Application.StatusBar = SD_Msg("author_note_pick")
    Dim elapsedMs As Long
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
            SD_Log "author note request disappeared (core restarted?)"
            SD_AuthorNoteInApp = -1
            Exit Function
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                noteMode = SD_JsonString(raw, "acceptedAuthorNoteMode")
                noteMark = SD_JsonString(raw, "acceptedAuthorNoteMark")
                noteText = SD_JsonString(raw, "acceptedAuthorNoteText")
                noteEveryLine = SD_JsonBool(raw, "acceptedAuthorNoteEveryLine", False)
                If Len(noteMode) = 0 Then noteMode = "unnumbered"
                SD_Log "author note accepted: " & noteMode
                SD_AuthorNoteInApp = 1
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_Log "author note cancelled by user"
                SD_AuthorNoteInApp = 0
                Application.StatusBar = False
                Exit Function
            ElseIf status = "expired" Then
                SD_Log "author note request expired"
                SD_AuthorNoteInApp = -1
                Application.StatusBar = False
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "author note timed out"
    SD_AuthorNoteInApp = -1
End Function

' Insert the note at the current cursor as a custom-mark footnote. Custom marks are
' excluded from Word's automatic footnote numbering, so numbered citations/footnotes
' are not affected. 'unnumbered' uses a zero-width custom mark (no visible marker).
' When everyLine is True, each paragraph becomes its own custom-mark footnote so every
' line carries a marker (*, **, *** for asterisk; dagger/double dagger for dagger).
Private Function SD_ApplyAuthorNote(ByVal noteMode As String, ByVal noteMark As String, ByVal noteText As String, ByVal everyLine As Boolean) As Boolean
    On Error GoTo failed
    noteText = Replace(noteText, vbCrLf, vbCr)
    noteText = Replace(noteText, vbLf, vbCr)
    noteText = Replace(noteText, vbTab, "    ")
    If Len(Trim$(noteText)) = 0 Then
        SD_Fail SD_Msg("author_note_empty")
        Exit Function
    End If

    Dim refMark As String
    If noteMode = "unnumbered" Then
        refMark = ChrW(8203)
    Else
        refMark = SD_ResolveAuthorMark(noteMode, noteMark)
    End If

    Dim anchor As Range
    Set anchor = Selection.Range
    anchor.Collapse wdCollapseStart

    If everyLine And noteMode <> "unnumbered" Then
        Dim paragraphs() As String, total As Long, i As Long
        SD_SplitParagraphs noteText, paragraphs, total
        If total > 1 Then
            For i = 0 To total - 1
                If i > 0 Then refMark = SD_ResolveAuthorMark(noteMode, noteMark)
                Dim fnLine As Footnote
                Set fnLine = ActiveDocument.Footnotes.Add(Range:=anchor, Reference:=refMark, Text:=paragraphs(i))
                SD_FormatAuthorNote fnLine, noteMode
                SD_TagAuthorNote fnLine
                ' Advance past the inserted reference so references stay in text order.
                anchor.SetRange fnLine.Reference.End, fnLine.Reference.End
            Next i
            SD_ApplyAuthorNote = True
            Exit Function
        End If
    End If

    Dim fn As Footnote
    Set fn = ActiveDocument.Footnotes.Add(Range:=anchor, Reference:=refMark, Text:=noteText)
    SD_FormatAuthorNote fn, noteMode
    SD_TagAuthorNote fn
    SD_ApplyAuthorNote = True
    Exit Function
failed:
    SD_Fail "SD_ApplyAuthorNote failed: " & Err.Description
    SD_ApplyAuthorNote = False
End Function

' Resolve the custom mark for the current insertion: next unused asterisk/dagger, or
' the caller's custom mark.
Private Function SD_ResolveAuthorMark(ByVal noteMode As String, ByVal noteMark As String) As String
    If noteMode = "asterisk" Then
        SD_ResolveAuthorMark = SD_NextAsteriskMark()
    ElseIf noteMode = "dagger" Then
        SD_ResolveAuthorMark = SD_NextDaggerMark()
    Else
        SD_ResolveAuthorMark = Trim$(noteMark)
        If Len(SD_ResolveAuthorMark) = 0 Then SD_ResolveAuthorMark = "*"
    End If
End Function

' First-page author notes usually use a smaller font, no first-line indent, single spacing.
Private Sub SD_FormatAuthorNote(ByVal fn As Footnote, ByVal noteMode As String)
    With fn.Range
        .Font.Size = 9
        .ParagraphFormat.FirstLineIndent = 0
        .ParagraphFormat.LeftIndent = 0
        .ParagraphFormat.SpaceBefore = 0
        .ParagraphFormat.SpaceAfter = 0
        .ParagraphFormat.LineSpacingRule = wdLineSpaceSingle
        .ParagraphFormat.Alignment = wdAlignParagraphJustify
    End With
    If noteMode = "unnumbered" Then
        fn.Reference.Font.Superscript = False
    Else
        fn.Reference.Font.Superscript = True
    End If
End Sub

' Split multi-paragraph note text into trimmed paragraphs, dropping blank lines.
Private Sub SD_SplitParagraphs(ByVal text As String, ByRef paragraphs() As String, ByRef total As Long)
    Dim raw() As String, i As Long, value As String
    raw = Split(text, vbCr)
    total = 0
    ReDim paragraphs(0)
    For i = LBound(raw) To UBound(raw)
        value = Trim$(raw(i))
        If Len(value) > 0 Then
            ReDim Preserve paragraphs(total)
            paragraphs(total) = value
            total = total + 1
        End If
    Next i
End Sub

' Tag an author-note footnote with a hidden bookmark so 'unlink to plain text' can remove
' exactly the notes this add-in inserted, without touching the user's own footnotes.
Private Sub SD_TagAuthorNote(ByVal fn As Footnote)
    Dim n As Long, name As String
    n = 1
    Do While ActiveDocument.Bookmarks.Exists(PREFIX_AUTHOR_NOTE & n)
        n = n + 1
    Loop
    name = PREFIX_AUTHOR_NOTE & n
    On Error Resume Next
    ActiveDocument.Bookmarks.Add Name:=name, Range:=fn.Range
    If Err.Number <> 0 Then
        ' Without the tag "convert to plain text" cannot tell this note apart from a
        ' user footnote, so it would survive as residue. Record it for diagnosis.
        SD_Log "failed to tag author-note footnote: " & Err.Description
        Err.Clear
    End If
    On Error GoTo 0
End Sub

' Remove every author-note footnote tagged by SD_TagAuthorNote.
Private Sub SD_DeleteAuthorNotes(ByVal doc As Document)
    Dim i As Long, fn As Footnote, bm As Bookmark, tagged As Boolean
    For i = doc.Footnotes.Count To 1 Step -1
        Set fn = doc.Footnotes(i)
        tagged = False
        On Error Resume Next
        For Each bm In fn.Range.Bookmarks
            If Left$(bm.Name, Len(PREFIX_AUTHOR_NOTE)) = PREFIX_AUTHOR_NOTE Then
                tagged = True
                Exit For
            End If
        Next bm
        On Error GoTo 0
        If tagged Then
            On Error Resume Next
            fn.Delete
            If Err.Number <> 0 Then
                SD_Log "failed to delete tagged author note footnote " & i & ": " & Err.Description
                Err.Clear
            Else
                SD_Log "removed tagged author note footnote " & i
            End If
            On Error GoTo 0
        End If
    Next i
End Sub

' Next unused asterisk mark: *, **, *** ...
Private Function SD_NextAsteriskMark() As String
    Dim i As Long, ref As String, longest As Long
    For i = 1 To ActiveDocument.Footnotes.Count
        ref = ""
        On Error Resume Next
        ref = ActiveDocument.Footnotes(i).Reference.Text
        On Error GoTo 0
        If Len(ref) > longest And Replace(ref, "*", "") = "" Then longest = Len(ref)
    Next i
    SD_NextAsteriskMark = String(longest + 1, "*")
End Function

' Dagger / double dagger for the first two author notes, then repeat daggers.
Private Function SD_NextDaggerMark() As String
    If Not SD_MarkUsed(ChrW(8224)) Then
        SD_NextDaggerMark = ChrW(8224)
    ElseIf Not SD_MarkUsed(ChrW(8225)) Then
        SD_NextDaggerMark = ChrW(8225)
    Else
        SD_NextDaggerMark = ChrW(8224) & ChrW(8224)
    End If
End Function

Private Function SD_MarkUsed(ByVal mark As String) As Boolean
    Dim i As Long, ref As String
    For i = 1 To ActiveDocument.Footnotes.Count
        ref = ""
        On Error Resume Next
        ref = ActiveDocument.Footnotes(i).Reference.Text
        On Error GoTo 0
        If ref = mark Then
            SD_MarkUsed = True
            Exit Function
        End If
    Next i
End Function

' Ribbon "Insert citation": heavy UI (search / multi-select / style) lives in the
' Studianda Electron window. We create a pending request in Core and poll for the
' result; if the window does not answer we fall back to the old InputBox picker.
Private Sub SD_PickAndInsert()
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If Not SD_EnsureMigrated() Then Exit Sub
    ' A citation whose document was deleted must be fixed before inserting more:
    ' otherwise the next refresh would renumber around it and shift every citation after it.
    If SD_HasCitations() Then
        If Not SD_CheckMissingAnchors(port, token) Then Exit Sub
    End If

    Dim ids() As String, total As Long, styleId As String, noteTarget As String
    noteTarget = SD_NoteTarget()
    Dim previousStyle As String
    previousStyle = SD_StyleId()
    Dim chosenLocale As String
    chosenLocale = SD_Locale()
    Dim previousLocale As String
    previousLocale = chosenLocale
    Dim hadCitationsBefore As Boolean
    hadCitationsBefore = SD_HasCitations()
    Dim autoBib As Boolean
    autoBib = True
    Dim useAbbr As Boolean
    useAbbr = SD_UseJournalAbbr()
    ' 1 = picked in the app window; 0 = user cancelled there; -1 = no app answer.
    Dim outcome As Integer
    outcome = SD_PickInApp(port, token, ids, total, styleId, noteTarget, chosenLocale, autoBib, useAbbr)
    If outcome = 0 Then Exit Sub
    If outcome = -1 Then
        SD_Log "app picker unavailable, falling back to InputBox"
        If Not SD_PickInInputBox(port, token, ids, total) Then Exit Sub
        styleId = ""
    End If

    ' Note styles (CSL class="note") insert the citation into a footnote as content controls.
    Dim effectiveStyle As String
    effectiveStyle = styleId
    If Len(effectiveStyle) = 0 Then effectiveStyle = SD_StyleId()
    If SD_StyleIsNote(port, token, effectiveStyle) Then
        SD_BeginUndo "Studianda: insert citation"
        ' Switching the document to note citations: convert existing in-text ones first.
        If SD_HasBodyCitations() Then
            If Not SD_SwitchFamily(port, token, effectiveStyle, chosenLocale, noteTarget) Then
                SD_EndUndo
                Exit Sub
            End If
        End If
        If Len(styleId) > 0 Then SD_WriteVar VAR_STYLE, styleId
        SD_WriteVar VAR_NOTE_TARGET, noteTarget
        SD_WriteLocale chosenLocale
        SD_WriteVar VAR_AUTO_BIB, IIf(autoBib, "1", "0")
        SD_WriteVar VAR_USE_ABBR, IIf(useAbbr, "1", "0")
        If Not SD_CiteNotes(ids, total, noteTarget, autoBib) Then
            SD_EndUndo
            Exit Sub
        End If
        SD_EndUndo
        SD_Log "inserted " & total & " note citation(s)"
        ' Changing style/language in the picker applies to the whole document.
        If hadCitationsBefore And ((Len(styleId) > 0 And styleId <> previousStyle) Or chosenLocale <> previousLocale) Then
            If SD_RefreshNow() Then
                SD_Log "restyled existing citations"
            Else
                SD_Log "restyle existing citations failed"
            End If
        End If
        Exit Sub
    End If

    ' Check before any document variable is written, so a refusal leaves no state behind.
    If SD_CaretInCitation() Then
        SD_Fail SD_Msg("cite_inside_control")
        Exit Sub
    End If

    SD_BeginUndo "Studianda: insert citation"
    ' Switching the document to in-text citations: convert existing note ones first.
    If SD_HasNoteCitations() Then
        If Not SD_SwitchFamily(port, token, effectiveStyle, chosenLocale, SD_NoteTarget()) Then
            SD_EndUndo
            Exit Sub
        End If
    End If
    If Len(styleId) > 0 Then SD_WriteVar VAR_STYLE, styleId
    SD_WriteLocale chosenLocale
    SD_WriteVar VAR_AUTO_BIB, IIf(autoBib, "1", "0")
    SD_WriteVar VAR_USE_ABBR, IIf(useAbbr, "1", "0")

    If Not SD_CiteMany(ids, total, autoBib) Then
        SD_EndUndo
        Exit Sub
    End If
    SD_EndUndo
    SD_Log "inserted " & total & " citation(s)"
    ' Changing style/language in the picker applies to the whole document.
    If hadCitationsBefore And ((Len(styleId) > 0 And styleId <> previousStyle) Or chosenLocale <> previousLocale) Then
        If SD_RefreshNow() Then
            SD_Log "restyled existing citations"
        Else
            SD_Log "restyle existing citations failed"
        End If
    End If
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_PickAndInsert failed: " & Err.Description
End Sub

Private Function SD_PickInApp(ByVal port As Long, ByVal token As String, ByRef ids() As String, ByRef total As Long, ByRef styleId As String, ByRef noteTarget As String, ByRef locale As String, ByRef autoBib As Boolean, ByRef useAbbr As Boolean) As Integer
    total = 0
    styleId = ""
    autoBib = True
    SD_ClearPickLocators
    Dim body As String
    body = "{""kind"":""citation"",""styleId"":""" & SD_StyleId() & """"
    If Len(locale) > 0 Then body = body & ",""locale"":""" & locale & """"
    If SD_StyleIsNote(port, token, SD_StyleId()) Then body = body & ",""noteStyle"":true"
    If SD_HasCitations() Then body = body & ",""hasCitations"":true"
    If noteTarget = "endnote" Then body = body & ",""noteTarget"":""endnote"""
    If SD_AutoBibliography() Then body = body & ",""autoBibliography"":true" Else body = body & ",""autoBibliography"":false"
    If useAbbr Then body = body & ",""useJournalAbbreviations"":true" Else body = body & ",""useJournalAbbreviations"":false"
    body = body & "}"
    Dim resp As String
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "picker request failed: " & SD_LastError
        SD_PickInApp = -1
        Exit Function
    End If
    Dim requestId As String
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then
        SD_Log "picker response missing id"
        SD_PickInApp = -1
        Exit Function
    End If
    SD_Log "picker request " & requestId

    Application.StatusBar = SD_Msg("pick_documents")
    Dim elapsedMs As Long, raw As String, status As String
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
            SD_Log "picker request disappeared (core restarted?)"
            SD_PickInApp = -1
            Exit Function
        End If
        If Len(raw) > 0 Then
            status = SD_JsonString(raw, "status")
            If status = "accepted" Then
                If SD_ParseStringArray(raw, "documentIds", ids, total) Then
                    styleId = SD_JsonString(raw, "acceptedStyleId")
                    locale = SD_JsonString(raw, "acceptedLocale")
                    autoBib = SD_JsonBool(raw, "acceptedAutoBibliography", True)
                    useAbbr = SD_JsonBool(raw, "acceptedUseJournalAbbreviations", False)
                    Dim acceptedTarget As String
                    acceptedTarget = SD_JsonString(raw, "acceptedNoteTarget")
                    If acceptedTarget = "endnote" Or acceptedTarget = "footnote" Then noteTarget = acceptedTarget
                    ' Per-item citation locators (acceptedItems) are optional: old app
                    ' responses only carry documentIds and still insert without a locator.
                    Dim locIds() As String, locLabels() As String, locValues() As String, locTotal As Long, li As Long
                    If SD_ParseAcceptedItems(raw, locIds, locLabels, locValues, locTotal) Then
                        For li = 0 To locTotal - 1
                            SD_AddPickLocator locIds(li), locLabels(li), locValues(li)
                        Next li
                    End If
                    SD_Log "picker accepted " & total & " document(s)"
                    SD_PickInApp = 1
                Else
                    SD_Log "picker accepted but documentIds missing"
                    SD_PickInApp = -1
                End If
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_Log "picker cancelled by user"
                Application.StatusBar = False
                SD_PickInApp = 0
                Exit Function
            ElseIf status = "expired" Then
                SD_Log "picker request expired"
                Application.StatusBar = False
                SD_PickInApp = -1
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "picker timed out"
    SD_PickInApp = -1
End Function

Private Function SD_PickInInputBox(ByVal port As Long, ByVal token As String, ByRef ids() As String, ByRef total As Long) As Boolean
    Dim resp As String
    resp = SD_Http(port, token, "GET", "/api/v1/documents", "")
    If Len(resp) = 0 Then
        SD_Fail "Failed to read library from Studianda (HTTP " & SD_LastHttpStatus & ")."
        Exit Function
    End If
    Dim labels() As String
    SD_ParseDocuments resp, ids, labels, total
    If total = 0 Then
        SD_Info SD_Msg("no_documents")
        Exit Function
    End If
    Dim list As String, i As Long
    For i = 0 To total - 1
        list = list & (i + 1) & ") " & labels(i) & vbCrLf
    Next i
    Dim pick As String
    pick = InputBox("Pick a document number:" & vbCrLf & vbCrLf & list, "Studianda - Insert citation")
    If Len(Trim$(pick)) = 0 Then Exit Function
    Dim idx As Long
    idx = CLng(Val(pick)) - 1
    If idx < 0 Or idx >= total Then
        SD_Fail "Invalid number."
        Exit Function
    End If
    Dim chosen As String
    chosen = ids(idx)
    ReDim ids(0)
    ids(0) = chosen
    total = 1
    SD_PickInInputBox = True
End Function

' Parse a JSON string array like "documentIds":["a","b"].
Public Function SD_ParseStringArray(ByVal json As String, ByVal key As String, ByRef values() As String, ByRef total As Long) As Boolean
    total = 0
    Dim needle As String, p As Long, ch As String, raw As String
    needle = """" & key & """:["
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    p = p + Len(needle)
    Do While p <= Len(json)
        ch = Mid$(json, p, 1)
        If ch = "]" Then Exit Do
        If ch = """" Then
            p = p + 1
            raw = ""
            Do While p <= Len(json)
                ch = Mid$(json, p, 1)
                If ch = "\" Then
                    raw = raw & ch & Mid$(json, p + 1, 1)
                    p = p + 2
                ElseIf ch = """" Then
                    p = p + 1
                    Exit Do
                Else
                    raw = raw & ch
                    p = p + 1
                End If
            Loop
            ReDim Preserve values(total)
            values(total) = SD_Unescape(raw)
            total = total + 1
        Else
            p = p + 1
        End If
    Loop
    SD_ParseStringArray = (total > 0)
End Function

' Parse an array of objects from acceptedItems, e.g.
'   "acceptedItems":[{"documentId":"id-a","locator":{"label":"page","value":"45-46"}},...]
' Returns documentId + locator label/value per entry (label defaults to "page").
' Objects without a locator still return their id with an empty value.
Private Function SD_ParseAcceptedItems(ByVal json As String, ByRef ids() As String, ByRef labels() As String, ByRef values() As String, ByRef total As Long) As Boolean
    total = 0
    Dim needle As String, p As Long, ch As String
    Dim depth As Long, objStart As Long, inString As Boolean, escaped As Boolean
    needle = """acceptedItems"":["
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    p = p + Len(needle)
    Do While p <= Len(json) And total < MAX_PICK_LOCATORS
        ch = Mid$(json, p, 1)
        If inString Then
            If escaped Then
                escaped = False
            ElseIf ch = "\" Then
                escaped = True
            ElseIf ch = """" Then
                inString = False
            End If
        ElseIf ch = """" Then
            inString = True
        ElseIf ch = "{" Then
            If depth = 0 Then objStart = p
            depth = depth + 1
        ElseIf ch = "}" Then
            If depth > 0 Then depth = depth - 1
            If depth = 0 Then
                Dim obj As String, docId As String, label As String, val As String
                obj = Mid$(json, objStart, p - objStart + 1)
                docId = SD_JsonString(obj, "documentId")
                If Len(docId) > 0 Then
                    label = SD_JsonString(obj, "label")
                    If Len(label) = 0 Then label = "page"
                    val = SD_JsonString(obj, "value")
                    ReDim Preserve ids(total)
                    ReDim Preserve labels(total)
                    ReDim Preserve values(total)
                    ids(total) = docId
                    labels(total) = label
                    values(total) = val
                    total = total + 1
                End If
            End If
        ElseIf ch = "]" And depth = 0 Then
            Exit Do
        End If
        p = p + 1
    Loop
    SD_ParseAcceptedItems = (total > 0)
End Function

' ---------- Content-control anchors ----------
'
' Every citation is one inline rich-text content control whose Tag carries the document
' id: "SDCITE|<id>" in the main story, "SDNOTE|<id>" inside a footnote or endnote.
' Content controls (and their Tags) survive copy/paste - even into another document - so
' copied citations keep resolving and no document variables are needed. 0.1.22 and older
' used hidden bookmarks plus SD_CITE_IDS; SD_EnsureMigrated() wraps those into controls.

Private Function SD_TagValue(ByVal cc As Object, ByVal prefix As String) As String
    Dim tag As String
    On Error Resume Next
    tag = cc.Tag
    On Error GoTo 0
    If Left$(tag, Len(prefix)) = prefix Then SD_TagValue = Mid$(tag, Len(prefix) + 1)
End Function

Private Function SD_IsTaggedControl(ByVal cc As Object, ByVal prefix As String) As Boolean
    SD_IsTaggedControl = (Len(SD_TagValue(cc, prefix)) > 0)
End Function

' Inline citation controls in the main story, in document order.
Private Function SD_BodyAnchors(ByRef controls() As Object, ByRef ids() As String, ByRef total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim cc As Object
    Dim i As Long, j As Long, tmpPos As Long, tmpId As String
    Dim pos() As Long
    Dim tmpCtl As Object
    total = 0
    On Error Resume Next
    For Each cc In doc.ContentControls
        If SD_IsTaggedControl(cc, TAG_CITE) Then
            ReDim Preserve controls(total)
            ReDim Preserve ids(total)
            ReDim Preserve pos(total)
            Set controls(total) = cc
            ids(total) = SD_TagValue(cc, TAG_CITE)
            pos(total) = cc.Range.Start
            total = total + 1
        End If
    Next cc
    On Error GoTo 0
    If total < 2 Then
        SD_BodyAnchors = (total = 1)
        Exit Function
    End If
    ' The collection is normally in document order; sort anyway (duplicated/moved controls).
    For i = 1 To total - 1
        tmpPos = pos(i)
        tmpId = ids(i)
        Set tmpCtl = controls(i)
        j = i - 1
        Do While j >= 0
            If pos(j) <= tmpPos Then Exit Do
            pos(j + 1) = pos(j)
            ids(j + 1) = ids(j)
            Set controls(j + 1) = controls(j)
            j = j - 1
        Loop
        pos(j + 1) = tmpPos
        ids(j + 1) = tmpId
        Set controls(j + 1) = tmpCtl
    Next i
    SD_BodyAnchors = True
End Function

Private Function SD_CountBodyAnchors() As Long
    Dim controls() As Object, ids() As String, total As Long
    SD_BodyAnchors controls, ids, total
    SD_CountBodyAnchors = total
End Function

' Citation controls inside footnotes/endnotes, in Word's note order.
Private Function SD_NoteAnchors(ByRef controls() As Object, ByRef ids() As String, ByRef total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim noteItem As Object
    total = 0
    On Error Resume Next
    For Each noteItem In doc.Footnotes
        SD_CollectTaggedControls noteItem.Range, TAG_NOTE, controls, ids, total
    Next noteItem
    For Each noteItem In doc.Endnotes
        SD_CollectTaggedControls noteItem.Range, TAG_NOTE, controls, ids, total
    Next noteItem
    On Error GoTo 0
    SD_NoteAnchors = (total > 0)
End Function

Private Sub SD_CollectTaggedControls(ByVal r As Range, ByVal prefix As String, ByRef controls() As Object, ByRef ids() As String, ByRef total As Long)
    Dim cc As Object, value As String
    On Error Resume Next
    For Each cc In r.ContentControls
        value = SD_TagValue(cc, prefix)
        If Len(value) > 0 Then
            ReDim Preserve controls(total)
            ReDim Preserve ids(total)
            Set controls(total) = cc
            ids(total) = value
            total = total + 1
        End If
    Next cc
    On Error GoTo 0
End Sub

' Unique document ids, keeping the first occurrence order.
Private Function SD_UniqueIds(ByRef allIds() As String, ByVal allTotal As Long, ByRef ids() As String, ByRef total As Long) As Boolean
    Dim i As Long, k As Long, found As Boolean
    total = 0
    For i = 0 To allTotal - 1
        found = False
        For k = 0 To total - 1
            If ids(k) = allIds(i) Then found = True: Exit For
        Next k
        If Not found Then
            ReDim Preserve ids(total)
            ids(total) = allIds(i)
            total = total + 1
        End If
    Next i
    SD_UniqueIds = (total > 0)
End Function

' Replace one citation control's content with rendered CSL HTML, keeping rich text.
' Formats only sub-ranges created from the control's own range, which keeps the ranges
' inside the right story (footnote/endnote positions are not main-story positions).
Private Sub SD_WriteControlHtml(ByVal cc As Object, ByVal html As String, ByVal defaultSuper As Boolean)
    On Error GoTo failed
    Dim pieces() As String, sups() As Boolean, itals() As Boolean, bolds() As Boolean
    Dim total As Long, plain As String, i As Long, off As Long, base As Long
    Dim piece As Range
    SD_ParseHtmlSegments html, pieces, sups, itals, bolds, total
    For i = 0 To total - 1
        plain = plain & pieces(i)
    Next i
    If Len(plain) = 0 Then Exit Sub
    cc.Range.Text = plain
    cc.Range.Font.Superscript = False
    cc.Range.Font.Italic = False
    cc.Range.Font.Bold = False
    base = cc.Range.Start
    off = 0
    For i = 0 To total - 1
        If Len(pieces(i)) > 0 Then
            Set piece = cc.Range.Duplicate
            piece.SetRange base + off, base + off + Len(pieces(i))
            piece.Font.Superscript = ((defaultSuper Or sups(i)) And Not SD_SuppressSuperscript)
            piece.Font.Italic = itals(i)
            piece.Font.Bold = bolds(i)
            off = off + Len(pieces(i))
        End If
    Next i
    Exit Sub
failed:
    SD_Log "failed to rewrite citation control: " & Err.Description
End Sub

' Split CSL HTML into plain-text pieces with their run formatting.
Private Sub SD_ParseHtmlSegments(ByVal html As String, ByRef pieces() As String, ByRef sups() As Boolean, ByRef itals() As Boolean, ByRef bolds() As Boolean, ByRef total As Long)
    Dim i As Long, lt As Long, tagEnd As Long, tag As String, text As String
    Dim sup As Boolean, ital As Boolean, bold As Boolean
    total = 0
    i = 1
    Do While i <= Len(html)
        lt = InStr(i, html, "<")
        If lt = 0 Then
            text = Mid$(html, i)
            SD_AddHtmlSegment pieces, sups, itals, bolds, total, text, sup, ital, bold
            Exit Do
        End If
        If lt > i Then
            text = Mid$(html, i, lt - i)
            SD_AddHtmlSegment pieces, sups, itals, bolds, total, text, sup, ital, bold
        End If
        tagEnd = InStr(lt, html, ">")
        If tagEnd = 0 Then Exit Do
        tag = LCase$(Mid$(html, lt + 1, tagEnd - lt - 1))
        Select Case tag
            Case "sup"
                sup = True
            Case "/sup"
                sup = False
            Case "i", "em"
                ital = True
            Case "/i", "/em"
                ital = False
            Case "b", "strong"
                bold = True
            Case "/b", "/strong"
                bold = False
        End Select
        i = tagEnd + 1
    Loop
End Sub

Private Sub SD_AddHtmlSegment(ByRef pieces() As String, ByRef sups() As Boolean, ByRef itals() As Boolean, ByRef bolds() As Boolean, ByRef total As Long, ByVal text As String, ByVal sup As Boolean, ByVal ital As Boolean, ByVal bold As Boolean)
    If Len(text) = 0 Then Exit Sub
    ReDim Preserve pieces(total)
    ReDim Preserve sups(total)
    ReDim Preserve itals(total)
    ReDim Preserve bolds(total)
    pieces(total) = SD_DecodeHtmlText(text)
    sups(total) = sup
    itals(total) = ital
    bolds(total) = bold
    total = total + 1
End Sub

' Write one body citation at the cursor and wrap it in a control tagged with the id.
Private Function SD_InsertBodyAnchor(ByVal docId As String, ByVal label As String, ByVal superscript As Boolean) As Boolean
    On Error GoTo failed
    Dim doc As Document
    Set doc = ActiveDocument
    Dim sel As Selection
    Set sel = Selection
    ' Never write inside an existing citation control: Word would nest controls.
    If sel.Range.ContentControls.Count > 0 Then
        SD_Fail SD_Msg("cite_inside_control")
        Exit Function
    End If
    Dim startPos As Long
    startPos = sel.Start
    SD_SuppressSuperscript = (SD_CiteFormat() = "normal")
    SD_TypeHtml sel, label, superscript
    SD_SuppressSuperscript = False
    sel.Font.Superscript = False
    sel.Font.Italic = False
    sel.Font.Bold = False
    If sel.Start <= startPos Then Exit Function
    Dim r As Range, cc As Object
    Set r = doc.Range(startPos, sel.Start)
    If r.ContentControls.Count > 0 Then
        r.Delete
        SD_Fail SD_Msg("cite_inside_control")
        Exit Function
    End If
    Set cc = doc.ContentControls.Add(0, r)
    If cc Is Nothing Then Exit Function
    cc.Tag = TAG_CITE & docId
    SD_InsertBodyAnchor = True
    Exit Function
failed:
    SD_SuppressSuperscript = False
    SD_Log "failed to insert citation control: " & Err.Description
End Function

' Append one note citation to the end of a footnote/endnote, wrapped in a tagged control.
' ---------- Citation clusters ----------
'
' One Word content control represents one citation cluster; its Tag value is a comma
' separated list of document ids ("SDCITE|id-a,id-b"). A cluster rendered by citeproc is a
' single string ("(A, 2020; B, 2021)" / "[1,2]" / a footnote with both notes), so a cluster
' keeps its punctuation/ibid semantics inside one control.
' Per-item citation locators are persisted in the same Tag value after a "|":
'   "SDCITE|id-a,id-b|1:page:45-46"
' Each locator entry is "<zero-based index in ids>:<label>:<escaped value>" joined by ",";
' %, |, : and , inside label/value are escaped as %25 %7C %3A %2C. Old tags have no "|".

Private Sub SD_IdsOfAnchor(ByVal tagValue As String, ByRef ids() As String, ByRef total As Long)
    total = 0
    If Len(tagValue) = 0 Then Exit Sub
    Dim parts() As String, i As Long
    parts = Split(SD_AnchorIdsPart(tagValue), ",")
    For i = 0 To UBound(parts)
        If Len(Trim$(parts(i))) > 0 Then
            ReDim Preserve ids(total)
            ids(total) = Trim$(parts(i))
            total = total + 1
        End If
    Next i
End Sub

' ids part of an anchor Tag value (everything before the optional "|locators" suffix).
Private Function SD_AnchorIdsPart(ByVal tagValue As String) As String
    Dim p As Long
    p = InStr(tagValue, "|")
    If p > 0 Then
        SD_AnchorIdsPart = Left$(tagValue, p - 1)
    Else
        SD_AnchorIdsPart = tagValue
    End If
End Function

' Read the locator of one item (zero-based position in the anchor's id list) from a Tag value.
Private Function SD_AnchorLocatorOf(ByVal tagValue As String, ByVal itemIndex As Long, ByRef label As String, ByRef value As String) As Boolean
    Dim p As Long, locPart As String, entries() As String, parts() As String, i As Long
    label = ""
    value = ""
    p = InStr(tagValue, "|")
    If p = 0 Then Exit Function
    locPart = Mid$(tagValue, p + 1)
    If Len(locPart) = 0 Then Exit Function
    entries = Split(locPart, ",")
    For i = 0 To UBound(entries)
        parts = Split(entries(i), ":")
        If UBound(parts) >= 2 Then
            If CLng(Val(parts(0))) = itemIndex Then
                label = SD_UnescapeTagPart(parts(1))
                value = SD_UnescapeTagPart(parts(2))
                If Len(label) = 0 Then label = "page"
                SD_AnchorLocatorOf = (Len(value) > 0)
                Exit Function
            End If
        End If
    Next i
End Function

' Escape the few delimiters used by the Tag locator suffix (keeps non-ASCII page text intact).
Private Function SD_EscapeTagPart(ByVal value As String) As String
    Dim i As Long, ch As String, out As String
    For i = 1 To Len(value)
        ch = Mid$(value, i, 1)
        If ch = "%" Then
            out = out & "%25"
        ElseIf ch = "|" Then
            out = out & "%7C"
        ElseIf ch = ":" Then
            out = out & "%3A"
        ElseIf ch = "," Then
            out = out & "%2C"
        Else
            out = out & ch
        End If
    Next i
    SD_EscapeTagPart = out
End Function

Private Function SD_UnescapeTagPart(ByVal value As String) As String
    Dim i As Long, ch As String, out As String, code As String, decoded As String
    i = 1
    Do While i <= Len(value)
        ch = Mid$(value, i, 1)
        decoded = ""
        If ch = "%" And i + 2 <= Len(value) Then
            code = UCase$(Mid$(value, i + 1, 2))
            If code = "25" Then decoded = "%"
            If code = "7C" Then decoded = "|"
            If code = "3A" Then decoded = ":"
            If code = "2C" Then decoded = ","
        End If
        If Len(decoded) > 0 Then
            out = out & decoded
            i = i + 3
        Else
            out = out & ch
            i = i + 1
        End If
    Loop
    SD_UnescapeTagPart = out
End Function

Private Sub SD_ClearPickLocators()
    SD_PickLocTotal = 0
    Erase SD_PickLocIds
    Erase SD_PickLocLabels
    Erase SD_PickLocValues
End Sub

Private Sub SD_AddPickLocator(ByVal documentId As String, ByVal label As String, ByVal value As String)
    If Len(documentId) = 0 Or Len(value) = 0 Then Exit Sub
    If SD_PickLocTotal >= MAX_PICK_LOCATORS Then Exit Sub
    ReDim Preserve SD_PickLocIds(SD_PickLocTotal)
    ReDim Preserve SD_PickLocLabels(SD_PickLocTotal)
    ReDim Preserve SD_PickLocValues(SD_PickLocTotal)
    SD_PickLocIds(SD_PickLocTotal) = documentId
    If Len(label) = 0 Then label = "page"
    SD_PickLocLabels(SD_PickLocTotal) = label
    SD_PickLocValues(SD_PickLocTotal) = value
    SD_PickLocTotal = SD_PickLocTotal + 1
End Sub

Private Function SD_PickLocatorOf(ByVal documentId As String, ByRef label As String, ByRef value As String) As Boolean
    Dim i As Long
    label = ""
    value = ""
    For i = 0 To SD_PickLocTotal - 1
        If SD_PickLocIds(i) = documentId Then
            label = SD_PickLocLabels(i)
            value = SD_PickLocValues(i)
            SD_PickLocatorOf = (Len(value) > 0)
            Exit Function
        End If
    Next i
End Function

Private Function SD_JoinIds(ByRef ids() As String, ByVal total As Long) As String
    Dim i As Long, out As String, loc As String, label As String, value As String
    For i = 0 To total - 1
        If Len(out) > 0 Then out = out & ","
        out = out & ids(i)
    Next i
    ' Bake the picker's per-item locators into the new anchor Tag so later refreshes
    ' (/citations/render-clusters calls) keep the page numbers. One-shot: clear afterwards.
    For i = 0 To total - 1
        If SD_PickLocatorOf(ids(i), label, value) Then
            If Len(loc) > 0 Then loc = loc & ","
            If Len(label) = 0 Then label = "page"
            loc = loc & CStr(i) & ":" & SD_EscapeTagPart(label) & ":" & SD_EscapeTagPart(value)
        End If
    Next i
    If Len(loc) > 0 Then out = out & "|" & loc
    SD_JoinIds = out
    SD_ClearPickLocators
End Function

'
' ---------- Add / change citation locator for existing citations (v0.1.54) ----------
'
' Older citations (before v0.1.50) may have no page numbers. Re-inserting them is
' expensive, so this macro lets the user put the cursor inside an existing
' Studianda citation, enter a page number, and writes it into the citation
' content control's Tag; then it reuses the normal "refresh citations" flow.
' When a cluster contains several documents, the user first picks the item index.
' Leaving the value empty (and confirming) clears that item's locator.

Public Sub SD_SetCitationLocator(control As IRibbonControl)
    SD_SetCitationLocatorNow
End Sub

' Automation hook (scripts / E2E; no IRibbonControl argument).
Public Sub SD_SetCitationLocatorFromScript()
    SD_SetCitationLocatorNow
End Sub

Private Function SD_SelectedCitationControl() As Object
    Dim cc As Object
    On Error Resume Next
    Set cc = Nothing
    If Selection.Range.ContentControls.Count > 0 Then
        Set cc = Selection.Range.ContentControls(1)
    End If
    If cc Is Nothing Then
        Set cc = Selection.ParentContentControl
    End If
    On Error GoTo 0
    Set SD_SelectedCitationControl = cc
End Function

' Replace / append one item's locator, keeping the other items' locators.
Private Function SD_TagWithLocator(ByVal body As String, ByVal itemIndex As Long, ByVal label As String, ByVal value As String) As String
    Dim idsPart As String, locPart As String, entries() As String, parts() As String, kept As String, i As Long
    idsPart = SD_AnchorIdsPart(body)
    If InStr(body, "|") > 0 Then locPart = Mid$(body, InStr(body, "|") + 1)
    If Len(locPart) > 0 Then
        entries = Split(locPart, ",")
        For i = 0 To UBound(entries)
            parts = Split(entries(i), ":")
            If UBound(parts) >= 2 Then
                If CLng(Val(parts(0))) <> itemIndex Then
                    If Len(kept) > 0 Then kept = kept & ","
                    kept = kept & entries(i)
                End If
            End If
        Next i
    End If
    If Len(value) > 0 Then
        If Len(kept) > 0 Then kept = kept & ","
        If Len(label) = 0 Then label = "page"
        kept = kept & CStr(itemIndex) & ":" & SD_EscapeTagPart(label) & ":" & SD_EscapeTagPart(value)
    End If
    If Len(kept) > 0 Then
        SD_TagWithLocator = idsPart & "|" & kept
    Else
        SD_TagWithLocator = idsPart
    End If
End Function

Private Sub SD_SetCitationLocatorNow()
    On Error GoTo failed
    Dim cc As Object, prefix As String, body As String
    If Not SD_SelectedCitationTag(cc, prefix, body) Then Exit Sub
    Dim ids() As String, total As Long, idx As Long, answer As String
    SD_IdsOfAnchor body, ids, total
    If total = 0 Then
        SD_Fail "This citation has no document id, so no locator can be added."
        Exit Sub
    End If
    idx = 0
    If total > 1 Then
        answer = InputBox("This citation contains " & total & " documents. Which one (1-" & total & ")?", "Citation locator", "1")
        If Len(Trim$(answer)) = 0 Then Exit Sub
        idx = CLng(Val(answer)) - 1
        If idx < 0 Or idx >= total Then
            SD_Fail "Index out of range (1-" & total & ")."
            Exit Sub
        End If
    End If
    Dim oldLabel As String, oldValue As String
    SD_AnchorLocatorOf body, idx, oldLabel, oldValue
    answer = InputBox("Page / locator for item " & (idx + 1) & " (e.g. 45-46). Empty + OK clears it:", "Citation locator", oldValue)
    If Len(Trim$(answer)) = 0 And Len(oldValue) > 0 Then
        If MsgBox("Clear the existing locator '" & oldValue & "'?", vbYesNo + vbQuestion, "Citation locator") <> vbYes Then Exit Sub
    End If
    If SD_ApplyCitationLocator(cc, prefix, body, idx, "page", Trim$(answer), True) Then
        If Len(Trim$(answer)) > 0 Then
            SD_Info "Citation locator added and citations refreshed."
        Else
            SD_Info "Citation locator cleared and citations refreshed."
        End If
    End If
    Exit Sub
failed:
    SD_Fail "Add citation locator failed: " & Err.Description
End Sub

' Validate the selected content control and split its Tag value into the prefix
' ("SDCITE|" / "SDNOTE|") and the body (ids plus the optional locator suffix).
' Shared by the ribbon macro and the scripted entry so both accept the same controls.
Private Function SD_SelectedCitationTag(ByRef cc As Object, ByRef prefix As String, ByRef body As String) As Boolean
    Dim tagValue As String
    On Error GoTo failed
    prefix = ""
    body = ""
    Set cc = SD_SelectedCitationControl()
    If cc Is Nothing Then
        SD_Fail "Put the cursor inside a Studianda citation first, then run 'Add citation locator'."
        Exit Function
    End If
    tagValue = cc.Tag
    If Left$(tagValue, Len(TAG_CITE)) = TAG_CITE Then
        prefix = TAG_CITE
    ElseIf Left$(tagValue, Len(TAG_NOTE)) = TAG_NOTE Then
        prefix = TAG_NOTE
    Else
        SD_Fail "The current content control is not a Studianda citation (tag prefix mismatch)."
        Exit Function
    End If
    body = Mid$(tagValue, Len(prefix) + 1)
    SD_SelectedCitationTag = True
    Exit Function
failed:
    SD_Fail "Add citation locator failed: " & Err.Description
End Function

' Persist one item's locator into the control Tag and optionally refresh the document.
' An empty value clears that item's locator. The caller owns all UI (prompts/messages),
' so this stays usable from automation. Returns False when the Tag write or the
' requested refresh failed; the Tag write may already have happened in the latter case.
Private Function SD_ApplyCitationLocator(ByRef cc As Object, ByVal prefix As String, ByVal body As String, ByVal itemIndex As Long, ByVal label As String, ByVal value As String, ByVal refresh As Boolean) As Boolean
    On Error GoTo failed
    If Len(label) = 0 Then label = "page"
    value = Trim$(value)
    cc.Tag = prefix & SD_TagWithLocator(body, itemIndex, label, value)
    If Len(value) > 0 Then
        SD_Log "locator: item " & CStr(itemIndex) & " = " & value
    Else
        SD_Log "locator: item " & CStr(itemIndex) & " cleared"
    End If
    SD_ApplyCitationLocator = True
    If refresh Then
        If Not SD_RefreshNowCore(False) Then
            SD_Log "locator: refresh failed for item " & CStr(itemIndex)
            SD_ApplyCitationLocator = False
        End If
    End If
    Exit Function
failed:
    SD_Fail "Add citation locator failed: " & Err.Description
    SD_ApplyCitationLocator = False
End Function

' Automation entry (scripts / E2E; no IRibbonControl argument, no input boxes).
' Sets (or clears, when locator is empty) the page locator of item itemIndex on the
' Studianda citation content control that is currently selected in the active
' document. itemIndex is zero-based and matches the Tag format
' "SDCITE|id1,id2|1:page:45-46".
' refresh = False only rewrites the Tag (no network); refresh = True also runs the
' normal "update citations" flow. SD_Silent is forced while this runs so a failure
' never pops a MsgBox and blocks unattended Word automation. Returns False on any
' failure (bad selection, non-citation control, no ids, index out of range, refresh
' failure) and always writes the reason to SD_Log / SD_LastError.
Public Function SD_SetCitationLocatorForTest(ByVal locator As String, ByVal itemIndex As Long, ByVal refresh As Boolean) As Boolean
    Dim cc As Object, prefix As String, body As String
    Dim ids() As String, total As Long
    Dim wasSilent As Boolean, wasAuto As Boolean
    On Error GoTo failed
    SD_SetCitationLocatorForTest = False
    wasSilent = SD_Silent
    wasAuto = gAutoConfirm
    SD_Silent = True
    gAutoConfirm = True
    SD_LastError = ""
    If Not SD_SelectedCitationTag(cc, prefix, body) Then
        SD_LastError = "no Studianda citation control selected"
        SD_Log "locator test: " & SD_LastError
        GoTo cleanup
    End If
    SD_IdsOfAnchor body, ids, total
    If total = 0 Then
        SD_LastError = "citation has no document id"
        SD_Log "locator test: " & SD_LastError
        GoTo cleanup
    End If
    If itemIndex < 0 Or itemIndex >= total Then
        SD_LastError = "item index " & CStr(itemIndex) & " out of range (0-" & CStr(total - 1) & ")"
        SD_Log "locator test: " & SD_LastError
        GoTo cleanup
    End If
    SD_SetCitationLocatorForTest = SD_ApplyCitationLocator(cc, prefix, body, itemIndex, "page", locator, refresh)
    If Not SD_SetCitationLocatorForTest Then SD_LastError = "locator write/refresh failed"
cleanup:
    SD_Silent = wasSilent
    gAutoConfirm = wasAuto
    Exit Function
failed:
    SD_Log "locator test failed: " & Err.Description
    SD_LastError = "locator test failed: " & Err.Description
    SD_SetCitationLocatorForTest = False
    SD_Silent = wasSilent
    gAutoConfirm = wasAuto
End Function

Private Sub SD_AddAnchorIds(ByVal tagValue As String, ByRef ids() As String, ByRef total As Long)
    Dim list() As String, n As Long, i As Long, k As Long, found As Boolean
    SD_IdsOfAnchor tagValue, list, n
    For i = 0 To n - 1
        found = False
        For k = 0 To total - 1
            If ids(k) = list(i) Then found = True: Exit For
        Next k
        If Not found Then
            ReDim Preserve ids(total)
            ids(total) = list(i)
            total = total + 1
        End If
    Next i
End Sub

Private Function SD_AnchorMissing(ByVal tagValue As String) As Boolean
    Dim list() As String, n As Long, i As Long
    SD_IdsOfAnchor tagValue, list, n
    For i = 0 To n - 1
        If SD_IsMissingId(list(i)) Then
            SD_AnchorMissing = True
            Exit Function
        End If
    Next i
End Function

' Render one cluster per anchor. anchors(i) is an anchor Tag value (ids + optional locators).
Private Function SD_RenderClusters(ByVal port As Long, ByVal token As String, ByRef anchors() As String, ByVal anchorTotal As Long, ByVal styleId As String, ByVal locale As String, ByRef labels() As String, ByRef entries() As String, ByRef entryTotal As Long) As Boolean
    Dim i As Long, k As Long, n As Long, body As String, list() As String, locLabel As String, locValue As String
    SD_MissingTotal = 0
    SD_BibTitle = ""
    If Len(styleId) = 0 Then styleId = SD_StyleId()
    ' auto (document setting) means no forced locale: let Core decide per style/item.
    If locale = "auto" Then locale = ""
    body = "{""styleId"":""" & styleId & """"
    If Len(locale) > 0 Then body = body & ",""locale"":""" & locale & """"
    If SD_UseJournalAbbr() Then body = body & ",""useJournalAbbreviations"":true"
    body = body & ",""clusters"":["
    For i = 0 To anchorTotal - 1
        If i > 0 Then body = body & ","
        body = body & "["
        SD_IdsOfAnchor anchors(i), list, n
        For k = 0 To n - 1
            If k > 0 Then body = body & ","
            ' Send {id, locator} for items with a page/locator; plain strings stay compatible.
            If SD_AnchorLocatorOf(anchors(i), k, locLabel, locValue) Then
                body = body & "{""id"":""" & SD_JsonEscape(list(k)) & """,""locator"":{""label"":""" & SD_JsonEscape(locLabel) & """,""value"":""" & SD_JsonEscape(locValue) & """}}"
            Else
                body = body & """" & SD_JsonEscape(list(k)) & """"
            End If
        Next k
        body = body & "]"
    Next i
    body = body & "]}"
    Dim resp As String
    resp = SD_Http(port, token, "POST", "/api/v1/citations/render-clusters", body)
    If Len(resp) = 0 Then
        SD_LastError = "cluster render returned nothing (HTTP " & SD_LastHttpStatus & ")"
        Exit Function
    End If
    SD_ParseClusterRender resp, labels, anchorTotal, entries, entryTotal
    SD_ParseStringArray resp, "missingDocumentIds", SD_MissingIds, SD_MissingTotal
    SD_BibTitle = SD_JsonString(resp, "bibliographyTitle")
    If Len(SD_BibTitle) = 0 Then SD_BibTitle = SD_Msg("bibliography_heading")
    SD_RenderClusters = True
End Function

Private Sub SD_ParseClusterRender(ByVal json As String, ByRef labels() As String, ByVal expected As Long, ByRef entries() As String, ByRef entryTotal As Long)
    Dim needle As String, pos As Long, p As Long, raw As String, ch As String, n As Long
    needle = """citationHtml"":"""
    If expected > 0 Then ReDim labels(expected - 1)
    pos = 1
    n = 0
    Do While n < expected
        p = InStr(pos, json, needle)
        If p = 0 Then Exit Do
        p = p + Len(needle)
        raw = ""
        Do While p <= Len(json)
            ch = Mid$(json, p, 1)
            If ch = "\" Then
                raw = raw & ch & Mid$(json, p + 1, 1)
                p = p + 2
            ElseIf ch = """" Then
                p = p + 1
                Exit Do
            Else
                raw = raw & ch
                p = p + 1
            End If
        Loop
        labels(n) = SD_NormalizeHtml(SD_Unescape(raw))
        n = n + 1
        pos = p
    Loop
    entryTotal = 0
    Dim bStart As Long
    bStart = InStr(json, """bibliography"":[")
    If bStart > 0 Then
        Dim bIds() As String, bTexts() As String
        SD_ParsePairs Mid$(json, bStart), "html", bIds, bTexts, entryTotal
        If entryTotal > 0 Then
            ReDim entries(entryTotal - 1)
            Dim i As Long
            For i = 0 To entryTotal - 1
                entries(i) = SD_NormalizeHtml(bTexts(i))
            Next i
        End If
    End If
End Sub
Private Function SD_InsertNoteAnchor(ByVal noteItem As Object, ByVal tagValue As String, ByVal label As String) As Boolean
    On Error GoTo failed
    Dim target As Range, written As Range, cc As Object
    Set target = noteItem.Range.Duplicate
    target.Collapse wdCollapseEnd
    Set written = SD_WriteHtmlAtRange(target, label, False)
    If written Is Nothing Then Exit Function
    Set cc = ActiveDocument.ContentControls.Add(0, written)
    If cc Is Nothing Then Exit Function
    cc.Tag = TAG_NOTE & tagValue
    SD_InsertNoteAnchor = True
    Exit Function
failed:
    SD_Log "failed to insert note citation control: " & Err.Description
End Function

Private Sub SD_RewriteBodyAnchors(ByRef controls() As Object, ByVal anchorTotal As Long, ByRef labels() As String, ByVal superscript As Boolean)
    Dim i As Long
    SD_SuppressSuperscript = (SD_CiteFormat() = "normal")
    For i = 0 To anchorTotal - 1
        If Len(labels(i)) > 0 Then SD_WriteControlHtml controls(i), labels(i), superscript
    Next i
    SD_SuppressSuperscript = False
End Sub

Private Sub SD_RewriteNoteAnchors(ByRef controls() As Object, ByVal anchorTotal As Long, ByRef labels() As String)
    Dim i As Long
    SD_SuppressSuperscript = False
    For i = 0 To anchorTotal - 1
        If Len(labels(i)) > 0 Then SD_WriteControlHtml controls(i), labels(i), False
    Next i
End Sub

' ---------- Anchor migration (0.1.22 bookmarks -> content controls) ----------

Private Function SD_CountLegacyNoteControls() As Long
    Dim controls() As Object, ids() As String, total As Long
    SD_NoteControls controls, ids, total
    SD_CountLegacyNoteControls = total
End Function

' Wrap 0.1.22-era SDCITE_<seq> bookmarks into tagged controls.
' Returns the number migrated, or -1 when an anchor has no document id (cannot migrate).
Private Function SD_MigrateBodyAnchors() As Long
    Dim doc As Document
    Set doc = ActiveDocument
    Dim seqs() As Long, seqTotal As Long, i As Long, n As Long
    Dim ids() As String
    SD_MigrateBodyAnchors = 0
    If Not SD_OrderedSeqs(seqs, seqTotal) Then Exit Function
    ReDim ids(seqTotal - 1)
    For i = 0 To seqTotal - 1
        ids(i) = SD_DocIdForSeq(seqs(i))
        If Len(ids(i)) = 0 Then
            SD_MigrateBodyAnchors = -1
            Exit Function
        End If
    Next i
    On Error Resume Next
    ' Reverse document order: wrapping a range shifts every position after it, so
    ' wrapping from the end keeps the ranges still to migrate untouched.
    For i = seqTotal - 1 To 0 Step -1
        Dim name As String, r As Range, cc As Object
        name = PREFIX_CITE & seqs(i)
        If doc.Bookmarks.Exists(name) Then
            Set r = doc.Bookmarks(name).Range.Duplicate
            Set cc = doc.ContentControls.Add(0, r)
            If Err.Number = 0 Then
                cc.Tag = TAG_CITE & ids(i)
                If Err.Number = 0 Then
                    doc.Bookmarks(name).Delete
                    n = n + 1
                End If
            End If
            Err.Clear
        End If
        Set cc = Nothing
    Next i
    If n = seqTotal Then
        doc.Variables(VAR_IDS).Delete
        doc.Variables(VAR_SEQ).Delete
    End If
    Err.Clear
    On Error GoTo 0
    SD_MigrateBodyAnchors = n
End Function

' Wrap 0.1.22-era SDNOTE_<seq> bookmarks (inside footnotes/endnotes) into tagged controls.
Private Function SD_MigrateNoteAnchors() As Long
    Dim doc As Document
    Set doc = ActiveDocument
    Dim seqs() As Long, seqTotal As Long, i As Long, n As Long
    Dim ids() As String
    SD_MigrateNoteAnchors = 0
    If Not SD_NoteSeqs(seqs, seqTotal) Then Exit Function
    ReDim ids(seqTotal - 1)
    For i = 0 To seqTotal - 1
        ids(i) = SD_DocIdForSeq(seqs(i))
        If Len(ids(i)) = 0 Then
            SD_MigrateNoteAnchors = -1
            Exit Function
        End If
    Next i
    On Error Resume Next
    ' Reverse document order (see SD_MigrateBodyAnchors).
    For i = seqTotal - 1 To 0 Step -1
        Dim name As String, r As Range, cc As Object
        name = PREFIX_NOTE & seqs(i)
        If doc.Bookmarks.Exists(name) Then
            Set r = doc.Bookmarks(name).Range.Duplicate
            Set cc = doc.ContentControls.Add(0, r)
            If Err.Number = 0 Then
                cc.Tag = TAG_NOTE & ids(i)
                If Err.Number = 0 Then
                    doc.Bookmarks(name).Delete
                    n = n + 1
                End If
            End If
            Err.Clear
        End If
        Set cc = Nothing
    Next i
    If n = seqTotal Then
        doc.Variables(VAR_IDS).Delete
        doc.Variables(VAR_SEQ).Delete
    End If
    Err.Clear
    On Error GoTo 0
    SD_MigrateNoteAnchors = n
End Function

' Upgrade bookmark/variable anchors to content controls once per document.
' Runs even when some controls already exist, so a partially migrated document (crash in
' the middle of a migration) is completed by the next update instead of being left mixed.
Private Function SD_EnsureMigrated() As Boolean
    SD_EnsureMigrated = True
    Dim migrated As Long
    migrated = SD_MigrateBodyAnchors()
    If migrated < 0 Then
        SD_Fail SD_Msg("legacy_mapping_missing")
        SD_EnsureMigrated = False
        Exit Function
    End If
    If migrated > 0 Then SD_Log "migrated " & migrated & " body anchor(s) to content controls"
    migrated = SD_MigrateNoteAnchors()
    If migrated < 0 Then
        SD_Fail SD_Msg("legacy_mapping_missing")
        SD_EnsureMigrated = False
        Exit Function
    End If
    If migrated > 0 Then SD_Log "migrated " & migrated & " note anchor(s) to content controls"
End Function

' ---------- Dangling citations (document deleted / moved to app trash) ----------

Private Function SD_IsMissingId(ByVal docId As String) As Boolean
    Dim i As Long
    For i = 0 To SD_MissingTotal - 1
        If SD_MissingIds(i) = docId Then
            SD_IsMissingId = True
            Exit Function
        End If
    Next i
End Function

Private Function SD_MissingMessage() As String
    SD_MissingMessage = Replace(SD_Msg("missing_documents"), "{n}", CStr(SD_MissingTotal))
End Function

' Select the first citation whose document is gone, so the user can see what to fix.
Private Sub SD_SelectFirstMissingAnchor()
    On Error Resume Next
    Dim controls() As Object, ids() As String, total As Long, i As Long
    If SD_BodyAnchors(controls, ids, total) Then
        For i = 0 To total - 1
            If SD_AnchorMissing(ids(i)) Then
                controls(i).Range.Select
                Exit Sub
            End If
        Next i
    End If
    If SD_NoteAnchors(controls, ids, total) Then
        For i = 0 To total - 1
            If SD_AnchorMissing(ids(i)) Then
                controls(i).Range.Select
                Exit Sub
            End If
        Next i
    End If
End Sub

' Report the dangling citations from the last render; True means "stop, already reported".
Private Function SD_StopOnMissing() As Boolean
    If SD_MissingTotal < 1 Then Exit Function
    SD_StopOnMissing = True
    SD_SelectFirstMissingAnchor
    SD_Fail SD_MissingMessage()
End Function

' Render the document's own ids once and refuse further edits when one is gone.
' Returns True when it is safe to continue; False after the problem was reported.
Private Function SD_CheckMissingAnchors(ByVal port As Long, ByVal token As String) As Boolean
    SD_CheckMissingAnchors = True
    Dim ids() As String, total As Long
    If Not SD_AllDocIds(ids, total) Then Exit Function
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderAll(port, token, ids, total, labels, entries, entryTotal, SD_StyleId(), SD_Locale()) Then Exit Function
    If SD_StopOnMissing() Then SD_CheckMissingAnchors = False
End Function

' ---------- Citation insert / refresh ----------

' Edit one or more in-text citations at the cursor. All labels are written first (the
' caret advances naturally), then each label range is wrapped in its own control: wrapping
' one label at a time and relying on the caret afterwards makes Word nest the next control
' inside the previous one.
' Insert one citation cluster at the cursor: documents selected in one picker action become
' a single cluster (one control, one citeproc-rendered string). Existing clusters are
' rendered together with it so numeric order / note ibid stay consistent.
Private Function SD_CiteMany(ByRef docIds() As String, ByVal docTotal As Long, ByVal updateBibliography As Boolean) As Boolean
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Function
    End If
    If docTotal < 1 Then Exit Function
    If SD_CaretInCitation() Then
        SD_Fail SD_Msg("cite_inside_control")
        Exit Function
    End If
    Dim superscript As Boolean
    superscript = SD_IsSuperscript(port, token)
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    SD_BodyAnchors controls, anchorIds, anchorTotal
    Dim clusterAnchors() As String
    ReDim clusterAnchors(anchorTotal)
    Dim i As Long
    For i = 0 To anchorTotal - 1
        clusterAnchors(i) = anchorIds(i)
    Next i
    Dim newTag As String
    newTag = SD_JoinIds(docIds, docTotal)
    clusterAnchors(anchorTotal) = newTag
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, clusterAnchors, anchorTotal + 1, SD_StyleId(), SD_Locale(), labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citation." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function
    Dim label As String
    label = labels(anchorTotal)
    If Len(label) = 0 Then
        SD_Fail SD_Msg("doc_missing")
        Exit Function
    End If
    Dim startPos As Long
    startPos = Selection.Start
    SD_SuppressSuperscript = (SD_CiteFormat() = "normal")
    SD_TypeHtml Selection, label, superscript
    SD_SuppressSuperscript = False
    Selection.Font.Superscript = False
    Selection.Font.Italic = False
    Selection.Font.Bold = False
    If Selection.Start <= startPos Then Exit Function
    Dim r As Range, cc As Object
    Set r = ActiveDocument.Range(startPos, Selection.Start)
    Set cc = ActiveDocument.ContentControls.Add(0, r)
    If cc Is Nothing Then Exit Function
    cc.Tag = TAG_CITE & newTag
    If updateBibliography Then SD_RebuildBibliography entries, entryTotal
    SD_Log "cited " & docTotal & " document(s) as one cluster"
    SD_CiteMany = True
End Function

' Whether the caret sits inside (or exactly at the end of) a citation control.
Private Function SD_CaretInCitation() As Boolean
    Dim cc As Object, pos As Long
    pos = Selection.Start
    On Error Resume Next
    For Each cc In ActiveDocument.ContentControls
        If pos > cc.Range.Start And pos <= cc.Range.End Then
            SD_CaretInCitation = True
            Exit Function
        End If
    Next cc
    On Error GoTo 0
End Function

' Insert one citation: kept for the automation hook / legacy file picker.
Private Function SD_Cite(ByVal docId As String, ByVal updateBibliography As Boolean) As Boolean
    Dim ids() As String
    ReDim ids(0)
    ids(0) = docId
    ' Direct/file-picked citations carry no locator; drop any stale picker locators.
    SD_ClearPickLocators
    SD_Cite = SD_CiteMany(ids, 1, updateBibliography)
End Function

' Public entry: renumber by document order and rebuild bibliography (Ribbon + automation).
Public Function SD_RefreshNow() As Boolean
    SD_RefreshNow = SD_RefreshNowCore(True)
End Function

' Ribbon menu: only update citation numbers/labels, leave the bibliography untouched.
Public Sub SD_RefreshOnly(control As IRibbonControl)
    If SD_RefreshNowCore(False) Then SD_Info SD_Msg("citations_updated")
End Sub

' Ribbon menu: update citations and rebuild the bibliography.
Public Sub SD_RefreshFull(control As IRibbonControl)
    If SD_RefreshNowCore(True) Then SD_Info SD_Msg("references_updated")
End Sub

' Automation hooks (same as the menu items).
Public Sub SD_RefreshOnlyFromScript()
    If SD_RefreshNowCore(False) Then SD_Info SD_Msg("citations_updated")
End Sub

Public Sub SD_RefreshFullFromScript()
    If SD_RefreshNowCore(True) Then SD_Info SD_Msg("references_updated")
End Sub

Private Function SD_RefreshNowCore(ByVal updateBibliography As Boolean) As Boolean
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Function
    End If
    If Not SD_EnsureMigrated() Then Exit Function

    ' Note-style document: refresh footnote/endnote clusters, not main-text controls.
    If SD_CountNoteAnchors() > 0 Then
        If Not SD_StyleIsNote(port, token, SD_StyleId()) Then
            SD_Fail SD_Msg("style_mismatch")
            Exit Function
        End If
        SD_RefreshNowCore = SD_RefreshNotes(port, token, updateBibliography)
        Exit Function
    End If

    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    If Not SD_BodyAnchors(controls, anchorIds, anchorTotal) Then
        SD_Info SD_Msg("no_citations")
        Exit Function
    End If
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, anchorIds, anchorTotal, SD_StyleId(), SD_Locale(), labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citations." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function

    SD_BeginUndo "Studianda: refresh citations"
    SD_RewriteBodyAnchors controls, anchorTotal, labels, SD_IsSuperscript(port, token)
    If updateBibliography Then SD_RebuildBibliography entries, entryTotal
    SD_EndUndo
    SD_Log "refreshed " & anchorTotal & " citation cluster(s)"
    SD_RefreshNowCore = True
    Exit Function
failed:
    SD_EndUndo
    SD_Fail "SD_RefreshNow failed: " & Err.Description
    SD_RefreshNowCore = False
End Function

' Rewrite every citation label from the document's anchors.
'
' All anchors are read first and their bookmarks deleted before any text is replaced:
' replacing a label while an adjacent bookmark still exists makes Word merge/extend it
' (a style switch flipped two neighbouring citations into one). Text is then rewritten
' from the last anchor backwards, so earlier positions stay valid, and bookmarks are
' re-added at the end with the new label lengths.
Private Sub SD_RewriteCitations(ByRef seqs() As Long, ByVal seqTotal As Long, ByRef ids() As String, ByRef labels() As String, ByVal total As Long, ByVal superscript As Boolean)
    Dim doc As Document
    Set doc = ActiveDocument
    Dim i As Long, seq As Long, docId As String, label As String
    Dim starts() As Long, ends() As Long, newLens() As Long, deltas() As Long
    Dim seqOf() As Long, target() As String
    ReDim starts(seqTotal - 1)
    ReDim ends(seqTotal - 1)
    ReDim newLens(seqTotal - 1)
    ReDim deltas(seqTotal - 1)
    ReDim seqOf(seqTotal - 1)
    ReDim target(seqTotal - 1)

    For i = 0 To seqTotal - 1
        seq = seqs(i)
        seqOf(i) = seq
        starts(i) = doc.Bookmarks(PREFIX_CITE & seq).Start
        ends(i) = doc.Bookmarks(PREFIX_CITE & seq).End
        newLens(i) = ends(i) - starts(i)
        docId = SD_DocIdForSeq(seq)
        If Len(docId) > 0 Then
            target(i) = SD_LabelForId(ids, labels, total, docId)
        Else
            target(i) = ""
        End If
    Next i

    For i = 0 To seqTotal - 1
        If doc.Bookmarks.Exists(PREFIX_CITE & seqOf(i)) Then doc.Bookmarks(PREFIX_CITE & seqOf(i)).Delete
    Next i

    Dim r As Range
    For i = seqTotal - 1 To 0 Step -1
        deltas(i) = 0
        If Len(target(i)) > 0 Then
            Set r = doc.Range(starts(i), ends(i))
            r.Delete
            newLens(i) = SD_WriteHtmlAt(doc, starts(i), target(i), superscript) - starts(i)
            deltas(i) = newLens(i) - (ends(i) - starts(i))
        End If
    Next i

    ' Re-add anchors with the length changes of all earlier labels applied.
    Dim offset As Long
    offset = 0
    Dim br As Range
    For i = 0 To seqTotal - 1
        Set br = doc.Range(starts(i) + offset, starts(i) + offset + newLens(i))
        doc.Bookmarks.Add Name:=PREFIX_CITE & seqOf(i), Range:=br
        offset = offset + deltas(i)
    Next i
End Sub

' ---------- Rich text: CSL HTML -> Word runs ----------
'
' citeproc returns citation/bibliography HTML with <sup>/<i>/<b> tags. Write them as
' runs instead of formatting the whole string, so per-segment styling survives.

Private Function SD_DecodeHtmlText(ByVal text As String) As String
    text = Replace(text, "&amp;", "&")
    text = Replace(text, "&lt;", "<")
    text = Replace(text, "&gt;", ">")
    text = Replace(text, "&quot;", """")
    text = Replace(text, "&#39;", "'")
    text = Replace(text, "&nbsp;", " ")
    SD_DecodeHtmlText = text
End Function

Private Function SD_HtmlPlain(ByVal html As String) As String
    Dim result As String, pos As Long, tagStart As Long, tagEnd As Long
    pos = 1
    Do While pos <= Len(html)
        tagStart = InStr(pos, html, "<")
        If tagStart = 0 Then
            result = result & Mid$(html, pos)
            Exit Do
        End If
        If tagStart > pos Then result = result & Mid$(html, pos, tagStart - pos)
        tagEnd = InStr(tagStart, html, ">")
        If tagEnd = 0 Then Exit Do
        pos = tagEnd + 1
    Loop
    result = Replace(result, "&amp;", "&")
    result = Replace(result, "&lt;", "<")
    result = Replace(result, "&gt;", ">")
    result = Replace(result, "&quot;", """")
    result = Replace(result, "&#39;", "'")
    result = Replace(result, "&nbsp;", " ")
    SD_HtmlPlain = result
End Function

Private Sub SD_WriteHtmlText(ByVal target As Range, ByVal text As String, ByVal sup As Boolean, ByVal ital As Boolean, ByVal bold As Boolean, ByVal defaultSuper As Boolean)
    If Len(text) = 0 Then Exit Sub
    text = Replace(text, "&amp;", "&")
    text = Replace(text, "&lt;", "<")
    text = Replace(text, "&gt;", ">")
    text = Replace(text, "&quot;", """")
    text = Replace(text, "&#39;", "'")
    text = Replace(text, "&nbsp;", " ")
    target.Text = text
    target.Font.Superscript = (defaultSuper Or sup) And Not SD_SuppressSuperscript
    target.Font.Italic = ital
    target.Font.Bold = bold
End Sub

' Insert HTML at a document position; returns the end position.
Private Function SD_WriteHtmlAt(ByVal doc As Document, ByVal pos As Long, ByVal html As String, ByVal defaultSuper As Boolean) As Long
    Dim cur As Long, i As Long, tagEnd As Long, tag As String, text As String, r As Range
    Dim sup As Boolean, ital As Boolean, bold As Boolean
    cur = pos
    i = 1
    Do While i <= Len(html)
        Dim lt As Long
        lt = InStr(i, html, "<")
        If lt = 0 Then
            text = Mid$(html, i)
            Set r = doc.Range(cur, cur)
            SD_WriteHtmlText r, text, sup, ital, bold, defaultSuper
            cur = cur + Len(SD_DecodeHtmlText(text))
            Exit Do
        End If
        If lt > i Then
            text = Mid$(html, i, lt - i)
            Set r = doc.Range(cur, cur)
            SD_WriteHtmlText r, text, sup, ital, bold, defaultSuper
            cur = cur + Len(SD_DecodeHtmlText(text))
        End If
        tagEnd = InStr(lt, html, ">")
        If tagEnd = 0 Then Exit Do
        tag = LCase$(Mid$(html, lt + 1, tagEnd - lt - 1))
        Select Case tag
            Case "sup"
                sup = True
            Case "/sup"
                sup = False
            Case "i", "em"
                ital = True
            Case "/i", "/em"
                ital = False
            Case "b", "strong"
                bold = True
            Case "/b", "/strong"
                bold = False
            Case "br"
                Set r = doc.Range(cur, cur)
                r.Text = vbCr
                cur = cur + 1
        End Select
        i = tagEnd + 1
    Loop
    SD_WriteHtmlAt = cur
End Function

' Insert HTML at a story-bound Range (footnote / endnote / body) and return the
' Range covering the written text. Positions from Document.Range() are main-story
' coordinates: writing a footnote position that way lands in the body, which used to
' scatter note citations into the main text.
Private Function SD_WriteHtmlAtRange(ByVal target As Range, ByVal html As String, ByVal defaultSuper As Boolean) As Range
    Dim cur As Range, wholeStart As Long, wholeEnd As Long
    Dim i As Long, tagEnd As Long, tag As String, text As String
    Dim sup As Boolean, ital As Boolean, bold As Boolean
    Dim lt As Long
    Set cur = target.Duplicate
    cur.Collapse wdCollapseStart
    wholeStart = cur.Start
    i = 1
    Do While i <= Len(html)
        lt = InStr(i, html, "<")
        If lt = 0 Then
            text = Mid$(html, i)
            SD_WriteHtmlText cur, text, sup, ital, bold, defaultSuper
            cur.Collapse wdCollapseEnd
            Exit Do
        End If
        If lt > i Then
            text = Mid$(html, i, lt - i)
            SD_WriteHtmlText cur, text, sup, ital, bold, defaultSuper
            cur.Collapse wdCollapseEnd
        End If
        tagEnd = InStr(lt, html, ">")
        If tagEnd = 0 Then Exit Do
        tag = LCase$(Mid$(html, lt + 1, tagEnd - lt - 1))
        Select Case tag
            Case "sup"
                sup = True
            Case "/sup"
                sup = False
            Case "i", "em"
                ital = True
            Case "/i", "/em"
                ital = False
            Case "b", "strong"
                bold = True
            Case "/b", "/strong"
                bold = False
            Case "br"
                cur.Text = vbCr
                cur.Collapse wdCollapseEnd
        End Select
        i = tagEnd + 1
    Loop
    wholeEnd = cur.Start
    Dim out As Range
    Set out = target.Duplicate
    out.SetRange wholeStart, wholeEnd
    Set SD_WriteHtmlAtRange = out
End Function

' Write HTML at the current selection (insert citation path).
Private Sub SD_TypeHtml(ByVal sel As Selection, ByVal html As String, ByVal defaultSuper As Boolean)
    Dim i As Long, tagEnd As Long, tag As String, text As String
    Dim sup As Boolean, ital As Boolean, bold As Boolean
    i = 1
    Do While i <= Len(html)
        Dim lt As Long
        lt = InStr(i, html, "<")
        If lt = 0 Then
            SD_TypeHtmlText sel, Mid$(html, i), sup, ital, bold, defaultSuper
            Exit Do
        End If
        If lt > i Then SD_TypeHtmlText sel, Mid$(html, i, lt - i), sup, ital, bold, defaultSuper
        tagEnd = InStr(lt, html, ">")
        If tagEnd = 0 Then Exit Do
        tag = LCase$(Mid$(html, lt + 1, tagEnd - lt - 1))
        Select Case tag
            Case "sup"
                sup = True
            Case "/sup"
                sup = False
            Case "i", "em"
                ital = True
            Case "/i", "/em"
                ital = False
            Case "b", "strong"
                bold = True
            Case "/b", "/strong"
                bold = False
            Case "br"
                sel.Font.Superscript = False
                sel.Font.Italic = False
                sel.Font.Bold = False
                sel.TypeText vbCr
        End Select
        i = tagEnd + 1
    Loop
End Sub

Private Sub SD_TypeHtmlText(ByVal sel As Selection, ByVal text As String, ByVal sup As Boolean, ByVal ital As Boolean, ByVal bold As Boolean, ByVal defaultSuper As Boolean)
    If Len(text) = 0 Then Exit Sub
    text = Replace(text, "&amp;", "&")
    text = Replace(text, "&lt;", "<")
    text = Replace(text, "&gt;", ">")
    text = Replace(text, "&quot;", """")
    text = Replace(text, "&#39;", "'")
    text = Replace(text, "&nbsp;", " ")
    sel.Font.Superscript = (defaultSuper Or sup) And Not SD_SuppressSuperscript
    sel.Font.Italic = ital
    sel.Font.Bold = bold
    sel.TypeText text
End Sub

Private Sub SD_InsertLabel(ByVal seq As Long, ByVal label As String, ByVal superscript As Boolean)
    Dim doc As Document
    Set doc = ActiveDocument
    Dim sel As Selection
    Set sel = Selection
    Dim startPos As Long
    startPos = sel.Start
    SD_SuppressSuperscript = (SD_CiteFormat() = "normal")
    SD_TypeHtml sel, label, superscript
    SD_SuppressSuperscript = False
    sel.Font.Superscript = False
    sel.Font.Italic = False
    sel.Font.Bold = False
    If sel.Start <= startPos Then Exit Sub
    Dim r As Range
    Set r = doc.Range(startPos, sel.Start)
    Dim name As String
    name = PREFIX_CITE & seq
    If doc.Bookmarks.Exists(name) Then doc.Bookmarks(name).Delete
    doc.Bookmarks.Add Name:=name, Range:=r
End Sub

' Append one note-style citation label to the end of a footnote/endnote and hide a
' SDNOTE_<seq> bookmark over the written text so refresh/unlink can find it again.
Private Sub SD_InsertNoteLabel(ByVal noteItem As Object, ByVal seq As Long, ByVal label As String)
    Dim target As Range, written As Range
    Set target = noteItem.Range.Duplicate
    target.Collapse wdCollapseEnd
    Set written = SD_WriteHtmlAtRange(target, label, False)
    Dim name As String
    name = PREFIX_NOTE & seq
    On Error Resume Next
    If ActiveDocument.Bookmarks.Exists(name) Then ActiveDocument.Bookmarks(name).Delete
    ActiveDocument.Bookmarks.Add Name:=name, Range:=written
    If Err.Number <> 0 Then
        SD_Log "failed to anchor note citation " & name & ": " & Err.Description
        Err.Clear
    End If
    On Error GoTo 0
End Sub

' Rebuild bibliography: drop old bookmark and text, write rendered entries, then bookmark the range.
' Rebuild the bibliography in place. When the block was created by this add-in the
' bookmark also covers its title paragraph (see VAR_BIB_HEADING), so the title is
' rewritten with the style/locale of the current render instead of being duplicated.
Private Sub SD_RebuildBibliography(ByRef entries() As String, ByVal total As Long)
    Dim doc As Document
    SD_SuppressSuperscript = False
    Set doc = ActiveDocument
    Dim startPos As Long, withHeading As Boolean
    withHeading = (SD_ReadVar(VAR_BIB_HEADING) = "1")

    If doc.Bookmarks.Exists(BOOKMARK_BIB) Then
        Dim endPos As Long
        startPos = doc.Bookmarks(BOOKMARK_BIB).Start
        endPos = doc.Bookmarks(BOOKMARK_BIB).End
        doc.Bookmarks(BOOKMARK_BIB).Delete
        doc.Range(startPos, endPos).Delete
    Else
        withHeading = True
        Dim tail As Range
        Set tail = doc.Content
        tail.Collapse wdCollapseEnd
        tail.InsertParagraphAfter
        Set tail = doc.Content
        tail.Collapse wdCollapseEnd
        startPos = tail.End
    End If

    Dim i As Long, cur As Long
    cur = startPos
    If withHeading Then
        cur = SD_WriteHtmlAt(doc, cur, "<b>" & SD_BibTitle & "</b>", False)
        cur = SD_WriteHtmlAt(doc, cur, vbCr, False)
        SD_WriteVar VAR_BIB_HEADING, "1"
    End If
    If cur <= startPos Then Exit Sub
    Dim blockStart As Long
    blockStart = startPos
    For i = 0 To total - 1
        If i > 0 Then cur = SD_WriteHtmlAt(doc, cur, vbCr, False)
        cur = SD_WriteHtmlAt(doc, cur, entries(i), False)
    Next i
    If cur <= startPos Then Exit Sub

    Dim r As Range
    Set r = doc.Range(blockStart, cur)
    doc.Bookmarks.Add Name:=BOOKMARK_BIB, Range:=r
End Sub

' ---------- Document variables: citation seq -> document id ----------

Private Function SD_ReadVar(ByVal name As String) As String
    On Error GoTo missing
    SD_ReadVar = ActiveDocument.Variables(name).Value
    Exit Function
missing:
    SD_ReadVar = ""
End Function

Private Sub SD_WriteVar(ByVal name As String, ByVal value As String)
    On Error Resume Next
    ActiveDocument.Variables(name).Value = value
    If Err.Number <> 0 Then
        Err.Clear
        ActiveDocument.Variables.Add Name:=name, Value:=value
    End If
    On Error GoTo 0
End Sub

Private Sub SD_WriteLocale(ByVal locale As String)
    On Error Resume Next
    If Len(locale) = 0 Then
        ActiveDocument.Variables(VAR_LOCALE).Delete
    Else
        SD_WriteVar VAR_LOCALE, locale
    End If
    On Error GoTo 0
End Sub

Private Function SD_StyleId() As String
    Dim style As String
    style = SD_ReadVar(VAR_STYLE)
    If Len(style) = 0 Then style = DEFAULT_STYLE
    SD_StyleId = style
End Function

' Language override for the citation terms; empty = the style's default-locale.
Private Function SD_Locale() As String
    SD_Locale = SD_ReadVar(VAR_LOCALE)
End Function

' Footnote (default) or endnote for note-style citations.
Private Function SD_NoteTarget() As String
    Dim target As String
    target = SD_ReadVar(VAR_NOTE_TARGET)
    If target = "endnote" Then
        SD_NoteTarget = "endnote"
    Else
        SD_NoteTarget = "footnote"
    End If
End Function

' Whether refreshing citations should also regenerate the bibliography.
' Stored as "1"/"0"; missing/other values mean true (default).
Private Function SD_AutoBibliography() As Boolean
    SD_AutoBibliography = (SD_ReadVar(VAR_AUTO_BIB) <> "0")
End Function

' Whether citation rendering should replace journal names with user abbreviations.
' Stored as '1'/'0'; missing means false: abbreviations must be enabled per insertion.
Private Function SD_UseJournalAbbr() As Boolean
    SD_UseJournalAbbr = (SD_ReadVar(VAR_USE_ABBR) = "1")
End Function

' In-text citation format: "sup" / "normal" / anything else = follow style.
Private Function SD_CiteFormat() As String
    Dim value As String
    value = SD_ReadVar(VAR_CITE_FORMAT)
    If value = "sup" Or value = "normal" Then
        SD_CiteFormat = value
    Else
        SD_CiteFormat = "follow"
    End If
End Function

' Whether a style renders numeric citations (used by "follow style" formatting).
Private Function SD_StyleIsNumeric(ByVal port As Long, ByVal token As String, ByVal styleId As String) As Boolean
    Dim resp As String
    resp = SD_Http(port, token, "GET", "/api/v1/citations/styles", "")
    If Len(resp) = 0 Then Exit Function
    Dim pos As Long, nextId As Long, fmtPos As Long
    pos = InStr(resp, """id"":""" & styleId & """")
    If pos = 0 Then Exit Function
    nextId = InStr(pos + 1, resp, """id"":""")
    fmtPos = InStr(pos, resp, """citationFormat"":""numeric""")
    If fmtPos = 0 Then Exit Function
    If nextId > 0 And fmtPos > nextId Then Exit Function
    SD_StyleIsNumeric = True
End Function

' Resolve the document's in-text formatting to superscript / plain text.
Private Function SD_IsSuperscript(ByVal port As Long, ByVal token As String) As Boolean
    Select Case SD_CiteFormat()
        Case "sup"
            SD_IsSuperscript = True
        Case "normal"
            SD_IsSuperscript = False
        Case Else
            SD_IsSuperscript = SD_StyleIsNumeric(port, token, SD_StyleId())
    End Select
End Function

Private Function SD_NextSeq() As Long
    Dim seq As Long
    seq = CLng(Val(SD_ReadVar(VAR_SEQ))) + 1
    SD_WriteVar VAR_SEQ, CStr(seq)
    SD_NextSeq = seq
End Function

Private Sub SD_AppendMap(ByVal seq As Long, ByVal docId As String)
    Dim current As String
    current = SD_ReadVar(VAR_IDS)
    If Len(current) > 0 Then current = current & ";"
    current = current & seq & "=" & docId
    SD_WriteVar VAR_IDS, current
End Sub

Private Function SD_DocIdForSeq(ByVal seq As Long) As String
    Dim current As String, pairs() As String, parts() As String, i As Long
    current = SD_ReadVar(VAR_IDS)
    If Len(current) = 0 Then Exit Function
    pairs = Split(current, ";")
    For i = 0 To UBound(pairs)
        parts = Split(pairs(i), "=")
        If UBound(parts) = 1 Then
            If CLng(Val(parts(0))) = seq Then
                SD_DocIdForSeq = parts(1)
                Exit Function
            End If
        End If
    Next i
End Function

' All citation bookmarks sorted by position; seqs returns instance sequence numbers.
Private Function SD_OrderedSeqs(ByRef seqs() As Long, ByRef total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim bm As Bookmark
    total = 0
    For Each bm In doc.Bookmarks
        If Left$(bm.Name, Len(PREFIX_CITE)) = PREFIX_CITE Then
            ReDim Preserve seqs(total)
            seqs(total) = CLng(Mid$(bm.Name, Len(PREFIX_CITE) + 1))
            total = total + 1
        End If
    Next bm
    If total <= 1 Then
        SD_OrderedSeqs = (total = 1)
        Exit Function
    End If
    Dim pos() As Long, i As Long, j As Long, tmpSeq As Long, tmpPos As Long
    ReDim pos(total - 1)
    For i = 0 To total - 1
        pos(i) = doc.Bookmarks(PREFIX_CITE & seqs(i)).Start
    Next i
    For i = 1 To total - 1
        tmpSeq = seqs(i)
        tmpPos = pos(i)
        j = i - 1
        Do While j >= 0
            If pos(j) <= tmpPos Then Exit Do
            seqs(j + 1) = seqs(j)
            pos(j + 1) = pos(j)
            j = j - 1
        Loop
        seqs(j + 1) = tmpSeq
        pos(j + 1) = tmpPos
    Next i
    SD_OrderedSeqs = True
End Function

' Document ids deduplicated in first-citation order.
Private Function SD_OrderedDocIds(ByRef ids() As String, ByRef total As Long) As Boolean
    Dim seqs() As Long, seqTotal As Long
    total = 0
    If Not SD_OrderedSeqs(seqs, seqTotal) Then Exit Function
    Dim i As Long, k As Long, docId As String, found As Boolean
    For i = 0 To seqTotal - 1
        docId = SD_DocIdForSeq(seqs(i))
        If Len(docId) > 0 Then
            found = False
            For k = 0 To total - 1
                If ids(k) = docId Then found = True: Exit For
            Next k
            If Not found Then
                ReDim Preserve ids(total)
                ids(total) = docId
                total = total + 1
            End If
        End If
    Next i
    SD_OrderedDocIds = (total > 0)
End Function

Private Function SD_LabelForId(ByRef ids() As String, ByRef labels() As String, ByVal total As Long, ByVal docId As String) As String
    Dim i As Long
    For i = 0 To total - 1
        If ids(i) = docId Then
            SD_LabelForId = labels(i)
            Exit Function
        End If
    Next i
End Function

' ---------- Note styles (footnote citations) ----------
'
' CSL class="note" styles put the citation inside a footnote. Bookmark+variable anchors are
' hard to keep across stories, so note citations use one content control per citation:
'   Tag  = "SDCITE|<documentId>"
'   text = the rendered note citation
' The style/language stay in document variables; the bibliography bookmark is unchanged.
' Main-text (numeric/author-date) documents keep the existing bookmark anchors.

' Ask Core whether a style is CSL class="note" (style list carries noteStyle).
Private Function SD_StyleIsNote(ByVal port As Long, ByVal token As String, ByVal styleId As String) As Boolean
    Dim resp As String
    resp = SD_Http(port, token, "GET", "/api/v1/citations/styles", "")
    If Len(resp) = 0 Then Exit Function
    Dim pos As Long, nextId As Long, notePos As Long
    pos = InStr(resp, """id"":""" & styleId & """")
    If pos = 0 Then Exit Function
    nextId = InStr(pos + 1, resp, """id"":""")
    notePos = InStr(pos, resp, """noteStyle"":")
    If notePos = 0 Then Exit Function
    If nextId > 0 And notePos > nextId Then Exit Function
    SD_StyleIsNote = (Mid$(resp, notePos + Len("""noteStyle"":"), 4) = "true")
End Function

' Legacy note anchors: content controls tagged SDCITE|<docId>. The first design wrote
' the label through those controls, which Word placed in the body instead of the note.
' Kept so 'unlink' can still clear drafts made by that build; new citations use the
' SDNOTE_ bookmarks below.
Private Function SD_NoteControls(ByRef controls() As Object, ByRef docIds() As String, ByRef total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim noteItem As Object
    Dim cc As Object
    Dim tag As String
    total = 0
    For Each noteItem In doc.Footnotes
        For Each cc In noteItem.Range.ContentControls
            tag = cc.Tag
            If Left$(tag, Len(TAG_CITE)) = TAG_CITE Then
                ReDim Preserve controls(total)
                ReDim Preserve docIds(total)
                Set controls(total) = cc
                docIds(total) = Mid$(tag, Len(TAG_CITE) + 1)
                total = total + 1
            End If
        Next cc
    Next noteItem
    For Each noteItem In doc.Endnotes
        For Each cc In noteItem.Range.ContentControls
            tag = cc.Tag
            If Left$(tag, Len(TAG_CITE)) = TAG_CITE Then
                ReDim Preserve controls(total)
                ReDim Preserve docIds(total)
                Set controls(total) = cc
                docIds(total) = Mid$(tag, Len(TAG_CITE) + 1)
                total = total + 1
            End If
        Next cc
    Next noteItem
    SD_NoteControls = (total > 0)
End Function

' Note anchors: hidden SDNOTE_<seq> bookmarks over plain footnote/endnote text.
' Seq order is insertion order, which is also the rendered note order.
Private Function SD_NoteSeqs(ByRef seqs() As Long, ByRef total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim bm As Bookmark
    total = 0
    For Each bm In doc.Bookmarks
        If Left$(bm.Name, Len(PREFIX_NOTE)) = PREFIX_NOTE Then
            ReDim Preserve seqs(total)
            seqs(total) = CLng(Mid$(bm.Name, Len(PREFIX_NOTE) + 1))
            total = total + 1
        End If
    Next bm
    If total > 1 Then
        Dim i As Long, j As Long, tmp As Long
        For i = 1 To total - 1
            tmp = seqs(i)
            j = i - 1
            Do While j >= 0
                If seqs(j) <= tmp Then Exit Do
                seqs(j + 1) = seqs(j)
                j = j - 1
            Loop
            seqs(j + 1) = tmp
        Next i
    End If
    SD_NoteSeqs = (total > 0)
End Function

' Unique document ids from note anchors, in anchor order.
Private Function SD_NoteDocIds(ByRef ids() As String, ByRef total As Long) As Boolean
    Dim seqs() As Long, seqTotal As Long
    total = 0
    If Not SD_NoteSeqs(seqs, seqTotal) Then Exit Function
    Dim i As Long, k As Long, docId As String, found As Boolean
    For i = 0 To seqTotal - 1
        docId = SD_DocIdForSeq(seqs(i))
        If Len(docId) > 0 Then
            found = False
            For k = 0 To total - 1
                If ids(k) = docId Then found = True: Exit For
            Next k
            If Not found Then
                ReDim Preserve ids(total)
                ids(total) = docId
                total = total + 1
            End If
        End If
    Next i
    SD_NoteDocIds = (total > 0)
End Function

' Note anchor count: content controls, plus legacy bookmarks/controls still present.
Private Function SD_CountNoteAnchors() As Long
    Dim controls() As Object, ids() As String, total As Long
    Dim seqs() As Long, seqTotal As Long
    Dim legacyCtl() As Object, legacyIds() As String, legacyTotal As Long
    SD_NoteAnchors controls, ids, total
    SD_NoteSeqs seqs, seqTotal
    SD_NoteControls legacyCtl, legacyIds, legacyTotal
    SD_CountNoteAnchors = total + seqTotal + legacyTotal
End Function

' Whether the document has citations, split by anchor family (cross-family guard).
Private Function SD_HasBodyCitations() As Boolean
    Dim controls() As Object, ids() As String, total As Long
    If SD_BodyAnchors(controls, ids, total) Then
        SD_HasBodyCitations = True
        Exit Function
    End If
    Dim seqs() As Long, seqTotal As Long
    SD_OrderedSeqs seqs, seqTotal
    SD_HasBodyCitations = (seqTotal > 0)
End Function

Private Function SD_HasNoteCitations() As Boolean
    SD_HasNoteCitations = (SD_CountNoteAnchors() > 0)
End Function

Private Function SD_HasCitations() As Boolean
    SD_HasCitations = SD_HasBodyCitations() Or SD_HasNoteCitations()
End Function

' Unique document ids from both anchor families (settings panel / diagnostics).
' Unique document ids from both anchor families (settings panel / diagnostics).
Private Function SD_AllDocIds(ByRef ids() As String, ByRef total As Long) As Boolean
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    Dim noteControls() As Object, noteIds() As String, noteTotal As Long
    Dim i As Long
    total = 0
    If SD_BodyAnchors(controls, anchorIds, anchorTotal) Then
        For i = 0 To anchorTotal - 1
            SD_AddAnchorIds anchorIds(i), ids, total
        Next i
    End If
    If SD_NoteAnchors(noteControls, noteIds, noteTotal) Then
        For i = 0 To noteTotal - 1
            SD_AddAnchorIds noteIds(i), ids, total
        Next i
    End If
    SD_AllDocIds = (total > 0)
End Function

' Insert the selected documents as note citations: one footnote/endnote, one control per document.
' Insert the selected documents as ONE note citation cluster: one footnote/endnote whose
' note text is the rendered cluster (all selected documents belong to that note).
Private Function SD_CiteNotes(ByRef selected() As String, ByVal selectedTotal As Long, ByVal noteTarget As String, ByVal updateBibliography As Boolean) As Boolean
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Function
    End If
    If selectedTotal < 1 Then Exit Function
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    SD_NoteAnchors controls, anchorIds, anchorTotal
    Dim clusterAnchors() As String
    ReDim clusterAnchors(anchorTotal)
    Dim i As Long
    For i = 0 To anchorTotal - 1
        clusterAnchors(i) = anchorIds(i)
    Next i
    Dim newTag As String
    newTag = SD_JoinIds(selected, selectedTotal)
    clusterAnchors(anchorTotal) = newTag
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, clusterAnchors, anchorTotal + 1, SD_StyleId(), SD_Locale(), labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citation." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function
    Dim label As String
    label = labels(anchorTotal)
    If Len(label) = 0 Then
        SD_Fail SD_Msg("doc_missing")
        Exit Function
    End If
    Dim sel As Selection
    Set sel = Selection
    Dim noteItem As Object
    If noteTarget = "endnote" Then
        Set noteItem = ActiveDocument.Endnotes.Add(sel.Range, "")
    Else
        Set noteItem = ActiveDocument.Footnotes.Add(sel.Range, "")
    End If
    If Not SD_InsertNoteAnchor(noteItem, newTag, label) Then Exit Function
    If updateBibliography Then SD_RebuildBibliography entries, entryTotal
    SD_Log "note-cited " & selectedTotal & " document(s) as one cluster"
    SD_CiteNotes = True
End Function
' Rewrite every note citation control in place; rebuild bibliography.
' Rewrite every note citation cluster in place; rebuild bibliography.
Private Function SD_RefreshNotes(ByVal port As Long, ByVal token As String, ByVal updateBibliography As Boolean) As Boolean
    On Error GoTo failed
    If SD_CountLegacyNoteControls() > 0 Then
        ' Drafts made by the old control-anchor build cannot be refreshed reliably.
        SD_Fail SD_Msg("note_legacy_reanchor")
        Exit Function
    End If
    Dim controls() As Object, anchorIds() As String, anchorTotal As Long
    If Not SD_NoteAnchors(controls, anchorIds, anchorTotal) Then
        SD_Info SD_Msg("no_citations")
        Exit Function
    End If
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderClusters(port, token, anchorIds, anchorTotal, SD_StyleId(), SD_Locale(), labels, entries, entryTotal) Then
        SD_Fail "Studianda could not render citations." & vbCrLf & SD_LastError
        Exit Function
    End If
    If SD_StopOnMissing() Then Exit Function

    SD_BeginUndo "Studianda: refresh citations"
    SD_RewriteNoteAnchors controls, anchorTotal, labels
    If updateBibliography Then SD_RebuildBibliography entries, entryTotal
    SD_EndUndo
    SD_Log "refreshed " & anchorTotal & " note citation cluster(s)"
    SD_RefreshNotes = True
    Exit Function
failed:
    SD_EndUndo
    SD_Fail "SD_RefreshNotes failed: " & Err.Description
End Function

' Replace the text a note bookmark covers and re-anchor the bookmark on the new text.
Private Sub SD_RewriteNoteLabel(ByVal name As String, ByVal label As String)
    Dim doc As Document
    Set doc = ActiveDocument
    Dim old As Range, written As Range
    Set old = doc.Bookmarks(name).Range.Duplicate
    doc.Bookmarks(name).Delete
    old.Text = ""
    Set written = SD_WriteHtmlAtRange(old, label, False)
    On Error Resume Next
    doc.Bookmarks.Add Name:=name, Range:=written
    If Err.Number <> 0 Then
        SD_Log "failed to re-anchor note citation " & name & ": " & Err.Description
        Err.Clear
    End If
    On Error GoTo 0
End Sub

' Remove legacy note-anchor content controls (old drafts), keeping their text.
' New citations no longer create these; 'unlink' still cleans them up.
Private Function SD_DeleteNoteControls(ByVal doc As Document) As Long
    Dim controls() As Object, total As Long
    total = 0
    SD_CollectNoteControls doc.Content, controls, total
    Dim noteItem As Object
    On Error Resume Next
    For Each noteItem In doc.Footnotes
        SD_CollectNoteControls noteItem.Range, controls, total
    Next noteItem
    For Each noteItem In doc.Endnotes
        SD_CollectNoteControls noteItem.Range, controls, total
    Next noteItem
    On Error GoTo 0
    Dim i As Long
    For i = 0 To total - 1
        On Error Resume Next
        controls(i).LockContents = False
        controls(i).LockControl = False
        controls(i).Delete False
        On Error GoTo 0
    Next i
    SD_Log "removed " & total & " content control(s)"
    SD_DeleteNoteControls = total
End Function

Private Sub SD_CollectNoteControls(ByVal r As Range, ByRef controls() As Object, ByRef total As Long)
    Dim cc As Object
    On Error Resume Next
    For Each cc In r.ContentControls
        If Left$(cc.Tag, Len(TAG_CITE)) = TAG_CITE Or Left$(cc.Tag, Len(TAG_NOTE)) = TAG_NOTE Then
            ReDim Preserve controls(total)
            Set controls(total) = cc
            total = total + 1
        End If
    Next cc
    On Error GoTo 0
End Sub

' Ribbon "Generate/update bibliography": rebuild the bibliography only (citations untouched).
Public Sub SD_BuildBibliography(control As IRibbonControl)
    SD_BuildBibliographyNow
End Sub

' Automation hook: same as the Ribbon button, no IRibbonControl argument.
Public Sub SD_BuildBibliographyFromScript()
    SD_BuildBibliographyNow
End Sub

Private Sub SD_BuildBibliographyNow()
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If Not SD_EnsureMigrated() Then Exit Sub
    Dim ids() As String, total As Long
    If Not SD_AllDocIds(ids, total) Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderAll(port, token, ids, total, labels, entries, entryTotal, SD_StyleId(), SD_Locale()) Then
        SD_Fail "Studianda could not render bibliography." & vbCrLf & SD_LastError
        Exit Sub
    End If
    If SD_StopOnMissing() Then Exit Sub
    SD_BeginUndo "Studianda: update bibliography"
    SD_RebuildBibliography entries, entryTotal
    SD_EndUndo
    SD_Info SD_Msg("bibliography_updated")
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_BuildBibliography failed: " & Err.Description
End Sub

' Ribbon: move (or create) the bibliography block - title paragraph plus entries - at the
' cursor. The title comes from Core so it follows the document style/locale.
Public Sub SD_InsertBibliographyAtCursor(control As IRibbonControl)
    SD_InsertBibliographyNow
End Sub

' Automation hook: same as the Ribbon button, no IRibbonControl argument.
Public Sub SD_InsertBibliographyAtCursorFromScript()
    SD_InsertBibliographyNow
End Sub

Private Sub SD_InsertBibliographyNow()
    On Error GoTo failed
    If Selection.StoryType <> wdMainTextStory Then
        SD_Fail SD_Msg("bibliography_main_text")
        Exit Sub
    End If
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If Not SD_EnsureMigrated() Then Exit Sub
    If SD_CaretInCitation() Then
        SD_Fail SD_Msg("cite_inside_control")
        Exit Sub
    End If
    Dim ids() As String, total As Long
    If Not SD_AllDocIds(ids, total) Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If
    Dim labels() As String, entries() As String, entryTotal As Long
    If Not SD_RenderAll(port, token, ids, total, labels, entries, entryTotal, SD_StyleId(), SD_Locale()) Then
        SD_Fail "Studianda could not render bibliography." & vbCrLf & SD_LastError
        Exit Sub
    End If
    If SD_StopOnMissing() Then Exit Sub
    If entryTotal < 1 Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If

    SD_BeginUndo "Studianda: insert bibliography"
    SD_PlaceBibliography Selection.Start, entries, entryTotal
    SD_EndUndo
    SD_Log "bibliography placed at position " & Selection.Start
    SD_Info SD_Msg("bibliography_inserted")
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_InsertBibliography failed: " & Err.Description
End Sub

' Write title + entries at pos and move an existing bibliography block there.
Private Function SD_PlaceBibliography(ByVal pos As Long, ByRef entries() As String, ByVal total As Long) As Boolean
    Dim doc As Document
    Set doc = ActiveDocument
    Dim oldStart As Long, oldEnd As Long
    If doc.Bookmarks.Exists(BOOKMARK_BIB) Then
        oldStart = doc.Bookmarks(BOOKMARK_BIB).Start
        oldEnd = doc.Bookmarks(BOOKMARK_BIB).End
        doc.Bookmarks(BOOKMARK_BIB).Delete
        If pos > oldEnd Then
            pos = pos - (oldEnd - oldStart)
        ElseIf pos > oldStart Then
            pos = oldStart
        End If
        doc.Range(oldStart, oldEnd).Delete
        ' Drop the empty paragraph the block used to occupy, so moving it leaves no blank line.
        On Error Resume Next
        If oldStart < doc.Content.End Then
            Dim oldPara As Paragraph
            Set oldPara = doc.Range(oldStart, oldStart).Paragraphs(1)
            If Trim$(oldPara.Range.Text) = "" And doc.Paragraphs.Count > 1 Then oldPara.Range.Delete
        End If
        Err.Clear
        On Error GoTo 0
    End If
    ' Start on a fresh paragraph when the cursor is in the middle of one.
    If pos > 0 Then
        If doc.Range(pos - 1, pos).Text <> vbCr Then
            Dim lead As Range
            Set lead = doc.Range(pos, pos)
            lead.Text = vbCr
            pos = pos + 1
        End If
    End If
    Dim docEndBefore As Long
    docEndBefore = doc.Content.End
    Dim cur As Long
    cur = pos
    cur = SD_WriteHtmlAt(doc, cur, "<b>" & SD_BibTitle & "</b>", False)
    cur = SD_WriteHtmlAt(doc, cur, vbCr, False)
    Dim i As Long
    For i = 0 To total - 1
        If i > 0 Then cur = SD_WriteHtmlAt(doc, cur, vbCr, False)
        cur = SD_WriteHtmlAt(doc, cur, entries(i), False)
    Next i
    Dim entryEnd As Long
    entryEnd = cur
    ' Keep the following content in its own paragraph (skip when a paragraph mark is
    ' already there). The bookmark stays over title+entries only, so a rebuild keeps
    ' that paragraph break.
    If cur < doc.Content.End - 1 Then
        If doc.Range(cur, cur + 1).Text <> vbCr Then cur = SD_WriteHtmlAt(doc, cur, vbCr, False)
    End If
    Dim block As Range
    Set block = doc.Range(pos, entryEnd)
    doc.Bookmarks.Add Name:=BOOKMARK_BIB, Range:=block
    SD_WriteVar VAR_BIB_HEADING, "1"
    Selection.SetRange cur, cur
    SD_PlaceBibliography = True
End Function
' Ribbon "Unlink citations (finalize)": keep the visible text, drop all Studio
' anchors so the submitted file has no add-in traces. Irreversible; confirm first.
Public Sub SD_UnlinkCitations(control As IRibbonControl)
    SD_UnlinkNow
End Sub

' Automation hook: same as the Ribbon button, no IRibbonControl argument.
Public Sub SD_UnlinkCitationsFromScript()
    SD_UnlinkNow
End Sub

Private Sub SD_UnlinkNow()
    On Error GoTo failed
    If Not SD_Silent Then
        If MsgBox(SD_Msg("unlink_confirm"), vbYesNo + vbExclamation, "Studianda") <> vbYes Then Exit Sub
    End If
    Dim doc As Document
    Set doc = ActiveDocument
    SD_BeginUndo "Studianda: convert citations to plain text"
    ' Order matters: author notes are identified through their SDAUTH_ bookmarks, so
    ' they must be deleted before the generic bookmark sweep removes those tags.
    SD_DeleteAuthorNotes doc
    Dim controls As Long, anchors As Long, variables As Long
    controls = SD_DeleteNoteControls(doc)
    anchors = SD_DeleteAnchors(doc)
    variables = SD_DeleteVars(doc)
    SD_DeleteProps doc
    SD_EndUndo
    SD_Log "unlinked: bookmarks=" & anchors & " controls=" & controls & " variables=" & variables
    SD_Info SD_Msg("plain_text_done")
    Exit Sub
failed:
    SD_EndUndo
    SD_Fail "SD_UnlinkCitations failed: " & Err.Description
End Sub

' Delete the hidden bookmarks this add-in uses as anchors, keeping their text.
' SDAUTH_ is swept last: a tag whose footnote could not be deleted is still removed,
' so no add-in bookmark name survives in the document.
Private Function SD_DeleteAnchors(ByVal doc As Document) As Long
    Dim i As Long, bm As Bookmark, name As String, n As Long
    On Error Resume Next
    For i = doc.Bookmarks.Count To 1 Step -1
        Set bm = doc.Bookmarks(i)
        If Not bm Is Nothing Then
            name = bm.Name
            If SD_IsAnchorName(name) Then
                bm.Delete
                If Err.Number = 0 Then n = n + 1
                Err.Clear
            End If
            Set bm = Nothing
        End If
    Next i
    On Error GoTo 0
    SD_DeleteAnchors = n
End Function

Private Function SD_IsAnchorName(ByVal name As String) As Boolean
    SD_IsAnchorName = (Len(name) > 2) And ((Left$(name, Len(PREFIX_CITE)) = PREFIX_CITE) _
        Or (Left$(name, Len(PREFIX_NOTE)) = PREFIX_NOTE) _
        Or (Left$(name, Len(PREFIX_AUTHOR_NOTE)) = PREFIX_AUTHOR_NOTE) _
        Or (name = BOOKMARK_BIB))
End Function

' Delete every document variable this add-in wrote. Matching by prefix (instead of
' a fixed list) also removes state written by other/newer builds, e.g. SD_CITE_FORMAT.
Private Function SD_DeleteVars(ByVal doc As Document) As Long
    Dim i As Long, name As String, n As Long
    On Error Resume Next
    For i = doc.Variables.Count To 1 Step -1
        name = doc.Variables(i).Name
        If Left$(name, 3) = "SD_" Then
            doc.Variables(i).Delete
            If Err.Number = 0 Then n = n + 1
            Err.Clear
        End If
    Next i
    On Error GoTo 0
    SD_DeleteVars = n
End Function

' The add-in keeps its state in document variables, not custom properties; this is
' a defensive sweep so a property left by a failed older build cannot survive.
Private Sub SD_DeleteProps(ByVal doc As Document)
    Dim i As Long, name As String
    On Error Resume Next
    For i = doc.CustomDocumentProperties.Count To 1 Step -1
        name = doc.CustomDocumentProperties(i).Name
        If Left$(name, 3) = "SD_" Then doc.CustomDocumentProperties(i).Delete
        Err.Clear
    Next i
    On Error GoTo 0
End Sub

' ---------- Document citation audit (M3) ----------

Public Function SD_JsonEscape(ByVal text As String) As String
    Dim out As String, i As Long, ch As String
    For i = 1 To Len(text)
        ch = Mid$(text, i, 1)
        Select Case ch
            Case "\"
                out = out & "\\"
            Case """"
                out = out & "\"""
            Case vbCr, vbLf, vbTab
                out = out & " "
            Case Else
                out = out & ch
        End Select
    Next i
    SD_JsonEscape = out
End Function

' Every citation anchor in document order, with a human-readable location.
' Every citation cluster in document order, with a human-readable location.
' ids() gets the first document id of the cluster (used to look up its title in the panel);
' missingFlags() tells whether any document of the cluster is gone.
Private Sub SD_AuditRows(ByRef controls() As Object, ByRef ids() As String, ByRef labels() As String, ByRef locations() As String, ByRef missingFlags() As Boolean, ByRef total As Long)
    Dim doc As Document
    Set doc = ActiveDocument
    total = 0
    Dim bodyCtl() As Object, bodyIds() As String, bodyTotal As Long
    If SD_BodyAnchors(bodyCtl, bodyIds, bodyTotal) Then
        Dim i As Long, paraIndex As Long, list() As String, n As Long
        For i = 0 To bodyTotal - 1
            ReDim Preserve controls(total)
            ReDim Preserve ids(total)
            ReDim Preserve labels(total)
            ReDim Preserve locations(total)
            ReDim Preserve missingFlags(total)
            Set controls(total) = bodyCtl(i)
            SD_IdsOfAnchor bodyIds(i), list, n
            If n > 0 Then ids(total) = list(0) Else ids(total) = ""
            labels(total) = bodyCtl(i).Range.Text
            paraIndex = doc.Range(0, bodyCtl(i).Range.Start).Paragraphs.Count
            locations(total) = Replace(SD_Msg("audit_location_body"), "{n}", CStr(paraIndex))
            missingFlags(total) = SD_AnchorMissing(bodyIds(i))
            total = total + 1
        Next i
    End If
    Dim noteCtl() As Object, noteIds() As String, noteTotal As Long
    If SD_NoteAnchors(noteCtl, noteIds, noteTotal) Then
        Dim j As Long, parent As Object, location As String
        For j = 0 To noteTotal - 1
            Set parent = SD_ParentNote(noteCtl(j))
            If parent Is Nothing Then
                location = SD_Msg("audit_location_note")
            Else
                If parent.Reference.StoryType = 2 Then
                    location = Replace(SD_Msg("audit_location_footnote"), "{n}", CStr(parent.Index))
                Else
                    location = Replace(SD_Msg("audit_location_endnote"), "{n}", CStr(parent.Index))
                End If
            End If
            ReDim Preserve controls(total)
            ReDim Preserve ids(total)
            ReDim Preserve labels(total)
            ReDim Preserve locations(total)
            ReDim Preserve missingFlags(total)
            Set controls(total) = noteCtl(j)
            SD_IdsOfAnchor noteIds(j), list, n
            If n > 0 Then ids(total) = list(0) Else ids(total) = ""
            labels(total) = noteCtl(j).Range.Text
            locations(total) = location
            missingFlags(total) = SD_AnchorMissing(noteIds(j))
            total = total + 1
        Next j
    End If
End Sub

' Ribbon: open the audit panel in the Studianda window; clicking a row selects it in Word.
Public Sub SD_AuditCitations(control As IRibbonControl)
    SD_AuditCitationsNow
End Sub

' Automation hook: same as the Ribbon menu item, no IRibbonControl argument.
Public Sub SD_AuditCitationsFromScript()
    SD_AuditCitationsNow
End Sub

Private Sub SD_AuditCitationsNow()
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If Not SD_EnsureMigrated() Then Exit Sub
    ' Render once so SD_MissingIds is filled; the audit lists missing documents instead
    ' of aborting on them.
    Dim allIds() As String, allTotal As Long
    If SD_AllDocIds(allIds, allTotal) Then
        Dim allLabels() As String, allEntries() As String, allEntryTotal As Long
        Dim checkPort As Long, checkToken As String
        checkPort = port
        checkToken = token
        If Not SD_RenderAll(checkPort, checkToken, allIds, allTotal, allLabels, allEntries, allEntryTotal, SD_StyleId(), SD_Locale()) Then
            SD_Fail "Studianda could not render citations." & vbCrLf & SD_LastError
            Exit Sub
        End If
    End If
    Dim controls() As Object, ids() As String, labels() As String, locations() As String, missingFlags() As Boolean, total As Long
    SD_AuditRows controls, ids, labels, locations, missingFlags, total
    If total < 1 Then
        SD_Info SD_Msg("no_citations")
        Exit Sub
    End If
    Dim noteDoc As Boolean
    noteDoc = (SD_CountNoteAnchors() > 0)
    Dim body As String, i As Long
    body = "{""kind"":""document-audit"",""styleId"":""" & SD_JsonEscape(SD_StyleId()) & """,""citationCount"":" & CStr(total)
    If noteDoc Then
        body = body & ",""noteStyle"":true,""noteTarget"":""" & SD_NoteTarget() & """"
    End If
    body = body & ",""citations"":["
    For i = 0 To total - 1
        If i > 0 Then body = body & ","
        body = body & "{""documentId"":""" & SD_JsonEscape(ids(i)) & """,""label"":""" & SD_JsonEscape(labels(i)) & """,""location"":""" & SD_JsonEscape(locations(i)) & """"
        If missingFlags(i) Then body = body & ",""missing"":true"
        body = body & "}"
    Next i
    body = body & "]}"
    Dim resp As String
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Fail "Studianda could not open the audit panel." & vbCrLf & SD_LastError
        Exit Sub
    End If
    Dim requestId As String
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then
        SD_Fail "audit response missing id"
        Exit Sub
    End If
    Application.StatusBar = SD_Msg("audit_wait")
    Dim waited As Long, status As String
    Do
        SD_Sleep 400
        waited = waited + 1
        resp = SD_Http(port, token, "GET", "/api/v1/word-addin/requests/" & requestId, "")
        status = SD_JsonString(resp, "status")
        If status = "accepted" Then
            If InStr(resp, """acceptedSelectedIndex""") > 0 Then
                Dim selected As Long
                selected = SD_JsonLong(resp, "acceptedSelectedIndex")
                If selected >= 0 And selected < total Then
                    controls(selected).Range.Select
                    SD_Log "audit selected citation " & (selected + 1) & " of " & total
                End If
            End If
            Exit Do
        ElseIf status = "cancelled" Or status = "expired" Then
            Exit Do
        End If
    Loop While waited < 450
    Application.StatusBar = False
    Exit Sub
failed:
    Application.StatusBar = False
    SD_Fail "SD_AuditCitations failed: " & Err.Description
End Sub
' ---------- Core connection ----------

Public Function SD_GetRuntime(ByRef port As Long, ByRef token As String) As Boolean
    Dim bridgePath As String, raw As String
    bridgePath = SD_BridgePath()
    raw = SD_ReadUtf8(bridgePath)
    If Len(raw) = 0 Then
        SD_LastError = "bridge file missing or unreadable: " & bridgePath
        SD_Log SD_LastError
        Exit Function
    End If
    If SD_JsonLong(raw, "version") <> 1 Then
        SD_LastError = "unsupported bridge version (reinstall the add-in)"
        SD_Log SD_LastError
        Exit Function
    End If
    port = SD_JsonLong(raw, "port")
    token = SD_JsonString(raw, "token")
    If port <= 0 Or Len(token) = 0 Then
        SD_LastError = "bridge file missing port/token"
        SD_Log SD_LastError
        Exit Function
    End If
    If Not SD_ProbeHealth(port, token) Then
        SD_Log "health probe failed: " & SD_LastError
        Exit Function
    End If
    SD_LastError = ""
    SD_GetRuntime = True
End Function

Private Function SD_BridgePath() As String
    SD_BridgePath = Environ("APPDATA") & "\Studianda\word-addin.json"
End Function

Private Function SD_ProbeHealth(ByVal port As Long, ByVal token As String) As Boolean
    On Error GoTo failed
    Dim req As Object
    Set req = CreateObject("WinHttp.WinHttpRequest.5.1")
    req.Open "GET", "http://127.0.0.1:" & port & "/api/v1/health", False
    req.SetRequestHeader "x-studianda-token", token
    req.SetTimeouts 3000, 3000, 3000, 5000
    req.Send
    SD_ProbeHealth = (req.Status = 200)
    If Not SD_ProbeHealth Then SD_LastError = "HTTP " & req.Status
    Exit Function
failed:
    SD_LastError = "WinHttp: " & Err.Description
End Function

Public Function SD_HostGone(ByVal raw As String) As Boolean
    If Len(raw) > 0 Then
        SD_HostFailureCount = 0
    ElseIf SD_LastHttpStatus = 0 Then
        SD_HostFailureCount = SD_HostFailureCount + 1
    End If
    SD_HostGone = (SD_HostFailureCount >= 30)
End Function

Public Function SD_Http(ByVal port As Long, ByVal token As String, ByVal method As String, ByVal path As String, ByVal body As String) As String
    On Error GoTo failed
    SD_LastHttpStatus = 0
    Dim req As Object
    Set req = CreateObject("WinHttp.WinHttpRequest.5.1")
    req.Open method, "http://127.0.0.1:" & port & path, False
    req.SetRequestHeader "x-studianda-token", token
    req.SetRequestHeader "Content-Type", "application/json"
    req.SetTimeouts 3000, 3000, 8000, 15000
    If method = "POST" Then
        req.Send body
    Else
        req.Send
    End If
    SD_LastHttpStatus = req.Status
    If req.Status <> 200 Then
        SD_LastError = "HTTP " & req.Status & " " & Left$(SD_Utf8(req.ResponseBody), 200)
    End If
    SD_Http = SD_Utf8(req.ResponseBody)
    Exit Function
failed:
    SD_LastError = "HTTP request failed: " & Err.Description
    SD_Http = ""
End Function

' ---------- Render response parsing ----------

Private Function SD_RenderAll(ByVal port As Long, ByVal token As String, ByRef ids() As String, ByVal total As Long, ByRef labels() As String, ByRef entries() As String, ByRef entryTotal As Long, ByVal styleId As String, ByVal locale As String) As Boolean
    Dim i As Long, body As String
    SD_MissingTotal = 0
    If Len(styleId) = 0 Then styleId = SD_StyleId()
    ' auto (document setting) means no forced locale: let Core decide per style/item.
    If locale = "auto" Then locale = ""
    body = "{""styleId"":""" & styleId & """"
    If Len(locale) > 0 Then body = body & ",""locale"":""" & locale & """"
    If SD_UseJournalAbbr() Then body = body & ",""useJournalAbbreviations"":true"
    body = body & ",""documentIds"":["
    For i = 0 To total - 1
        If i > 0 Then body = body & ","
        body = body & """" & ids(i) & """"
    Next i
    body = body & "]}"

    Dim resp As String
    resp = SD_Http(port, token, "POST", "/api/v1/citations/render", body)
    If Len(resp) = 0 Then
        SD_LastError = "citation render returned nothing (HTTP " & SD_LastHttpStatus & ")"
        Exit Function
    End If

    Dim cIds() As String, cLabels() As String, cTotal As Long
    Dim bIds() As String, bTexts() As String, bTotal As Long
    SD_ParseRender resp, cIds, cLabels, cTotal, bIds, bTexts, bTotal
    ' Cited documents that were deleted / moved to the app trash since insertion.
    SD_ParseStringArray resp, "missingDocumentIds", SD_MissingIds, SD_MissingTotal
    ' Bibliography title (zh: heading text / en note styles: Bibliography / en: References).
    SD_BibTitle = SD_JsonString(resp, "bibliographyTitle")
    If Len(SD_BibTitle) = 0 Then SD_BibTitle = SD_Msg("bibliography_heading")
    If cTotal = 0 Then
        SD_LastError = "no citations rendered: " & Left$(resp, 300)
        Exit Function
    End If

    ReDim labels(total - 1)
    Dim k As Long, found As Boolean
    For i = 0 To total - 1
        found = False
        For k = 0 To cTotal - 1
            If cIds(k) = ids(i) Then
                labels(i) = SD_NormalizeHtml(cLabels(k))
                found = True
                Exit For
            End If
        Next k
        If Not found Then labels(i) = ""
    Next i

    entryTotal = bTotal
    If bTotal > 0 Then
        ReDim entries(bTotal - 1)
        For i = 0 To bTotal - 1
            entries(i) = SD_NormalizeHtml(bTexts(i))
        Next i
    End If
    SD_RenderAll = True
End Function

' citeproc pretty-prints HTML with newlines/indentation; collapse it so Word does not get
' stray spaces around citations/bibliography entries.
Private Function SD_NormalizeHtml(ByVal html As String) As String
    Dim text As String
    text = Replace(html, vbCrLf, " ")
    text = Replace(text, vbCr, " ")
    text = Replace(text, vbLf, " ")
    text = Replace(text, vbTab, " ")
    Do While InStr(text, "  ") > 0
        text = Replace(text, "  ", " ")
    Loop
    Do While InStr(text, "> <") > 0
        text = Replace(text, "> <", "><")
    Loop
    SD_NormalizeHtml = Trim$(text)
End Function

Private Sub SD_ParseRender(ByVal json As String, ByRef cIds() As String, ByRef cLabels() As String, ByRef cTotal As Long, ByRef bIds() As String, ByRef bTexts() As String, ByRef bTotal As Long)
    Dim cStart As Long, bStart As Long
    cStart = InStr(json, """citations"":[")
    bStart = InStr(json, """bibliography"":[")
    cTotal = 0
    bTotal = 0
    If cStart > 0 Then
        If bStart = 0 Then bStart = Len(json) + 1
        SD_ParsePairs Mid$(json, cStart, bStart - cStart), "citationHtml", cIds, cLabels, cTotal
    End If
    If bStart > 0 Then
        SD_ParsePairs Mid$(json, bStart), "html", bIds, bTexts, bTotal
    End If
End Sub

Private Sub SD_ParsePairs(ByVal segment As String, ByVal textKey As String, ByRef docIds() As String, ByRef texts() As String, ByRef total As Long)
    Dim idNeedle As String, textNeedle As String
    idNeedle = """documentId"":"""
    textNeedle = """" & textKey & """:"""
    Dim pos As Long, idPos As Long, idEnd As Long, textPos As Long, textEnd As Long
    pos = 1
    total = 0
    Do While total < 500
        idPos = InStr(pos, segment, idNeedle)
        If idPos = 0 Then Exit Do
        idEnd = InStr(idPos + Len(idNeedle), segment, """")
        If idEnd = 0 Then Exit Do
        textPos = InStr(idEnd, segment, textNeedle)
        If textPos = 0 Then Exit Do
        ' JSON strings can contain escaped quotes (bibliography HTML has class=\"...\").
        textEnd = textPos + Len(textNeedle)
        Do While textEnd <= Len(segment)
            If Mid$(segment, textEnd, 1) = "\" Then
                textEnd = textEnd + 2
            ElseIf Mid$(segment, textEnd, 1) = """" Then
                Exit Do
            Else
                textEnd = textEnd + 1
            End If
        Loop
        If textEnd > Len(segment) Then Exit Do
        ReDim Preserve docIds(total)
        ReDim Preserve texts(total)
        docIds(total) = Mid$(segment, idPos + Len(idNeedle), idEnd - idPos - Len(idNeedle))
        texts(total) = SD_Unescape(Mid$(segment, textPos + Len(textNeedle), textEnd - textPos - Len(textNeedle)))
        total = total + 1
        pos = textEnd
    Loop
End Sub

Private Sub SD_ParseDocuments(ByVal json As String, ByRef ids() As String, ByRef labels() As String, ByRef total As Long)
    total = 0
    Dim searchFrom As Long, idPos As Long, idEnd As Long, namePos As Long, nameEnd As Long
    searchFrom = 1
    Do While total < 30
        idPos = InStr(searchFrom, json, """id"":""")
        If idPos = 0 Then Exit Do
        idEnd = InStr(idPos + 6, json, """")
        If idEnd = 0 Then Exit Do
        namePos = InStr(idEnd, json, """name"":""")
        If namePos = 0 Then Exit Do
        nameEnd = InStr(namePos + 8, json, """")
        If nameEnd = 0 Then Exit Do
        ReDim Preserve ids(total)
        ReDim Preserve labels(total)
        ids(total) = Mid$(json, idPos + 6, idEnd - idPos - 6)
        labels(total) = SD_Unescape(Mid$(json, namePos + 8, nameEnd - namePos - 8))
        total = total + 1
        searchFrom = nameEnd
    Loop
End Sub

' ---------- Helpers ----------

Private Function SD_ReadUtf8(ByVal filePath As String) As String
    On Error GoTo fallback
    Dim stream As Object
    Set stream = CreateObject("ADODB.Stream")
    stream.Type = 2
    stream.Charset = "utf-8"
    stream.Open
    stream.LoadFromFile filePath
    SD_ReadUtf8 = stream.ReadText(-1)
    stream.Close
    Exit Function
fallback:
    SD_ReadUtf8 = ""
End Function

Private Function SD_Utf8(ByVal bytes As Variant) As String
    On Error GoTo fallback
    Dim stream As Object
    Set stream = CreateObject("ADODB.Stream")
    stream.Type = 1
    stream.Open
    stream.Write bytes
    stream.Position = 0
    stream.Type = 2
    stream.Charset = "utf-8"
    SD_Utf8 = stream.ReadText(-1)
    stream.Close
    Exit Function
fallback:
    SD_Utf8 = ""
End Function

Public Function SD_JsonString(ByVal json As String, ByVal key As String) As String
    Dim needle As String, p As Long, rest As String, ch As String
    needle = """" & key & """"
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    rest = Mid$(json, p + Len(needle))
    rest = SD_SkipSpace(rest)
    If Left$(rest, 1) <> ":" Then Exit Function
    rest = SD_SkipSpace(Mid$(rest, 2))
    If Left$(rest, 1) <> """" Then Exit Function
    rest = Mid$(rest, 2)
    Dim out As String, i As Long
    i = 1
    Do While i <= Len(rest)
        ch = Mid$(rest, i, 1)
        If ch = "\" Then
            Dim esc As String
            esc = Mid$(rest, i + 1, 1)
            Select Case esc
                Case "n": out = out & vbLf
                Case "r": out = out & vbCr
                Case "t": out = out & vbTab
                Case """": out = out & """"
                Case "\": out = out & "\"
                Case "/": out = out & "/"
                Case "u"
                    out = out & ChrW(CLng("&H" & Mid$(rest, i + 2, 4)))
                    i = i + 4
                Case Else: out = out & esc
            End Select
            i = i + 2
        ElseIf ch = """" Then
            Exit Do
        Else
            out = out & ch
            i = i + 1
        End If
    Loop
    SD_JsonString = out
End Function

Private Function SD_SkipSpace(ByVal s As String) As String
    Do While Len(s) > 0
        Select Case Left$(s, 1)
            Case " ", vbTab, vbCr, vbLf: s = Mid$(s, 2)
            Case Else: Exit Do
        End Select
    Loop
    SD_SkipSpace = s
End Function

Public Function SD_JsonLong(ByVal json As String, ByVal key As String) As Long
    Dim needle As String, p As Long, ch As String, num As String
    needle = """" & key & """"
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    p = p + Len(needle)
    Do While p <= Len(json)
        ch = Mid$(json, p, 1)
        If ch = ":" Or ch = " " Or ch = vbTab Or ch = vbCr Or ch = vbLf Then
            p = p + 1
        Else
            Exit Do
        End If
    Loop
    Do While p <= Len(json)
        ch = Mid$(json, p, 1)
        If ch >= "0" And ch <= "9" Then
            num = num & ch
            p = p + 1
        Else
            Exit Do
        End If
    Loop
    If Len(num) > 0 Then SD_JsonLong = CLng(num)
End Function

' Read a JSON boolean: "key":true / "key":false (missing key -> fallback).
Public Function SD_JsonBool(ByVal json As String, ByVal key As String, ByVal fallback As Boolean) As Boolean
    SD_JsonBool = fallback
    Dim needle As String, p As Long, ch As String, token As String
    needle = """" & key & """"
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    p = p + Len(needle)
    Do While p <= Len(json)
        ch = Mid$(json, p, 1)
        If ch = ":" Or ch = " " Or ch = vbTab Or ch = vbCr Or ch = vbLf Then
            p = p + 1
        Else
            Exit Do
        End If
    Loop
    token = LCase$(Mid$(json, p, 5))
    If Left$(token, 4) = "true" Then
        SD_JsonBool = True
    ElseIf Left$(token, 5) = "false" Then
        SD_JsonBool = False
    End If
End Function

Private Function SD_Unescape(ByVal s As String) As String
    Dim out As String, i As Long, ch As String, esc As String
    i = 1
    Do While i <= Len(s)
        ch = Mid$(s, i, 1)
        If ch = "\" Then
            esc = Mid$(s, i + 1, 1)
            Select Case esc
                Case "n": out = out & vbLf
                Case "r": out = out & vbCr
                Case "t": out = out & vbTab
                Case """": out = out & """"
                Case "\": out = out & "\"
                Case "/": out = out & "/"
                Case "u"
                    If Len(Mid$(s, i + 2, 4)) = 4 Then
                        out = out & ChrW(CLng("&H" & Mid$(s, i + 2, 4)))
                    End If
                    i = i + 4
                Case Else: out = out & esc
            End Select
            i = i + 2
        Else
            out = out & ch
            i = i + 1
        End If
    Loop
    SD_Unescape = out
End Function

' ---------- Journal abbreviations (app-managed panel) ----------
'
' The mapping table lives in the app (settings -> citation.journal_abbreviations);
' this panel toggles the current document's use flag and edits the same table, then
' Word re-renders citations with or without abbreviations.

Public Sub SD_JournalAbbreviations(control As IRibbonControl)
    SD_JournalAbbreviationFlow False
End Sub

Public Sub SD_JournalAbbreviationsFromScript()
    SD_JournalAbbreviationFlow True
End Sub

Private Sub SD_JournalAbbreviationFlow(ByVal silent As Boolean)
    On Error GoTo failed
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    Dim current As Boolean, accepted As Boolean, outcome As Integer
    current = SD_UseJournalAbbr()
    outcome = SD_JournalAbbreviationInApp(port, token, current, accepted)
    If outcome = 0 Then Exit Sub
    If outcome = -1 Then
        If silent Then
            SD_Log "journal abbreviation panel unavailable"
        Else
            SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        End If
        Exit Sub
    End If
    If accepted <> current Then
        SD_WriteVar VAR_USE_ABBR, IIf(accepted, "1", "0")
    End If
    If SD_HasCitations() Then
        If Not SD_RefreshNow() Then Exit Sub
    End If
    SD_Info SD_Msg("journal_abbr_done")
    Exit Sub
failed:
    SD_Fail "SD_JournalAbbreviationFlow failed: " & Err.Description
End Sub

Private Function SD_JournalAbbreviationInApp(ByVal port As Long, ByVal token As String, ByVal current As Boolean, ByRef accepted As Boolean) As Integer
    Dim body As String, resp As String, requestId As String, raw As String, status As String
    Dim elapsedMs As Long
    SD_JournalAbbreviationInApp = -1
    accepted = current
    body = "{""kind"":""journal-abbreviations"",""useJournalAbbreviations"":" & IIf(current, "true", "false") & "}"
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/requests", body)
    If Len(resp) = 0 Then
        SD_Log "journal abbreviation request failed: " & SD_LastError
        Exit Function
    End If
    requestId = SD_JsonString(resp, "id")
    If Len(requestId) = 0 Then Exit Function
    SD_Log "journal abbreviation request " & requestId
    Application.StatusBar = SD_Msg("journal_abbr_pick")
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
                accepted = SD_JsonBool(raw, "acceptedUseJournalAbbreviations", current)
                SD_JournalAbbreviationInApp = 1
                SD_Log "journal abbreviation accepted: " & CStr(accepted)
                Application.StatusBar = False
                Exit Function
            ElseIf status = "cancelled" Then
                SD_JournalAbbreviationInApp = 0
                Application.StatusBar = False
                Exit Function
            ElseIf status = "expired" Then
                Application.StatusBar = False
                Exit Function
            End If
        End If
    Loop
    Application.StatusBar = False
    SD_Log "journal abbreviation timed out"
End Function










