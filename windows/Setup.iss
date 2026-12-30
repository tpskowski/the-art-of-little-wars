; Inputs (Stage, Arch, AppVersion and OutputName) come from tools/windows.mjs.
#define AppName "The Art of Little Wars"
#define Launcher "LittleWarsTray.exe"

[Setup]
AppId=TheArtOfLittleWars.Desktop
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppName}
AppPublisherURL=https://github.com/tpskowski/the-art-of-little-wars
AppUpdatesURL=https://github.com/tpskowski/the-art-of-little-wars/releases
VersionInfoVersion={#AppVersion}.0
DefaultDirName={localappdata}\Programs\{#AppName}
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
UsePreviousTasks=yes
UninstallDisplayIcon={app}\{#Launcher}
AppMutex=Local\TheArtOfLittleWars.Desktop
CloseApplications=no
WizardStyle=modern windows11 dynamic
WizardSizePercent=100,100
WizardResizable=no
WizardSmallImageFile={#Stage}\standard.png
Compression=lzma2
SolidCompression=yes
SetupIconFile={#Stage}\standard.ico
OutputBaseFilename={#OutputName}
MinVersion=10.0.17763
#if Arch == "arm64"
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#else
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
#endif

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked
Name: "startup"; Description: "Start the server in the system tray when I sign in"; Flags: unchecked

[Files]
Source: "{#Stage}\little-wars.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\{#Launcher}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\{#Launcher}.config"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\licenses\*"; DestDir: "{app}\licenses"; Flags: ignoreversion
Source: "{#Stage}\client\dist\*"; DestDir: "{app}\client\dist"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\{#Launcher}"; WorkingDir: "{app}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#Launcher}"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userstartup}\{#AppName}"; Filename: "{app}\{#Launcher}"; Parameters: "--startup"; WorkingDir: "{app}"; Tasks: startup

[InstallDelete]
Type: files; Name: "{userdesktop}\{#AppName}.lnk"; Tasks: not desktopicon
Type: files; Name: "{userstartup}\{#AppName}.lnk"; Tasks: not startup

[Run]
Filename: "{app}\{#Launcher}"; Description: "Open {#AppName}"; Flags: postinstall nowait skipifsilent

[Messages]
WizardSelectTasks=Startup and shortcuts
SelectTasksDesc=Choose how to open The Art of Little Wars.
SelectTasksLabel2=You can always open the app from the Start menu.
SetupAppRunningError=The Art of Little Wars is running. Wait for your changes to save, then right-click the soldier icon in the system tray and select Exit and stop server. Click OK to continue.
UninstallAppRunningError=The Art of Little Wars is running. Choose Exit and stop server from the system tray before uninstalling. Your library will be preserved.

[Code]
{ Inno's owner-drawn checklist clips the glyph at high DPI. Standalone
  checkboxes size the glyph and caption together. Keep the underlying list
  as the source of truth for /TASKS, remembered choices and the ready page. }
var
  DesktopOption, StartupOption, LaunchOption: TNewCheckBox;

procedure OptionChanged(Sender: TObject);
begin
  if Sender = DesktopOption then
    WizardForm.TasksList.Checked[0] := DesktopOption.Checked
  else if Sender = StartupOption then
    WizardForm.TasksList.Checked[1] := StartupOption.Checked
  else if Sender = LaunchOption then
    WizardForm.RunList.Checked[0] := LaunchOption.Checked;
end;

procedure ShowOption(var Box: TNewCheckBox; List: TNewCheckListBox; Index: Integer);
begin
  if Box = nil then begin
    Box := TNewCheckBox.Create(WizardForm);
    Box.Parent := List.Parent;
  end;
  Box.SetBounds(List.Left, List.Top + Index * ScaleY(28), List.Width, ScaleY(22));
  Box.Caption := List.Items[Index];
  Box.Checked := List.Checked[Index];
  Box.OnClick := @OptionChanged;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if WizardSilent then Exit;
  if (CurPageID = wpSelectTasks) and (WizardForm.TasksList.Items.Count = 2) then begin
    WizardForm.TasksList.Visible := False;
    ShowOption(DesktopOption, WizardForm.TasksList, 0);
    ShowOption(StartupOption, WizardForm.TasksList, 1);
  end;
  if (CurPageID = wpFinished) and (WizardForm.RunList.Items.Count = 1) then begin
    WizardForm.RunList.Visible := False;
    ShowOption(LaunchOption, WizardForm.RunList, 0);
  end;
end;
