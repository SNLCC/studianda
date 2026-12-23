Attribute VB_Name = "StudiandaQueue"
Option Explicit

' P2: Word-side queued actions ("one sentence typesetting").
'
' An agent (in-app assistant or external MCP host) queues a typeset-profile action in Core.
' Word polls that queue when the user switches to Word / opens a document (SDAppEvents),
' or when the user clicks the ribbon entry for queued actions. On a hit it shows one
' confirmation dialog, then applies through the existing template-library path
' (snapshot + revert still work).
'
' ASCII only: VBA import is unreliable with non-ASCII bytes (see build.ps1).

Private gQueueBusy As Boolean
' True while the poll runs from an automatic event (AutoExec/AutoOpen/AutoNew):
' failures must only be logged, never surfaced as a modal MsgBox that blocks
' Word startup. The ribbon entry keeps its dialog.
Private gQueueFromEvent As Boolean

' Event entry point: cheap guard, then poll. Errors never propagate into Word's event loop.
Public Sub SD_QueuePoke()
    On Error Resume Next
    If gQueueBusy Then Exit Sub
    Dim port As Long, token As String
    If Not SD_GetRuntime(port, token) Then
        SD_Log "queue poke: no runtime"
        Exit Sub
    End If
    gQueueBusy = True
    gQueueFromEvent = True
    SD_QueueProcess port, token
    gQueueFromEvent = False
    gQueueBusy = False
End Sub

' Ribbon: manual "receive queued task" entry (fallback when no event fired yet).
Public Sub SD_ProcessQueuedActions(control As IRibbonControl)
    SD_QueuePokeNow
End Sub

' Script/E2E entry: same as the ribbon action, no UI prompts when SD_SetSilent was called.
Public Sub SD_ProcessQueuedActionsFromScript()
    SD_QueuePokeNow
End Sub

Private Sub SD_QueuePokeNow()
    Dim port As Long, token As String
    On Error GoTo failed
    If Not SD_GetRuntime(port, token) Then
        SD_Fail SD_Msg("open_studianda") & vbCrLf & SD_Diagnosis()
        Exit Sub
    End If
    If gQueueBusy Then Exit Sub
    gQueueBusy = True
    gQueueFromEvent = False
    SD_QueueProcess port, token
    gQueueBusy = False
    Exit Sub
failed:
    gQueueBusy = False
    SD_Fail "SD_ProcessQueuedActions failed: " & Err.Description
End Sub

Private Sub SD_QueueProcess(ByVal port As Long, ByVal token As String)
    Dim doc As Document
    Dim body As String
    Dim resp As String
    Dim actionId As String
    Dim title As String
    Dim summary As String
    Dim filePath As String
    Dim applyJson As String
    Dim result As String
    Dim answer As Long
    On Error GoTo failed
    ' AutoExec fires before any document exists; the check below needs the
    ' document name, so with zero documents there is simply nothing to poll.
    ' (Set doc = ActiveDocument would raise here and pop a modal at startup.)
    If Documents.Count = 0 Then
        SD_Log "queue poke: no open document"
        Exit Sub
    End If
    Set doc = ActiveDocument
    body = "{""documentName"":""" & SD_JsonEscape(doc.Name) & """," & SD_CurrentFormatJson(doc) & "}"
    resp = SD_Http(port, token, "POST", "/api/v1/word-addin/actions/check", body)
    If Len(resp) = 0 Then Exit Sub
    If Not SD_JsonBool(resp, "hasAction", False) Then
        SD_Log "queue poke: no action"
        Exit Sub
    End If
    actionId = SD_JsonString(resp, "actionId")
    title = SD_JsonString(resp, "title")
    summary = SD_JsonString(resp, "summary")
    filePath = SD_JsonString(resp, "filePath")
    If Len(actionId) = 0 Or Len(filePath) = 0 Then Exit Sub
    If Not gAutoConfirm Then
        answer = MsgBox(title & vbCrLf & vbCrLf & summary & vbCrLf & vbCrLf & _
            SD_Msg("queue_confirm") & vbCrLf & "[" & doc.Name & "]", vbYesNo + vbQuestion, "Studianda")
        If answer <> vbYes Then
            SD_Http port, token, "POST", "/api/v1/word-addin/actions/" & actionId & "/result", "{""status"":""skipped""}"
            Exit Sub
        End If
    End If
    applyJson = SD_QueueField(resp, "apply")
    If Len(applyJson) = 0 Then Exit Sub
    result = "{""filePath"":""" & SD_JsonEscape(filePath) & """,""mode"":""copy-sections"",""coverMode"":""none"",""apply"":" & applyJson & "}"
    SD_ApplyLibraryTemplate filePath, "copy-sections", result
    SD_Http port, token, "POST", "/api/v1/word-addin/actions/" & actionId & "/result", "{""status"":""applied""}"
    Application.StatusBar = False
    SD_Log "queued action applied: " & actionId
    Exit Sub
failed:
    SD_Log "queued action failed: [" & Err.Number & "] " & Err.Description
    If Len(actionId) > 0 Then
        SD_Http port, token, "POST", "/api/v1/word-addin/actions/" & actionId & "/result", _
            "{""status"":""failed"",""message"":""" & SD_JsonEscape(Err.Description) & """}"
    End If
    If gQueueFromEvent Then Exit Sub
    ' Manual run: show the reason. Err.Number makes empty-description COM errors diagnosable.
    SD_Fail "SD_QueueProcess failed: " & Err.Description
End Sub

' Extract the nested JSON object for a key (balanced braces, strings skipped). "" when missing.
Private Function SD_QueueField(ByVal json As String, ByVal key As String) As String
    Dim needle As String
    Dim p As Long
    Dim rest As String
    Dim depth As Long
    Dim i As Long
    Dim ch As String
    needle = """" & key & """:"
    p = InStr(json, needle)
    If p = 0 Then Exit Function
    rest = Mid$(json, p + Len(needle))
    rest = Trim$(rest)
    If Len(rest) = 0 Then Exit Function
    If Left$(rest, 1) <> "{" Then Exit Function
    depth = 0
    i = 1
    Do While i <= Len(rest)
        ch = Mid$(rest, i, 1)
        If ch = """" Then
            i = SD_QueueSkipString(rest, i)
        ElseIf ch = "{" Then
            depth = depth + 1
        ElseIf ch = "}" Then
            depth = depth - 1
            If depth = 0 Then
                SD_QueueField = Left$(rest, i)
                Exit Function
            End If
        End If
        i = i + 1
    Loop
End Function

Private Function SD_QueueSkipString(ByVal text As String, ByVal startAt As Long) As Long
    Dim i As Long
    i = startAt + 1
    Do While i <= Len(text)
        If Mid$(text, i, 1) = "\" Then
            i = i + 2
        ElseIf Mid$(text, i, 1) = """" Then
            SD_QueueSkipString = i
            Exit Function
        Else
            i = i + 1
        End If
    Loop
    SD_QueueSkipString = i
End Function
