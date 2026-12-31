// The installed Windows cursor scheme. Shared by the live engine and the setup program.
// Uses the same folder and backup.json as install.ps1 / uninstall.ps1.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Win32;

static class Scheme
{
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint p, IntPtr v, uint ini);
    const string Key = @"Control Panel\Cursors";
    // registry value, file name; order is the Windows scheme order (see source/roles.json)
    static readonly string[,] Roles = {
        { "Arrow", "01-normal-select" }, { "Help", "02-help-select" }, { "AppStarting", "03-working-in-background" }, { "Wait", "04-busy" }, { "Crosshair", "05-precision-select" },
        { "IBeam", "06-text-select" }, { "NWPen", "07-handwriting" }, { "No", "08-unavailable" }, { "SizeNS", "09-vertical-resize" }, { "SizeWE", "10-horizontal-resize" },
        { "SizeNWSE", "11-diagonal-resize-1" }, { "SizeNESW", "12-diagonal-resize-2" }, { "SizeAll", "13-move" }, { "UpArrow", "14-alternate-select" }, { "Hand", "15-link-select" },
        { "Pin", "16-location-select" }, { "Person", "17-person-select" } };

    public static string Home { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GLITCH.exe"); } }
    static string BackupFile { get { return Path.Combine(Home, "backup.json"); } }
    // True when the running engine is the installed copy, not the portable one.
    public static bool Installed(string engineDir)
    {
        return File.Exists(BackupFile) && string.Equals(Path.GetFullPath(engineDir).TrimEnd('\\'), Path.Combine(Home, "engine"), StringComparison.OrdinalIgnoreCase);
    }

    public static void Backup()      // once: reinstalling must not replace it with our own values
    {
        if (File.Exists(BackupFile)) return;
        Dictionary<string, object> d = new Dictionary<string, object>();
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key))
        {
            d["(default)"] = k.GetValue("", ""); d["Scheme Source"] = k.GetValue("Scheme Source"); d["CursorBaseSize"] = k.GetValue("CursorBaseSize");
            for (int i = 0; i < Roles.GetLength(0); i++) d[Roles[i, 0]] = k.GetValue(Roles[i, 0], null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        }
        Directory.CreateDirectory(Home); File.WriteAllText(BackupFile, new JavaScriptSerializer().Serialize(d));
    }

    public static void Apply(string preset, bool still, int size)
    {
        List<string> files = new List<string>(); string dir = Path.Combine(Home, "cursors", preset);
        for (int i = 0; i < Roles.GetLength(0); i++)
        {
            string f = still ? Path.Combine(dir, "static", Roles[i, 1] + ".cur") : Path.Combine(dir, Roles[i, 1] + ".ani");
            if (!File.Exists(f)) return;                    // e.g. a custom preset that is not installed: keep the scheme as it is
            files.Add(f);
        }
        string name = "GLITCH.exe " + CultureInfo.InvariantCulture.TextInfo.ToTitleCase(preset) + (still ? " Static" : "");
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key))
        {
            for (int i = 0; i < files.Count; i++) k.SetValue(Roles[i, 0], files[i], RegistryValueKind.ExpandString);
            k.SetValue("", name); k.SetValue("Scheme Source", 1, RegistryValueKind.DWord); k.SetValue("CursorBaseSize", size, RegistryValueKind.DWord);
            using (RegistryKey s = k.CreateSubKey("Schemes")) s.SetValue(name, string.Join(",", files.ToArray()), RegistryValueKind.ExpandString);
        }
        Load(size);
    }

    public static bool Restore()
    {
        bool found = File.Exists(BackupFile); int size = 32;
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key))
        {
            if (found)
                foreach (KeyValuePair<string, object> p in new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(BackupFile)))
                {
                    bool number = p.Key == "Scheme Source" || p.Key == "CursorBaseSize";
                    if (p.Key == "(default)") k.SetValue("", Convert.ToString(p.Value));
                    else if (p.Value == null) k.DeleteValue(p.Key, false);
                    else if (number) k.SetValue(p.Key, Convert.ToInt32(p.Value), RegistryValueKind.DWord);
                    else k.SetValue(p.Key, Convert.ToString(p.Value), RegistryValueKind.ExpandString);
                    if (p.Key == "CursorBaseSize" && p.Value != null) size = Convert.ToInt32(p.Value);
                }
            using (RegistryKey s = k.OpenSubKey("Schemes", true)) if (s != null) foreach (string n in s.GetValueNames()) if (n.StartsWith("GLITCH.exe ")) s.DeleteValue(n, false);
        }
        if (found) Load(size); return found;
    }
    static void Load(int size)
    {
        SystemParametersInfo(0x2029, 0, new IntPtr(size), 1);       // what the pointer size slider in Settings uses
        SystemParametersInfo(0x0057, 0, IntPtr.Zero, 3);            // SPI_SETCURSORS
    }
}
