/*
 * aumid.nsh - write/clear a shortcut's System.AppUserModel.ID from pure NSIS script.
 *
 * Why: electron-builder's NSIS templates call the WinShell plug-in for this, but
 * WinShell only carries a "Freeware" tag upstream - no license text, no source -
 * so redistributing that DLL has no permission basis. This file replaces those
 * calls with the public Windows shell API, driven by the System plug-in that ships
 * with NSIS, plus the official Win\COM.nsh / Win\Propkey.nsh interface definitions:
 *
 *   CLSID_ShellLink -> IPersistFile::Load
 *                   -> IPropertyStore::SetValue(PKEY_AppUserModel_ID)
 *                   -> IPropertyStore::Commit -> IPersistFile::Save
 *
 * Interface (no macro arguments are used; values are passed in registers, which
 * keeps the string quoting inside System::Call unambiguous):
 *
 *   StrCpy $R8 "<shortcut .lnk>"
 *   StrCpy $R9 "<AppUserModelID>"
 *   ${StudiandaSetLnkAUMI}
 *
 *   StrCpy $R8 "<shortcut .lnk>"
 *   ${StudiandaClearLnkAUMI}
 *
 *   StrCpy $R9 "<AppUserModelID>"
 *   ${StudiandaUnregisterAUMID}
 *
 * No binary is shipped and no third-party code is redistributed: script only,
 * using COM bindings that NSIS itself provides (zlib/libpng license).
 */

!ifndef __STUDIANDA_AUMID_NSH__
!define __STUDIANDA_AUMID_NSH__

!include LogicLib.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh

!define STUDIANDA_STGM_READWRITE 2
!define STUDIANDA_AUMID_BUFSIZE 1024

/* ${StudiandaSetLnkAUMI}: $R8 = .lnk path, $R9 = AppUserModelID. */
!macro StudiandaSetLnkAUMI
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} R1 ""
  ${If} $R1 P<> 0
    ${IUnknown::QueryInterface} $R1 '("${IID_IPersistFile}",.R3)'
    ${If} $R3 P<> 0
      ${IPersistFile::Load} $R3 '("$R8",${STUDIANDA_STGM_READWRITE})'
      ${IUnknown::QueryInterface} $R1 '("${IID_IPropertyStore}",.R4)'
      ${If} $R4 P<> 0
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.R5'
        System::Call '*(&w${STUDIANDA_AUMID_BUFSIZE} "$R9")p.R6'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_LPWSTR},,l $R6)p.R7'
        System::Call '$R4->6(p,p)i.R2($R5,$R7)'
        System::Call '$R4->7()i.R2'
        System::Call '$R3->6(w,i)i.R2("$R8",1)'
        System::Free $R5
        System::Free $R6
        System::Free $R7
      ${EndIf}
      ${IUnknown::Release} $R3 ''
    ${EndIf}
    ${IUnknown::Release} $R1 ''
  ${EndIf}
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
!macroend

/* ${StudiandaClearLnkAUMI}: $R8 = .lnk path. */
!macro StudiandaClearLnkAUMI
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} R1 ""
  ${If} $R1 P<> 0
    ${IUnknown::QueryInterface} $R1 '("${IID_IPersistFile}",.R3)'
    ${If} $R3 P<> 0
      ${IPersistFile::Load} $R3 '("$R8",${STUDIANDA_STGM_READWRITE})'
      ${IUnknown::QueryInterface} $R1 '("${IID_IPropertyStore}",.R4)'
      ${If} $R4 P<> 0
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.R5'
        System::Call '*${SYSSTRUCT_PROPVARIANT}(0,,i 0)p.R7'
        System::Call '$R4->6(p,p)i.R2($R5,$R7)'
        System::Call '$R4->7()i.R2'
        System::Call '$R3->6(w,i)i.R2("$R8",1)'
        System::Free $R5
        System::Free $R7
      ${EndIf}
      ${IUnknown::Release} $R3 ''
    ${EndIf}
    ${IUnknown::Release} $R1 ''
  ${EndIf}
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
!macroend

/* ${StudiandaUnregisterAUMID}: $R9 = AppUserModelID. */
!macro StudiandaUnregisterAUMID
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\$R9"
!macroend

/* Allow ${StudiandaXxx} invocation form. */
!define StudiandaSetLnkAUMI "!insertmacro StudiandaSetLnkAUMI"
!define StudiandaClearLnkAUMI "!insertmacro StudiandaClearLnkAUMI"
!define StudiandaUnregisterAUMID "!insertmacro StudiandaUnregisterAUMID"

!endif ; __STUDIANDA_AUMID_NSH__


/* 安装时初始化 appId marker 与 owner token（分文件，避免换行解析）；覆盖安装复用已有 token。 */
!macro customInstall
  ; Word 加载项模板不再由安装器静默复制到 STARTUP（宏 + 启动目录属于用户安全设置）。
  ; 只有用户在「设置 → Word 集成」阅读说明并点击启用后，应用才安装/更新模板；卸载仍会清理本应用装的那份。

  ReadRegStr $2 HKCU "Software\com.studianda.app" "OwnerToken"
  IfFileExists "$APPDATA\Studianda\.studianda-owner" 0 studianda_install_prepare
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner" r
  FileRead $0 $1
  FileClose $0
  StrCmp $1 "com.studianda.app" 0 studianda_install_done
