; 红果短剧 单文件启动器：把应用载荷解压到本机固定目录（仅首次/升级时解压一次），然后直接启动
; v48：默认装到 D:\hongguo-desktop\app，别再占 C 盘；没有 D 盘（或不可写）自动退回原来的 C 盘用户目录
Unicode true
!include "LogicLib.nsh"
!include "WordFunc.nsh"
Name "红果短剧"
Caption "红果短剧"
BrandingText "红果短剧"
OutFile "/tmp/hongguo-launcher.exe"
Icon "/root/workspace/projects/4172042/app/build-icon.ico"
RequestExecutionLevel user
ShowInstDetails show
AutoCloseWindow true
!define APP_VER "1.8.74"
!define PAYLOAD "/root/workspace/projects/4172042/app/dist/app-payload.7z"
Var AppDir
Var LegacyDir
Var CurVer
Var NeedExtract
Var Err
Var Try
Var ChkExe
Var Locked
Var LogFile
; v56：安装过程写日志（与主程序同一个文件：%APPDATA%\hongguo-desktop\update-diag.txt），
; 万一装不上，能一眼看出卡在「等旧程序退出」「解压」「启动」哪一步
!macro UPDLOG MSG
  Push $9
  ClearErrors
  CreateDirectory "$APPDATA\hongguo-desktop"
  FileOpen $9 "$LogFile" a
  ${IfNot} ${Errors}
    FileWrite $9 "[launcher] ${MSG}$\r$\n"
    FileClose $9
  ${EndIf}
  Pop $9
!macroend
Function .onInit
  InitPluginsDir
  ; v107：单实例锁——自动更新和手动双击同时跑时，会互相删掉对方解压一半的文件（1.8.70 真机翻车根因之一）
  System::Call 'kernel32::CreateMutexA(i 0, i 0, t "hongguo-launcher-single") i .r1 ?e'
  Pop $0
  ${If} $0 != 0
    Abort
  ${EndIf}
  ; 旧版默认位置（C 盘），只用于兜底和装好后清理
  StrCpy $LegacyDir "$LOCALAPPDATA\hongguo-desktop\app"
  ; 新版默认位置：D 盘
  StrCpy $AppDir "D:\hongguo-desktop\app"
  ClearErrors
  CreateDirectory "$AppDir"
  ${If} ${Errors}
    StrCpy $AppDir "$LegacyDir"
  ${Else}
    ; 目录建出来了，再确认真能写（D 盘是光驱/只读盘时也会在这里被挡下）
    ClearErrors
    FileOpen $0 "$AppDir\.wtest" w
    ${If} ${Errors}
      StrCpy $AppDir "$LegacyDir"
    ${Else}
      FileClose $0
      Delete "$AppDir\.wtest"
    ${EndIf}
  ${EndIf}
  CreateDirectory "$AppDir"
  StrCpy $CurVer ""
  IfFileExists "$AppDir\app-version.txt" 0 +4
    FileOpen $0 "$AppDir\app-version.txt" r
    FileRead $0 $CurVer
    FileClose $0
  ; v54：已经装好同版本或更高版本（比如自动更新过），就别再解压覆盖，直接启动
  ; v107：光看版本号不够——1.8.70 真机翻车：解压被打断后 app-version.txt 残留 1.8.70，
  ; 但程序文件不完整，启动器误判「已装好」静默启动一个坏程序，双击就像没反应。
  ; 现在还要求主程序 exe 和 resources\app.asar 都在，缺一个就当没装好，重新解压。
  StrCpy $NeedExtract "1"
  ${If} $CurVer == "${APP_VER}"
  ${AndIf} $CurVer != ""
  ${AndIf} ${FileExists} "$AppDir\*.exe"
  ${AndIf} ${FileExists} "$AppDir\resources\app.asar"
    StrCpy $NeedExtract "0"
  ${ElseIf} $CurVer != ""
    ${VersionCompare} "$CurVer" "${APP_VER}" $R0
    ${If} $R0 == 1
      StrCpy $NeedExtract "0"
    ${EndIf}
  ${EndIf}
  ${If} $NeedExtract == "0"
    SetSilent silent
  ${EndIf}
  StrCpy $LogFile "$APPDATA\hongguo-desktop\update-diag.txt"
  !insertmacro UPDLOG "start ver=${APP_VER} cur=$CurVer needExtract=$NeedExtract"
