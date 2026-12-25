<#
  Counts mouse clicks during the clean-machine run. run-in-sandbox.ps1 starts it hidden and stops
  it at the end; summarize.ps1 adds the clicks to each step.

  One line per left or right click: "<utc time> click <button> <process>", where <process> is the
  program in front when the click happened (screen-buddy, msedge, ScreenBuddy-setup, ...). No
  positions, window titles or keys are recorded: the sign-in page shows the person's email.

    count-clicks.ps1 -Log C:\SBOut\clicks.log
#>
param([Parameter(Mandatory)] [string]$Log)

Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class ClickCounter {
  delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);

  const int WH_MOUSE_LL = 14, WM_LBUTTONDOWN = 0x201, WM_RBUTTONDOWN = 0x204;
  static HookProc keepAlive;
  static string log;

  public static void Run(string path) {
    log = path;
    keepAlive = OnMouse;
    SetWindowsHookEx(WH_MOUSE_LL, keepAlive, GetModuleHandle(null), 0);
    Application.Run();
  }

  static string Front() {
    try {
      uint id;
      GetWindowThreadProcessId(GetForegroundWindow(), out id);
      return Process.GetProcessById((int)id).ProcessName;
    } catch { return "unknown"; }
  }

  static IntPtr OnMouse(int code, IntPtr message, IntPtr data) {
    int m = message.ToInt32();
    if (code >= 0 && (m == WM_LBUTTONDOWN || m == WM_RBUTTONDOWN)) {
      string line = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") + " click "
        + (m == WM_LBUTTONDOWN ? "left" : "right") + " " + Front() + Environment.NewLine;
      try { File.AppendAllText(log, line); } catch { }
    }
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }
}
'@
[ClickCounter]::Run($Log)
