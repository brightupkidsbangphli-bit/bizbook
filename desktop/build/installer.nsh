!macro customInstall
  ; สร้าง shortcut ใหม่ให้ชี้ไปที่ไฟล์ไอคอน .ico ของโปรแกรมโดยตรง (ไอคอนเดียวกับ Mac)
  Delete "$DESKTOP\BizBook บัญชีกิจการ.lnk"
  CreateShortCut "$DESKTOP\BizBook บัญชีกิจการ.lnk" "$INSTDIR\BizBook.exe" "" "$INSTDIR\resources\bizbook.ico" 0
  Delete "$SMPROGRAMS\BizBook บัญชีกิจการ.lnk"
  CreateShortCut "$SMPROGRAMS\BizBook บัญชีกิจการ.lnk" "$INSTDIR\BizBook.exe" "" "$INSTDIR\resources\bizbook.ico" 0
  ; ล้างแคชไอคอนของ Windows ให้แสดงไอคอนใหม่ทันที
  nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  nsExec::Exec '"$SYSDIR\ie4uinit.exe" -ClearIconCache'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend
