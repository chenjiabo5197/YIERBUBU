!macro NSIS_HOOK_POSTINSTALL
  Push $0
  ClearErrors
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --migrate-game-mode-autostart' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    DetailPrint "Game-mode autostart migration will be retried at the next elevated launch."
  ${EndIf}
  ClearErrors
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} ${Silent}
    ${OrIf} $PassiveMode = 1
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --cleanup-game-mode-autostart --no-elevation-prompt'
    ${Else}
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --cleanup-game-mode-autostart'
    ${EndIf}
  ${EndIf}
!macroend
