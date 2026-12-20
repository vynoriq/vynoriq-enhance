; Our updater (electron/updater.cjs) keeps its own download, so do not leave electron-builder's copy of the installer on the user's PC.
!macro customInstall
  SetShellVarContext current
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\vynoriq-enhance-updater"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend
!macro customUnInstall
  SetShellVarContext current
  Delete "$LOCALAPPDATA\vynoriq-enhance-updater\installer.exe"
  RMDir "$LOCALAPPDATA\vynoriq-enhance-updater"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend
