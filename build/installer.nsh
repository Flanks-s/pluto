; S0402-05 (lane pack): included into electron-builder's NSIS script (electron-builder.config.cjs nsis.include).
;
; The one-click per-user installer puts the app in $LOCALAPPDATA\Programs\<package.json name> unless
; HKCU\${INSTALL_REGISTRY_KEY} InstallLocation names a folder (installer.nsi .onInit -> preInit, then
; multiUser.nsh setInstallModePerUser). The agreed folder is ...\Programs\Pluto, so a new install records it first.
; An install that already has a folder keeps it: the old-version uninstall reads the same value to find the old
; files (include/installUtil.nsh `_?=$installationDir`). The uninstaller deletes the key, so the next install is new.
; BUILD_UNINSTALLER: electron-builder runs .onInit on the build machine to write the uninstaller; nothing there.

!macro preInit
  !ifndef BUILD_UNINSTALLER
    Push $0
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $0 == ""
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Pluto"
    ${endif}
    Pop $0
  !endif
!macroend
