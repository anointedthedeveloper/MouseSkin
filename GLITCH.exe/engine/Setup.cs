// GLITCH.exe setup. With an embedded payload.zip it installs; without one it is the uninstaller.
// Per user: no administrator rights, writes only to %LOCALAPPDATA%\GLITCH.exe, HKCU and the Start menu.
// Unattended: GLITCH-Setup.exe --silent [--preset corrupted] [--size 48] [--no-live];  Uninstall.exe --silent
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("GLITCH.exe cursors")]
[assembly: AssemblyVersion("1.1.0.0")]

static class Setup
{
    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run", Apps = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\GLITCH.exe";
    static string Engine { get { return Path.Combine(Scheme.Home, "engine", "GlitchLive.exe"); } }
    static string Shortcut { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "GLITCH.exe live effects.lnk"); } }

    static void StopEngine()        // also stops the portable version
    {
        EventWaitHandle stop; if (!EventWaitHandle.TryOpenExisting("GLITCH.exe.stop", out stop)) return;
        using (stop) stop.Set();
        for (int i = 0; i < 50; i++) { Mutex m; if (!Mutex.TryOpenExisting("GLITCH.exe.live", out m)) break; m.Dispose(); Thread.Sleep(100); }
        Thread.Sleep(400);
    }

    public static void Install(Stream payload, string preset, int size, bool live)
    {
        StopEngine(); Scheme.Backup();
        using (ZipArchive a = new ZipArchive(payload))
            foreach (ZipArchiveEntry e in a.Entries)
            {
                string f = Path.Combine(Scheme.Home, e.FullName.Replace('/', '\\')); Directory.CreateDirectory(Path.GetDirectoryName(f));
                using (Stream i = e.Open()) using (FileStream o = File.Create(f)) i.CopyTo(o);
            }
        File.WriteAllText(Path.Combine(Scheme.Home, "engine", "glitch.config.json"), "{ \"preset\": \"" + preset + "\", \"size\": " + size + " }");
        Scheme.Apply(preset, false, size);
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Run)) { if (live) k.SetValue("GLITCH.exe", "\"" + Engine + "\""); else k.DeleteValue("GLITCH.exe", false); }
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Apps))
        {
            string u = Path.Combine(Scheme.Home, "Uninstall.exe");
            k.SetValue("DisplayName", "GLITCH.exe cursors"); k.SetValue("DisplayVersion", "1.1.0"); k.SetValue("DisplayIcon", Engine); k.SetValue("InstallLocation", Scheme.Home);
            k.SetValue("UninstallString", "\"" + u + "\""); k.SetValue("QuietUninstallString", "\"" + u + "\" --silent"); k.SetValue("NoModify", 1); k.SetValue("NoRepair", 1); k.SetValue("EstimatedSize", 42000);
        }
        try      // Start menu entry, so the effects can be reopened after exiting them
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell"); object sh = Activator.CreateInstance(t);
            object l = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { Shortcut });
            l.GetType().InvokeMember("TargetPath", BindingFlags.SetProperty, null, l, new object[] { Engine }); l.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, l, null);
        }
        catch (Exception) { }     // scripting can be disabled by policy; everything else still works
        if (live) Process.Start(new ProcessStartInfo(Engine) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(Engine) });
    }

    static bool Uninstall()
    {
        StopEngine(); bool restored = Scheme.Restore();
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Run)) k.DeleteValue("GLITCH.exe", false);
        Registry.CurrentUser.DeleteSubKeyTree(Apps, false); if (File.Exists(Shortcut)) File.Delete(Shortcut);
        if (Directory.Exists(Scheme.Home)) Directory.Delete(Scheme.Home, true);
        return restored;
    }

    static string Arg(string[] a, string name, string other) { int i = Array.IndexOf(a, name); return i >= 0 && i + 1 < a.Length ? a[i + 1] : other; }

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = Array.IndexOf(args, "--silent") >= 0; Application.EnableVisualStyles();
        try
        {
            Stream z = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip");
            if (z != null)
            {
                if (!silent) { Application.Run(new Window(z)); return 0; }
                string p = Arg(args, "--preset", "corrupted"); if (Array.IndexOf(new[] { "subtle", "corrupted", "unstable" }, p) < 0) return 2;
                Install(z, p, Math.Max(32, Math.Min(128, int.Parse(Arg(args, "--size", "48")))), Array.IndexOf(args, "--no-live") < 0); return 0;
            }
            string me = Assembly.GetExecutingAssembly().Location;
            if (Array.IndexOf(args, "--now") < 0)
            {
                if (!silent && MessageBox.Show("Remove GLITCH.exe and bring back your previous cursors?", "GLITCH.exe", MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
                // A running program cannot delete its own folder, so continue from a copy in Temp.
                string copy = Path.Combine(Path.GetTempPath(), "GLITCH-uninstall.exe"); File.Copy(me, copy, true);
                Process.Start(new ProcessStartInfo(copy, silent ? "--now --silent" : "--now") { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() }); return 0;
            }
            Thread.Sleep(1200); bool ok = Uninstall();
            if (!silent) MessageBox.Show(ok ? "Removed. Your previous cursors are back." : "Removed. Pick a cursor scheme under Mouse Properties > Pointers.", "GLITCH.exe");
            return 0;
        }
        catch (Exception e) { if (silent) Console.Error.WriteLine(e); else MessageBox.Show(e.Message, "GLITCH.exe"); return 1; }
    }

    sealed class Window : Form
    {
        public Window(Stream payload)
        {
            Color ink = Color.FromArgb(8, 10, 16), paper = Color.FromArgb(248, 248, 245);
            SuspendLayout(); AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
            Text = "GLITCH.exe setup"; BackColor = paper; ForeColor = ink; Font = new Font("Segoe UI", 10); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; ClientSize = new Size(420, 330);
            Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            Label head = new Label { Text = "GLITCH.exe", Font = new Font("Segoe UI", 20, FontStyle.Bold), BackColor = ink, ForeColor = paper, Bounds = new Rectangle(0, 0, 420, 64), Padding = new Padding(18, 0, 0, 0), TextAlign = ContentAlignment.MiddleLeft };
            Label l1 = new Label { Text = "Intensity", Bounds = new Rectangle(20, 86, 110, 24) }, l2 = new Label { Text = "Pointer size", Bounds = new Rectangle(20, 124, 110, 24) };
            ComboBox preset = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Bounds = new Rectangle(140, 82, 250, 28) }, size = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Bounds = new Rectangle(140, 120, 250, 28) };
            preset.Items.AddRange(new object[] { "Subtle", "Corrupted", "Unstable" }); preset.SelectedIndex = 1; size.Items.AddRange(new object[] { "32", "48", "64", "96", "128" }); size.SelectedIndex = 1;
            CheckBox live = new CheckBox { Text = "Click, trail and screen tear effects.\r\nStarts when you sign in. Each click copies a small area around the pointer in memory; it is never saved or sent.", Checked = true, CheckAlign = ContentAlignment.TopLeft, TextAlign = ContentAlignment.TopLeft, Bounds = new Rectangle(22, 162, 380, 66) };
            Label note = new Label { Text = "Remove it any time in Settings > Apps.", Bounds = new Rectangle(20, 236, 380, 24) };
            Button go = new Button { Text = "Install", BackColor = ink, ForeColor = paper, FlatStyle = FlatStyle.Flat, Bounds = new Rectangle(270, 272, 120, 38) };
            bool done = false;
            go.Click += delegate
            {
                if (done) { Close(); return; }
                go.Enabled = false; go.Text = "Installing"; note.Text = "Copying cursors..."; Refresh();
                try
                {
                    Install(payload, preset.Text.ToLowerInvariant(), int.Parse(size.Text), live.Checked);
                    note.Text = "Installed. You can close this window."; go.Text = "Close"; done = true; preset.Enabled = size.Enabled = live.Enabled = false;
                }
                catch (Exception e) { note.Text = "Not installed."; go.Text = "Close"; done = true; MessageBox.Show(e.Message, "GLITCH.exe could not be installed"); }
                go.Enabled = true;
            };
            Controls.AddRange(new Control[] { head, l1, preset, l2, size, live, note, go }); AcceptButton = go; ResumeLayout(false); PerformAutoScale();
        }
    }
}
