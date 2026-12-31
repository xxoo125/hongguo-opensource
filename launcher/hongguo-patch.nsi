; 红果短剧 轻量更新补丁（v60）：只替换 resources\app.asar（约 15MB，压缩后几 MB），
; 不动 Electron 运行文件，几秒钟装完。主程序下载后以 /S 静默运行本补丁。
Unicode true
!include "LogicLib.nsh"
!include "WordFunc.nsh"
Name "红果短剧 更新"
Caption "红果短剧 更新"
BrandingText "红果短剧"
OutFile "/tmp/hongguo-patch.exe"
Icon "/root/workspace/projects/4172042/app/build-icon.ico"
RequestExecutionLevel user
ShowInstDetails show
AutoCloseWindow true
SetCompressor /SOLID lzma
!define APP_VER "1.8.74"
!define PATCHASAR "/root/workspace/projects/4172042/app/dist/win-unpacked/resources/app.asar"
Var AppDir
Var LegacyDir
Var CurVer
Var NeedCopy
Var ChkExe
Var Locked
Var Try
Var LogFile
!macro UPDLOG MSG
  Push $9
  ClearErrors
  CreateDirectory "$APPDATA\hongguo-desktop"
  FileOpen $9 "$LogFile" a
  ${IfNot} ${Errors}
    FileWrite $9 "[patch] ${MSG}$\r$\n"
    FileClose $9
  ${EndIf}
  Pop $9
!macroend
Function .onInit
  InitPluginsDir
  ; v107：单实例锁，与启动器共用同一把，防止补丁和完整包同时跑互相覆盖
  System::Call 'kernel32::CreateMutexA(i 0, i 0, t "hongguo-launcher-single") i .r1 ?e'
  Pop $0
  ${If} $0 != 0
    Abort
  ${EndIf}
  StrCpy $LegacyDir "$LOCALAPPDATA\hongguo-desktop\app"
  StrCpy $AppDir "D:\hongguo-desktop\app"
  ClearErrors
  CreateDirectory "$AppDir"
  ${If} ${Errors}
    StrCpy $AppDir "$LegacyDir"
  ${Else}
    ClearErrors
    FileOpen $0 "$AppDir\.wtest" w
    ${If} ${Errors}
      StrCpy $AppDir "$LegacyDir"
    ${Else}
      FileClose $0
      Delete "$AppDir\.wtest"
    ${EndIf}
  ${EndIf}
  StrCpy $CurVer ""
  IfFileExists "$AppDir\app-version.txt" 0 +4
    FileOpen $0 "$AppDir\app-version.txt" r
    FileRead $0 $CurVer
    FileClose $0
  StrCpy $NeedCopy "1"
  ${If} $CurVer == "${APP_VER}"
  ${AndIf} $CurVer != ""
    StrCpy $NeedCopy "0"
  ${ElseIf} $CurVer != ""
    ${VersionCompare} "$CurVer" "${APP_VER}" $R0
    ${If} $R0 == 1
      StrCpy $NeedCopy "0"
    ${EndIf}
  ${EndIf}
  StrCpy $LogFile "$APPDATA\hongguo-desktop\update-diag.txt"
  !insertmacro UPDLOG "start ver=${APP_VER} cur=$CurVer needCopy=$NeedCopy"
FunctionEnd
Section "Patch"
  ${If} $NeedCopy == "1"
    ; 等旧程序退出、放开 exe（最多 300 次 x 200ms = 60 秒）
    StrCpy $Try 0
  WaitLock:
    StrCpy $ChkExe ""
    FindFirst $0 $2 "$AppDir\*.exe"
    ${If} $2 != ""
      StrCpy $ChkExe "$AppDir\$2"
    ${EndIf}
    FindClose $0
    StrCpy $Locked 0
    ${If} $ChkExe != ""
      ClearErrors
      FileOpen $3 "$ChkExe" a
      ${If} ${Errors}
        StrCpy $Locked 1
      ${Else}
        FileClose $3
      ${EndIf}
    ${EndIf}
    ${If} $Locked == 1
    ${AndIf} $Try < 300
      IntOp $Try $Try + 1
      Sleep 200
      Goto WaitLock
    ${EndIf}
    !insertmacro UPDLOG "wait-lock done tries=$Try locked=$Locked"
    CreateDirectory "$AppDir\resources"
    ; 覆盖旧 app.asar：还被占用就等一会儿重试
    StrCpy $Try 0
  CopyRetry:
    IntOp $Try $Try + 1
    Delete "$AppDir\resources\app.asar"
    IfFileExists "$AppDir\resources\app.asar" 0 CopyGo
      Sleep 300
      ${If} $Try < 40
        Goto CopyRetry
      ${EndIf}
  CopyGo:
    SetOutPath "$AppDir\resources"
    File "${PATCHASAR}"
    !insertmacro UPDLOG "copy app.asar tries=$Try"
    FileOpen $0 "$AppDir\app-version.txt" w
    FileWrite $0 "${APP_VER}"
    FileClose $0
    !insertmacro UPDLOG "version file written ${APP_VER}"
  ${EndIf}
  ; 用通配符找主程序，避免路径编码问题
  StrCpy $1 ""
  FindFirst $0 $2 "$AppDir\*.exe"
  ${If} $2 != ""
    StrCpy $1 "$AppDir\$2"
  ${EndIf}
  FindClose $0
  ${If} $1 == ""
    StrCpy $1 "$AppDir\红果短剧电脑版.exe"
  ${EndIf}
  Exec '"$1"'
  !insertmacro UPDLOG "exec ok"
SectionEnd
