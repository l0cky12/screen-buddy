; Saved provider keys live in Credential Manager, outside the app data folder.
; Remove them when the user ticks "Delete the application data". The names match
; `entry` in src/keys.rs.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    nsExec::Exec 'cmdkey /delete:"Screen Buddy/openai"'
    Pop $0
    nsExec::Exec 'cmdkey /delete:"Screen Buddy/anthropic"'
    Pop $0
  ${EndIf}
!macroend
