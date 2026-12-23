Option Explicit
Dim word, doc, vbp, i, j, k, pos, dotm, tempDotm, messagesPath, importPath, extraPath, componentName, removeNames
If WScript.Arguments.Count < 4 Then
  WScript.Echo "usage: vba-build.vbs <dotm> <tempDotm> <messages.bas> <import.bas>"
  WScript.Quit 2
End If
dotm = WScript.Arguments(0)
tempDotm = WScript.Arguments(1)
messagesPath = WScript.Arguments(2)
importPath = WScript.Arguments(3)

On Error Resume Next
Set word = CreateObject("Word.Application")
If Err.Number <> 0 Then
  WScript.Echo "create Word failed: " & Err.Number & " " & Err.Description
  WScript.Quit 1
End If
word.Visible = False
word.DisplayAlerts = 0
word.AutomationSecurity = 1
Set doc = word.Documents.Open(dotm, False, False, False)
If Err.Number <> 0 Then
  WScript.Echo "open failed: " & Err.Number & " " & Err.Description
  word.Quit
  WScript.Quit 1
End If
WScript.Echo "opened readOnly=" & doc.ReadOnly
Set vbp = doc.VBProject
If Err.Number <> 0 Then
  WScript.Echo "VBProject access failed: " & Err.Number & " " & Err.Description
  doc.Close 0
  word.Quit
  WScript.Quit 1
End If
vbp.VBComponents.Remove vbp.VBComponents.Item("Studianda")
If Err.Number <> 0 Then
  WScript.Echo "remove failed: " & Err.Number & " " & Err.Description
  doc.Close 0
  word.Quit
  WScript.Quit 1
End If
For i = vbp.VBComponents.Count To 1 Step -1
  If vbp.VBComponents.Item(i).Name = "StudiandaMessages" Then
    vbp.VBComponents.Remove vbp.VBComponents.Item(i)
  End If
Next
vbp.VBComponents.Import messagesPath
If Err.Number <> 0 Then
  WScript.Echo "import messages failed: " & Err.Number & " " & Err.Description
  doc.Close 0
  word.Quit
  WScript.Quit 1
End If
WScript.Echo "imported messages"
vbp.VBComponents.Import importPath
If Err.Number <> 0 Then
  WScript.Echo "import module failed: " & Err.Number & " " & Err.Description
  doc.Close 0
  word.Quit
  WScript.Quit 1
End If
WScript.Echo "imported module"
For i = 4 To WScript.Arguments.Count - 1
  extraPath = WScript.Arguments(i)
  If LCase(Left(extraPath, 7)) = "remove:" Then
    removeNames = Split(Mid(extraPath, 8), ",")
    For k = 0 To UBound(removeNames)
      For j = vbp.VBComponents.Count To 1 Step -1
        If vbp.VBComponents.Item(j).Name = Trim(removeNames(k)) Then
          vbp.VBComponents.Remove vbp.VBComponents.Item(j)
        End If
      Next
    Next
    WScript.Echo "removed stale components " & Mid(extraPath, 8)
  Else
  componentName = extraPath
  pos = InStrRev(componentName, "\")
  If pos > 0 Then componentName = Mid(componentName, pos + 1)
  If LCase(Right(componentName, 4)) = ".bas" Then componentName = Left(componentName, Len(componentName) - 4)
  If LCase(Right(componentName, 4)) = ".cls" Then componentName = Left(componentName, Len(componentName) - 4)
  For j = vbp.VBComponents.Count To 1 Step -1
    If vbp.VBComponents.Item(j).Name = componentName Then
      vbp.VBComponents.Remove vbp.VBComponents.Item(j)
    End If
  Next
  vbp.VBComponents.Import extraPath
  If Err.Number <> 0 Then
    WScript.Echo "import extra module failed: " & Err.Number & " " & Err.Description
    doc.Close 0
    word.Quit
    WScript.Quit 1
  End If
  WScript.Echo "imported extra module " & componentName
  End If
Next
doc.SaveAs2 tempDotm, 15
If Err.Number <> 0 Then
  WScript.Echo "saveas failed: " & Err.Number & " " & Err.Description
  doc.Close 0
  word.Quit
  WScript.Quit 1
End If
WScript.Echo "saved temp"
doc.Close 0
word.Quit
WScript.Echo "done"