FunctionEnd
Page instfiles
Section "Run"
  DetailPrint "安装位置：$AppDir"
  ${If} $NeedExtract == "1"
    DetailPrint "第一次打开（或升级后）需要先解压运行文件，大约十几秒，请稍等…"
    ; v56：先把载荷放到临时目录（只做一次），再等旧程序放开文件、再覆盖解压（失败会重试）
    SetCompress off
    File /oname=$PLUGINSDIR\app.7z "${PAYLOAD}"
    SetCompress auto
    !insertmacro UPDLOG "payload ready"
    ; 等旧版程序退出、放开 exe 文件（最多 120 次 × 500ms = 60 秒）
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
    ${AndIf} $Try < 120
      IntOp $Try $Try + 1
      Sleep 500
      Goto WaitLock
    ${EndIf}
    !insertmacro UPDLOG "wait-lock done tries=$Try locked=$Locked"
    DetailPrint "正在解压运行文件…"
    StrCpy $Try 0
  ExtractRetry:
    IntOp $Try $Try + 1
    ; v107：先解压到暂存目录，校验完整后再换名生效——解压被打断也绝不弄坏旧版
    RMDir /r "$AppDir.new"
    CreateDirectory "$AppDir.new"
    SetOutPath "$AppDir.new"
    Nsis7z::Extract "$PLUGINSDIR\app.7z"
    Pop $Err
    StrCpy $R9 "ok"
    ${If} $Err != ""
      StrCpy $R9 "err=$Err"
    ${EndIf}
    ${IfNot} ${FileExists} "$AppDir.new\resources\app.asar"
      StrCpy $R9 "asar-missing $R9"
    ${EndIf}
    ${If} $R9 != "ok"
      !insertmacro UPDLOG "extract fail try=$Try $R9"
      ${If} $Try < 5
        Sleep 1500
        Goto ExtractRetry
      ${EndIf}
      ; v107：放弃时清掉暂存残留，旧版完好照常能用，不再留下半成品
      SetOutPath "$PLUGINSDIR"
      RMDir /r "$AppDir.new"
      !insertmacro UPDLOG "extract give up, old version intact"
      ${IfNot} ${Silent}
        MessageBox MB_OK|MB_ICONSTOP "解压失败：$Err$\n请先关闭正在运行的红果短剧，确认磁盘空间足够后重试。"
      ${EndIf}
      Abort
    ${EndIf}
    !insertmacro UPDLOG "extract ok tries=$Try"
    ; 换名生效：先释放暂存目录占用，再删旧目录、换名（失败重试）
    SetOutPath "$PLUGINSDIR"
    StrCpy $Try 0
  RenameRetry:
    IntOp $Try $Try + 1
    RMDir /r "$AppDir"
    Rename "$AppDir.new" "$AppDir"
    ${If} ${Errors}
      !insertmacro UPDLOG "rename fail try=$Try"
      ${If} $Try < 5
        Sleep 1500
        Goto RenameRetry
      ${EndIf}
      ; v107：换名失败兜底——退回老路，直接把 7z 解压进旧目录（此时旧目录多半已被删空）
      !insertmacro UPDLOG "rename give up, fallback to in-place extract"
      RMDir /r "$AppDir.new"
      CreateDirectory "$AppDir"
      SetOutPath "$AppDir"
      Nsis7z::Extract "$PLUGINSDIR\app.7z"
      Pop $Err
      ${If} $Err != ""
        !insertmacro UPDLOG "fallback extract fail err=$Err"
        ${IfNot} ${Silent}
          MessageBox MB_OK|MB_ICONSTOP "安装失败：$Err$\n请先关闭正在运行的红果短剧，确认磁盘空间足够后重试。"
        ${EndIf}
        Abort
      ${EndIf}
      !insertmacro UPDLOG "fallback extract ok"
    ${EndIf}
    FileOpen $0 "$AppDir\app-version.txt" w
    FileWrite $0 "${APP_VER}"
    FileClose $0
    ; 新版装在 D 盘：C 盘的旧运行文件搬走后就删掉，别白占 C 盘（用户数据由主程序自己搬）
    ${If} $AppDir != $LegacyDir
      ${If} ${FileExists} "$LegacyDir\app-version.txt"
        DetailPrint "清理 C 盘的旧运行文件…"
        RMDir /r "$LegacyDir"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ; 用通配符找主程序，避免任何路径编码问题
  StrCpy $1 ""
  FindFirst $0 $2 "$AppDir\*.exe"
  ${If} $2 != ""
    StrCpy $1 "$AppDir\$2"
  ${EndIf}
  FindClose $0
  ${If} $1 == ""
    StrCpy $1 "$AppDir\红果短剧电脑版.exe"
  ${EndIf}
  ; v108：主程序改名后旧桌面快捷方式会失效——每次启动器跑完都刷新桌面快捷方式，指向当前主程序
  ${If} $1 != ""
    SetOutPath "$AppDir"
    Delete "$DESKTOP\红果短剧.lnk"
    CreateShortCut "$DESKTOP\红果短剧电脑版.lnk" "$1"
  ${EndIf}
  Exec '"$1"'
  !insertmacro UPDLOG "exec ok"
SectionEnd