studianda_install_prepare:
  IfFileExists "$APPDATA\Studianda\.studianda-owner-token" 0 studianda_install_write
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner-token" r
  FileRead $0 $3
  FileClose $0
  StrCmp $3 "" studianda_install_write
  StrCmp $3 $2 0 studianda_install_write
  Goto studianda_install_done
studianda_install_write:
  CreateDirectory "$APPDATA\Studianda"
  StrCmp $2 "" 0 studianda_install_write_files
  System::Call 'kernel32::GetTickCount()i.R0'
  System::Call 'kernel32::GetCurrentProcessId()i.R1'
  StrCpy $2 "$R0-$R1-$INSTDIR"
studianda_install_write_files:
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner" w
  FileWrite $0 "com.studianda.app"
  FileClose $0
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner-token" w
  FileWrite $0 "$2"
  FileClose $0
  WriteRegStr HKCU "Software\com.studianda.app" "OwnerToken" "$2"

studianda_install_done:
!macroend

/*
 * 卸载清理：appId marker + token 文件 + 注册表 token 三方一致时，才认为是本安装的数据。
 *
 * 两问分别决定：
 *   1) 是否删除本机设置和加密保存的 API 密钥（选「是」会清理整个 %APPDATA%\Studianda）；
 *   2) 保留设置时，是否删除内置 PI 与 agent 运行时数据（agent-runtime、agent-workspace）。
 * 资料目录和用户自己的 DSH 安装/配置始终不动；静默卸载（自动更新）完全不清理。
 */
!macro customUnInstall
  ; Word 加载项与勘读同生命周期：删除 STARTUP 模板和桥接文件。
  ; Word 正在运行时会占用模板，交给重启后删除；桥接文件带本机 token，必须删。
  ; Word add-in cleanup is done by the app itself: it compares the STARTUP template
  ; hash with the bundled template and only deletes our own file. This keeps a
  ; same-named template from another plugin/source untouched.
  IfFileExists "$INSTDIR\Studianda.exe" 0 studianda_uninstall_word_addin_skip
  ExecWait '"$INSTDIR\Studianda.exe" --uninstall-word-addin'
studianda_uninstall_word_addin_skip:

  IfSilent studianda_uninstall_done
  IfFileExists "$APPDATA\Studianda\.studianda-owner" 0 studianda_uninstall_unknown
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner" r
  FileRead $0 $1
  FileClose $0
  StrCmp $1 "com.studianda.app" 0 studianda_uninstall_unknown
  IfFileExists "$APPDATA\Studianda\.studianda-owner-token" 0 studianda_uninstall_unknown
  FileOpen $0 "$APPDATA\Studianda\.studianda-owner-token" r
  FileRead $0 $2
  FileClose $0
  StrCmp $2 "" studianda_uninstall_unknown
  ReadRegStr $3 HKCU "Software\com.studianda.app" "OwnerToken"
  StrCmp $3 "" studianda_uninstall_unknown
  StrCmp $2 $3 0 studianda_uninstall_unknown

  ; 问题 1：删除设置与加密密钥（清理整个 userData）。非「是」一律走保守分支。
  MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除本机设置和加密保存的 API 密钥？$\r$\n资料库文件和用户自己的 DSH 配置不会被删除。" IDYES studianda_uninstall_erase_all
  Goto studianda_uninstall_keep
studianda_uninstall_erase_all:
  RMDir /r "$APPDATA\Studianda"
  DeleteRegKey HKCU "Software\com.studianda.app"
  Goto studianda_uninstall_done

  ; 问题 2：保留设置时，单独询问是否删除内置 PI 及 agent 运行时数据。
studianda_uninstall_keep:
  IfFileExists "$APPDATA\Studianda\agent-runtime\*.*" 0 studianda_uninstall_check_workspace
  Goto studianda_uninstall_ask_runtime
studianda_uninstall_check_workspace:
  IfFileExists "$APPDATA\Studianda\agent-workspace\*.*" 0 studianda_uninstall_done
studianda_uninstall_ask_runtime:
  MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除内置 PI 及其运行时数据？$\r$\n（agent-runtime 与 agent-workspace：PI 程序、PI/DSH 会话记录与工作区）$\r$\n选「否」会保留，重新安装后可继续使用。" IDYES studianda_uninstall_erase_runtime
  Goto studianda_uninstall_done
studianda_uninstall_erase_runtime:
  RMDir /r "$APPDATA\Studianda\agent-runtime"
  RMDir /r "$APPDATA\Studianda\agent-workspace"
  Goto studianda_uninstall_done

studianda_uninstall_unknown:
  MessageBox MB_OK|MB_ICONINFORMATION "未找到 Studianda 所有权标记或 token 不匹配，未删除任何用户数据。"
studianda_uninstall_done:
!macroend