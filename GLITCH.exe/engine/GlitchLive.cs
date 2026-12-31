// GLITCH.exe live engine for Windows 10 / 11.
//
// The pointer you see stays the real hardware cursor. This process only swaps its image
// (SetSystemCursor) and draws trails and the display tear in a click-through window below it,
// so it adds no input latency and cannot move the click position.
//
// Input arrives through Raw Input as a passive listener. There is no mouse hook.
// The display tear copies one small rectangle around the pointer once per click. The copy lives
// in memory for about 170 ms, is overwritten by the next one, and is never saved or sent.
//
// C# 5 syntax on purpose: builds with the compiler that ships inside Windows (see build.cmd).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("GLITCH.exe live engine")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

static class Native
{
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int W, H; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
    [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] public struct ICONINFO { public bool fIcon; public int xHotspot, yHotspot; public IntPtr hbmMask, hbmColor; }
    [StructLayout(LayoutKind.Sequential)] public struct RAWINPUTDEVICE { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFO
    {
        public int Size, Width, Height; public short Planes, BitCount;
        public int Compression, SizeImage, XPels, YPels, ClrUsed, ClrImportant, Color0;
    }

    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO ci);
    [DllImport("user32.dll")] public static extern IntPtr LoadCursor(IntPtr inst, IntPtr id);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr LoadImage(IntPtr inst, string name, uint type, int w, int h, uint flags);
#if WINETEST    // Wine stubs SetSystemCursor; the test backdrop shows the frames instead
    public static bool SetSystemCursor(IntPtr cursor, uint id) { if (id == 32512) Backdrop.Show(cursor); return true; }
    public static void Log(string s) { Console.WriteLine(s); Console.Out.Flush(); }
#else
    [DllImport("user32.dll")] public static extern bool SetSystemCursor(IntPtr cursor, uint id);
#endif
    [DllImport("user32.dll")] public static extern IntPtr CopyIcon(IntPtr icon);
    [DllImport("user32.dll")] public static extern bool DestroyCursor(IntPtr cursor);
    [DllImport("user32.dll")] public static extern IntPtr CreateIconIndirect(ref ICONINFO info);
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint p, IntPtr v, uint ini);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfo")] public static extern bool SystemParametersInfoGet(uint action, uint p, out bool v, uint ini);
    [DllImport("user32.dll")] public static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] d, uint n, uint size);
    [DllImport("user32.dll")] public static extern uint GetRawInputData(IntPtr h, uint cmd, byte[] data, ref uint size, uint header);
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr w, IntPtr dst, ref POINT pos, ref SIZE size, IntPtr src, ref POINT srcPos, int key, ref BLEND blend, int flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int cmd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr w, uint affinity);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr w);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr w, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);
    [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO bi, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateBitmap(int w, int h, uint planes, uint bpp, byte[] bits);
    [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);

    public static void RestoreCursors() { SystemParametersInfo(0x0057, 0, IntPtr.Zero, 0); }   // SPI_SETCURSORS: reload the user's scheme
}

// Top-down 32 bpp surface shared between GDI (BitBlt, UpdateLayeredWindow) and managed code.
sealed class Surface : IDisposable
{
    public readonly int W, H; public readonly IntPtr DC, Bits; public readonly int[] Px;
    readonly IntPtr bmp, old;
    public Surface(int w, int h)
    {
        W = w; H = h; Px = new int[w * h];
        Native.BITMAPINFO bi = new Native.BITMAPINFO();
        bi.Size = 40; bi.Width = w; bi.Height = -h; bi.Planes = 1; bi.BitCount = 32;
        DC = Native.CreateCompatibleDC(IntPtr.Zero);
        bmp = Native.CreateDIBSection(DC, ref bi, 0, out Bits, IntPtr.Zero, 0);
        old = Native.SelectObject(DC, bmp);
    }
    public void Push() { Marshal.Copy(Px, 0, Bits, Px.Length); }
    public void Pull() { Marshal.Copy(Bits, Px, 0, Px.Length); }
    public void Dispose() { Native.SelectObject(DC, old); Native.DeleteObject(bmp); Native.DeleteDC(DC); }
}

sealed class Settings
{
    public string preset = "corrupted"; public int size = 48;
    public double intensity = 1, rgb = 1, frequency = 1; public int distortionRadius = 90;
    public bool trails = true, clicks = true, distortion = true, reducedMotion = false, staticMode = false;
    public bool visibleInRecordings = false;

    public static readonly string[] Presets = { "subtle", "corrupted", "unstable" };
    public void ApplyPreset(string name)
    {
        int i = Math.Max(0, Array.IndexOf(Presets, name));
        preset = Presets[i];
        intensity = new[] { 0.55, 1, 1.7 }[i]; rgb = new[] { 0.7, 1, 1.6 }[i]; frequency = new[] { 0.6, 1, 1.7 }[i]; distortionRadius = new[] { 60, 90, 130 }[i];
    }
    public static Settings Load(string path)
    {
        Settings s = new Settings();
        bool anim; if (Native.SystemParametersInfoGet(0x1042, 0, out anim, 0) && !anim) s.reducedMotion = true;   // "Animation effects" is off in Windows
        if (!File.Exists(path)) return s;
        try
        {
            Dictionary<string, object> d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
            object v;
            if (d.TryGetValue("preset", out v)) s.preset = Convert.ToString(v);
            if (Array.IndexOf(Presets, s.preset) >= 0) s.ApplyPreset(s.preset);
            foreach (System.Reflection.FieldInfo f in typeof(Settings).GetFields())
                if (!f.IsStatic && f.Name != "preset" && d.TryGetValue(f.Name, out v) && v != null)
                    f.SetValue(s, Convert.ChangeType(v, f.FieldType, System.Globalization.CultureInfo.InvariantCulture));
            s.size = Math.Max(24, Math.Min(256, s.size)); s.distortionRadius = Math.Max(10, Math.Min(400, s.distortionRadius));
            s.frequency = Math.Max(0, Math.Min(5, s.frequency)); s.intensity = Math.Max(0, Math.Min(3, s.intensity));
        }
        catch (Exception e) { MessageBox.Show("glitch.config.json could not be read, using defaults.\n\n" + e.Message, "GLITCH.exe"); }
        return s;
    }
    public void Save(string path)
    {
        List<string> lines = new List<string>(); JavaScriptSerializer js = new JavaScriptSerializer();
        foreach (System.Reflection.FieldInfo f in typeof(Settings).GetFields()) if (!f.IsStatic) lines.Add("  \"" + f.Name + "\": " + js.Serialize(f.GetValue(this)));
        File.WriteAllText(path, "{\r\n" + string.Join(",\r\n", lines.ToArray()) + "\r\n}\r\n");
    }
}

// One strip of the display tear, px relative to the hotspot. Mirrors strips() in source/glitch-core.js.
struct Strip
{
    public int Y, H, X0, X1, Dx, Split; public bool Line;
    public const int Steps = 5;
    static readonly double[] Decay = { 0.7, 1, 0.55, 0.3, 0.12 };

    sealed class Rng
    {
        uint a; public Rng(uint seed) { a = seed; }
        public double Next()
        {
            unchecked
            {
                a += 0x6D2B79F5u; uint t = a;
                t = (t ^ (t >> 15)) * (t | 1u);
                t ^= t + (t ^ (t >> 7)) * (t | 61u);
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }
    }
    static int Round(double v) { return (int)Math.Floor(v + 0.5); }     // same rounding as JavaScript
    public static List<Strip> Plan(double radius, int n, double k, int step, uint seed)
    {
        List<Strip> list = new List<Strip>(); if (step < 0 || step >= Steps) return list;
        Rng r = new Rng(seed * 101 + 17); int y = Round(n * 0.42), dir = r.Next() < 0.5 ? -1 : 1;
        for (int i = 0; i < 4; i++)
        {
            int h = Math.Max(3, Round(radius * (0.08 + r.Next() * 0.13))); double a = r.Next(), b = r.Next(), c = r.Next();
            double shift = dir * (i % 2 == 1 ? -1 : 1) * radius * (0.08 + c * 0.16) * Decay[step] * k;
            Strip s = new Strip();
            s.Y = y; s.H = h; s.X0 = -Round(radius * (0.45 + a * 0.55)); s.X1 = Round(radius * (0.6 + b * 0.6)); s.Dx = Round(shift);
            s.Split = Math.Max(1, Round(radius * 0.045 * Decay[step] * k)); s.Line = i < 3 && step < 3;
            list.Add(s); y += h;
        }
        return list;
    }
}

// Pre-rendered frames for one preset and pixel size.
sealed class Atlas : IDisposable
{
    public readonly int N; public readonly Dictionary<string, int> Row = new Dictionary<string, int>(), Ocr = new Dictionary<string, int>();
    readonly Dictionary<string, int[]> frames = new Dictionary<string, int[]>(), hot = new Dictionary<string, int[]>();
    readonly Dictionary<int, IntPtr> cursors = new Dictionary<int, IntPtr>();
    readonly int[] px; readonly int width;

    public Atlas(string dir, string preset, int wanted)
    {
        Dictionary<string, object> m = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(dir, "atlas.json")));
        int[] sizes = Ints(m["sizes"]); int si = 0;
        for (int i = 0; i < sizes.Length; i++) if (sizes[i] <= wanted * 1.12) si = i;      // never scale: use the best hinted size
        N = sizes[si];
        foreach (KeyValuePair<string, object> f in (Dictionary<string, object>)m["frames"]) frames[f.Key] = Ints(f.Value);
        foreach (KeyValuePair<string, object> s in (Dictionary<string, object>)m["shapes"])
        {
            Dictionary<string, object> d = (Dictionary<string, object>)s.Value; int[] h = Ints(d["hot"]);
            Row[s.Key] = (int)d["row"]; Ocr[s.Key] = (int)d["ocr"]; hot[s.Key] = new[] { h[si * 2], h[si * 2 + 1] };
        }
        using (Bitmap b = new Bitmap(Path.Combine(dir, preset + "-" + N + ".png")))
        {
            width = b.Width; px = new int[b.Width * b.Height];
            BitmapData bd = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            Marshal.Copy(bd.Scan0, px, 0, px.Length); b.UnlockBits(bd);
        }
    }
    static int[] Ints(object o) { System.Collections.IList l = (System.Collections.IList)o; int[] a = new int[l.Count]; for (int i = 0; i < a.Length; i++) a[i] = Convert.ToInt32(l[i]); return a; }
    public int[] Hot(string shape) { return hot[shape]; }
    public int Column(string frame, int i) { int[] f = frames[frame]; return f[0] + Math.Max(0, Math.Min(f[1] - 1, i)); }
    public int[] Cell(string shape, int col)
    {
        int[] c = new int[N * N]; int y0 = Row[shape] * N;
        for (int y = 0; y < N; y++) Array.Copy(px, (y0 + y) * width + col * N, c, y * N, N);
        return c;
    }
    public IntPtr Cursor(string shape, int col)
    {
        int key = Row[shape] * 1000 + col; IntPtr h; if (cursors.TryGetValue(key, out h)) return h;
        int[] c = Cell(shape, col); int stride = ((N + 15) / 16) * 2; byte[] mask = new byte[stride * N];
        for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) if (((c[y * N + x] >> 24) & 255) < 128) mask[y * stride + (x >> 3)] |= (byte)(0x80 >> (x & 7));
        Native.BITMAPINFO bi = new Native.BITMAPINFO(); bi.Size = 40; bi.Width = N; bi.Height = -N; bi.Planes = 1; bi.BitCount = 32;
        IntPtr bits, color = Native.CreateDIBSection(IntPtr.Zero, ref bi, 0, out bits, IntPtr.Zero, 0); Marshal.Copy(c, 0, bits, c.Length);
        Native.ICONINFO ii = new Native.ICONINFO(); ii.fIcon = false; ii.xHotspot = hot[shape][0]; ii.yHotspot = hot[shape][1];
        ii.hbmColor = color; ii.hbmMask = Native.CreateBitmap(N, N, 1, 1, mask);
        h = Native.CreateIconIndirect(ref ii); Native.DeleteObject(color); Native.DeleteObject(ii.hbmMask);
        cursors[key] = h; return h;
    }
    public void Dispose() { foreach (IntPtr h in cursors.Values) Native.DestroyCursor(h); cursors.Clear(); }
}

// Click-through window directly below the hardware cursor.
sealed class Overlay : Form
{
    Surface s = new Surface(256, 256); public bool Up;
    public Overlay() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams
    {
        get { CreateParams p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8 | 0x08000000; return p; }   // layered, transparent, tool, topmost, no activate
    }
    public Surface Begin(int w, int h)
    {
        if (s.W < w || s.H < h) { int a = Math.Max(s.W, w + 64), b = Math.Max(s.H, h + 64); s.Dispose(); s = new Surface(a, b); }
        Array.Clear(s.Px, 0, s.Px.Length); return s;
    }
    public void Present(int x, int y, int w, int h)
    {
        s.Push();
        Native.POINT p = new Native.POINT(), z = new Native.POINT(); p.X = x; p.Y = y; Native.SIZE q = new Native.SIZE(); q.W = w; q.H = h;
        Native.BLEND b = new Native.BLEND(); b.Alpha = 255; b.Format = 1;
        Native.UpdateLayeredWindow(Handle, IntPtr.Zero, ref p, ref q, s.DC, ref z, 0, ref b, 2);
        if (!Up) { Up = true; Native.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x53); }   // topmost, no move/size/activate, show
    }
#if WINETEST    // without a window manager Wine blocks for 2 s when a window hides
    public void Drop() { if (Up) { Begin(1, 1); Present(0, 0, 1, 1); Up = false; } }
#else
    public void Drop() { if (Up) { Up = false; Native.ShowWindow(Handle, 0); } }
#endif
    protected override void Dispose(bool d) { if (d) s.Dispose(); base.Dispose(d); }
}

#if WINETEST
sealed class Backdrop : Form
{
    static Backdrop it; static IntPtr now; [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr c);
    public Backdrop() { FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.Manual; Bounds = new Rectangle(0, 0, 1280, 800); Show(); }
    public static void Show(IntPtr c) { if (it == null) it = new Backdrop(); IntPtr old = now; now = c; SetCursor(c); if (old != IntPtr.Zero) Native.DestroyCursor(old); }
    protected override void OnPaint(PaintEventArgs e) { for (int y = 0; y < 800; y += 40) for (int x = 0; x < 1280; x += 40) { int k = ((x * 7 + y * 13) / 40) % 5 * 50 + 20; using (Brush b = new SolidBrush(Color.FromArgb(k, k, k))) e.Graphics.FillRectangle(b, x, y, 40, 40); } }
    protected override void WndProc(ref Message m) { if (m.Msg == 0x20) { SetCursor(now); m.Result = new IntPtr(1); return; } base.WndProc(ref m); }
}
#endif

sealed class RawMouse : NativeWindow
{
    public Action<int> Event;      // button flags, 0 = movement only
    readonly byte[] buf = new byte[128];
    public RawMouse()
    {
        CreateParams p = new CreateParams(); p.Parent = new IntPtr(-3); CreateHandle(p);    // message-only window
        Native.RAWINPUTDEVICE d = new Native.RAWINPUTDEVICE(); d.Page = 1; d.Usage = 2; d.Flags = 0x100; d.Target = Handle;   // RIDEV_INPUTSINK
        if (!Native.RegisterRawInputDevices(new[] { d }, 1, (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICE)))) throw new InvalidOperationException("Raw Input is not available.");
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x00FF)
        {
            uint head = (uint)(8 + 2 * IntPtr.Size), size = (uint)buf.Length;
            uint got = Native.GetRawInputData(m.LParam, 0x10000003, buf, ref size, head);
            if (got != uint.MaxValue && got > head && BitConverter.ToInt32(buf, 0) == 0 && Event != null) Event(BitConverter.ToUInt16(buf, (int)head + 4));
        }
        base.WndProc(ref m);
    }
}

// The single-file build carries its frames as an embedded zip and unpacks them once per version.
static class Payload
{
    public static string Root()
    {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        if (File.Exists(Path.Combine(here, "atlas", "atlas.json"))) return here;
        using (Stream z = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        {
            if (z == null) throw new FileNotFoundException("The atlas folder is missing next to GlitchLive.exe.");
            string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GLITCH.exe portable"), mark = Path.Combine(home, "unpacked.txt"), id = z.Length.ToString();
            if (!File.Exists(mark) || File.ReadAllText(mark) != id)
            {
                using (System.IO.Compression.ZipArchive a = new System.IO.Compression.ZipArchive(z))
                    foreach (System.IO.Compression.ZipArchiveEntry e in a.Entries)
                    {
                        string f = Path.Combine(home, e.FullName.Replace('/', Path.DirectorySeparatorChar)); Directory.CreateDirectory(Path.GetDirectoryName(f));
                        using (Stream i = e.Open()) using (FileStream o = File.Create(f)) i.CopyTo(o);
                    }
                File.WriteAllText(mark, id);
            }
            return Path.Combine(home, "engine");
        }
    }
}

sealed class Engine : ApplicationContext
{
    const double Step = 1000.0 / 30;
    static readonly Dictionary<string, int> Length = new Dictionary<string, int> { { "idle1", 4 }, { "idle2", 4 }, { "idle3", 4 }, { "down", int.MaxValue }, { "up", 3 }, { "right", 6 }, { "enter", 2 } };
    readonly string root = Payload.Root(), config; readonly Settings o; readonly Random rnd = new Random(); readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Overlay overlay = new Overlay(); readonly RawMouse mouse; readonly NotifyIcon tray = new NotifyIcon();
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer(), idle = new System.Windows.Forms.Timer();
    readonly Dictionary<IntPtr, string> handles = new Dictionary<IntPtr, string>(); readonly Dictionary<string, int> applied = new Dictionary<string, int>();
    struct Point2 { public int X, Y; public double T, V; }
    readonly List<Point2> trail = new List<Point2>();
    Atlas atlas; Native.POINT pos, pressAt; IntPtr monitor; double scale = 1, velocity, dirX = 1, lastSample, lastLook, lastBusy, animStart; bool pressed, dragging, releasePending, paused, enabled = true, closed;
    string shape = "arrow", anim; Surface shot; double tearStart = -1; int tearX, tearY, shotX, shotY; uint seed = 1;
    int[] ghostCyan, ghostRed; string ghostShape;

    public Engine()
    {
        config = Path.Combine(root, "glitch.config.json"); o = Settings.Load(config);
        IntPtr force = overlay.Handle; if (!o.visibleInRecordings) Native.SetWindowDisplayAffinity(force, 0x11);   // keep our own pixels out of the tear snapshot
        Native.GetCursorPos(out pos); Rescale(); Reload();
        mouse = new RawMouse(); mouse.Event = OnMouse;
        tick.Interval = 15; tick.Tick += delegate { Frame(); }; idle.Tick += delegate { OnIdle(); }; Schedule();
        for (int c = 0; c <= atlas.Column("enter", 1); c++) atlas.Cursor("arrow", c);      // so the first click is as quick as the rest
        BuildTray();
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged += delegate { monitor = IntPtr.Zero; Rescale(); Reload(); };
    }
    double Now { get { return clock.Elapsed.TotalMilliseconds; } }
    bool Calm { get { return o.staticMode || o.reducedMotion; } }

    bool Rescale()
    {
        IntPtr m = Native.MonitorFromPoint(pos, 2); if (m == monitor) return false; monitor = m; double before = scale; scale = 1;
        try { uint x, y; if (Native.GetDpiForMonitor(m, 0, out x, out y) == 0) scale = x / 96.0; } catch (DllNotFoundException) { } catch (EntryPointNotFoundException) { }
        return before != scale;
    }
    void Reload()
    {
        string dir = Path.Combine(root, "atlas"), preset = File.Exists(Path.Combine(dir, "custom-32.png")) && o.preset == "custom" ? "custom" : Array.IndexOf(Settings.Presets, o.preset) >= 0 ? o.preset : "corrupted";
        Atlas next = new Atlas(dir, preset, (int)Math.Round(o.size * scale)); if (atlas != null) atlas.Dispose(); atlas = next; applied.Clear(); ghostShape = null; anim = null;
        if (!enabled) return;
        foreach (string s in atlas.Row.Keys) Apply(s, "rest", 0);
        string cur = Path.Combine(root, "..", "cursors", preset);
        LoadFile(o.staticMode ? Path.Combine(cur, "static", "04-busy.cur") : Path.Combine(cur, "04-busy.ani"), 32514);
        LoadFile(o.staticMode ? Path.Combine(cur, "static", "03-working-in-background.cur") : Path.Combine(cur, "03-working-in-background.ani"), 32650);
        handles.Clear();
        foreach (KeyValuePair<string, int> k in atlas.Ocr) { IntPtr h = Native.LoadCursor(IntPtr.Zero, new IntPtr(k.Value)); if (h != IntPtr.Zero) handles[h] = k.Key; }
    }
    void LoadFile(string path, uint id) { IntPtr h = Native.LoadImage(IntPtr.Zero, path, 2, atlas.N, atlas.N, 0x10); if (h != IntPtr.Zero) Native.SetSystemCursor(h, id); }
    void Apply(string s, string frame, int i)
    {
        int col = atlas.Column(frame, i), was; if (applied.TryGetValue(s, out was) && was == col) return;
        IntPtr copy = Native.CopyIcon(atlas.Cursor(s, col));      // SetSystemCursor takes ownership of what it is given
        if (copy != IntPtr.Zero && Native.SetSystemCursor(copy, (uint)atlas.Ocr[s])) applied[s] = col;
    }

    void Schedule() { idle.Stop(); if (Calm || o.frequency <= 0 || !enabled) return; idle.Interval = (int)Math.Max(500, (3000 + rnd.NextDouble() * 4000) / o.frequency); idle.Start(); }
    void OnIdle() { Schedule(); if (Busy()) return; Look(); if (anim == null && !pressed && shape != null) Play("idle" + (1 + rnd.Next(3))); }
    // True while a full-screen game or a presentation owns the display.
    bool Busy()
    {
        if (!enabled) return true; if (Now - lastBusy < 1500) return paused; lastBusy = Now; int s;
        paused = Native.SHQueryUserNotificationState(out s) == 0 && (s == 3 || s == 4); return paused;
    }
    void Play(string kind) { if (shape != null) { anim = kind; animStart = Now; } seed++; if (!tick.Enabled) tick.Start(); }

    void Look()    // which of our cursors is showing? null = the application draws its own
    {
        lastLook = Now; Native.CURSORINFO ci = new Native.CURSORINFO(); ci.cbSize = Marshal.SizeOf(typeof(Native.CURSORINFO)); string next = null;
        if (Native.GetCursorInfo(ref ci) && (ci.flags & 1) != 0) handles.TryGetValue(ci.hCursor, out next);
#if WINETEST
        next = "arrow";
#endif
        if (next == shape) return;
        if (shape != null) Apply(shape, "rest", 0);
        shape = next; ghostShape = null; if (!pressed) anim = null;
        if (shape != null && !Calm && !pressed) Play("enter");
    }

    void OnMouse(int flags)
    {
        double t = Now;
        if (flags == 0 && t - lastSample < 8) return;              // 1000 Hz mice: at most 125 samples a second
        if (Busy()) return;
#if WINETEST
        if (flags != 0) Native.Log("button " + flags);
#endif
        Native.POINT p; Native.GetCursorPos(out p); double dt = Math.Max(1, t - lastSample), dx = p.X - pos.X, dy = p.Y - pos.Y;
        double v = Math.Max(0, Math.Min(1, (Math.Sqrt(dx * dx + dy * dy) / dt / scale - 0.6) / 2.8)); velocity = velocity * 0.5 + v * 0.5;
        if (Math.Abs(dx) > 1) dirX = dx < 0 ? -1 : 1;
        if (o.trails && !Calm && velocity > 0.12) { Point2 q = new Point2(); q.X = pos.X; q.Y = pos.Y; q.T = t; q.V = velocity; trail.Add(q); if (trail.Count > 10) trail.RemoveAt(0); }
        pos = p; lastSample = t;
        if (pressed && Math.Abs(p.X - pressAt.X) + Math.Abs(p.Y - pressAt.Y) > 4 * scale) dragging = true;
        if (flags == 0) { if (Rescale()) Reload(); if (t - lastLook > 30) Look(); }
        if (!o.staticMode)
        {
            if ((flags & 1) != 0) { pressed = true; dragging = releasePending = false; pressAt = p; if (o.clicks) { Look(); Snapshot(); Play("down"); } }
            if ((flags & 2) != 0 && pressed) { pressed = dragging = false; if (o.clicks) { if (anim == "down" && t - animStart < 2 * Step) releasePending = true; else Play("up"); } }
            if ((flags & 4) != 0 && o.clicks && !o.reducedMotion) { Look(); Snapshot(); Play("right"); }
        }
        if (!Calm && (velocity > 0.05 || dragging) && !tick.Enabled) tick.Start();
    }

    // The only screen read in this program: one rectangle around the pointer, once per click.
    void Snapshot()
    {
        if (!o.distortion || Calm || (o.visibleInRecordings && overlay.Up)) return;
        int r = (int)(o.distortionRadius * scale), w = 4 * r, h = atlas.N + r;
        if (shot == null || shot.W != w || shot.H != h) { if (shot != null) shot.Dispose(); shot = new Surface(w, h); }
        shotX = pos.X - 2 * r; shotY = pos.Y; tearX = pos.X; tearY = pos.Y;
        IntPtr dc = Native.GetDC(IntPtr.Zero); bool ok = Native.BitBlt(shot.DC, 0, 0, w, h, dc, shotX, shotY, 0x00CC0020); Native.ReleaseDC(IntPtr.Zero, dc);
        if (ok) { shot.Pull(); tearStart = Now; }
    }

    void Frame()
    {
#if WINETEST
        Native.Log("frame " + (int)Now + " anim=" + anim + " v=" + velocity.ToString("0.00"));
#endif
        double t = Now; if (t - lastSample > 40) { velocity *= 0.5; if (velocity < 0.02) velocity = 0; }
        if (t - lastLook > 60) Look();
        int step = (int)((t - animStart) / Step); bool more = false;
        if (releasePending && step >= 2) { releasePending = false; Play("up"); step = 0; }
        if (anim != null && step >= Length[anim]) anim = null;
        if (shape != null)
        {
            if (o.reducedMotion) { Apply(shape, pressed ? "held" : "rest", 0); if (anim != "down") anim = null; }
            else if (dragging && anim != "up") { int f = velocity <= 0.02 ? 0 : 1 + (int)(t / 60) % 2; Apply(shape, dirX < 0 ? "dragL" : "dragR", f); more = velocity > 0; }
            else if (anim != null) { if (anim == "down" && step >= 2) Apply(shape, "held", 0); else { Apply(shape, anim, step); more = true; } }
            else if (velocity > 0.3 && o.trails) { Apply(shape, dirX < 0 ? "moveL" : "moveR", velocity > 0.75 ? 1 : 0); more = true; }
            else { Apply(shape, "rest", 0); more = velocity > 0; }
        }
        more |= Paint(t) | releasePending; if (!more) tick.Stop();
    }

    void Ghosts()
    {
        if (ghostShape == shape) return; ghostShape = shape; int n = atlas.N, h = Math.Max(1, n / 22); int[] c = atlas.Cell(shape, atlas.Column("rest", 0));
        ghostCyan = new int[c.Length]; ghostRed = new int[c.Length];
        for (int y = 0; y < n; y++) for (int x = 0; x < n; x++)
        {
            int a = (c[y * n + x] >> 24) & 255; if (a == 0) continue; int band = (y / h) % 3;
            if (band != 0) ghostCyan[y * n + x] = a << 24 | 0x00F0FF; if (band != 1) ghostRed[y * n + x] = a << 24 | 0xFF2457;
        }
    }
    bool Paint(double t)
    {
        trail.RemoveAll(delegate(Point2 p) { return t - p.T >= 90; });
        int ts = tearStart < 0 ? Strip.Steps : (int)((t - tearStart) / Step); if (ts >= Strip.Steps) tearStart = -1;
        bool ghosts = trail.Count > 0 && shape != null, tear = tearStart >= 0; if (!ghosts && !tear) { overlay.Drop(); return false; }
        int n = atlas.N, x0 = int.MaxValue, y0 = int.MaxValue, x1 = int.MinValue, y1 = int.MinValue; int[] hot = shape != null ? atlas.Hot(shape) : null;
        if (ghosts) foreach (Point2 p in trail) { x0 = Math.Min(x0, p.X - hot[0]); y0 = Math.Min(y0, p.Y - hot[1]); x1 = Math.Max(x1, p.X - hot[0] + n); y1 = Math.Max(y1, p.Y - hot[1] + n); }
        if (tear) { x0 = Math.Min(x0, shotX); y0 = Math.Min(y0, shotY); x1 = Math.Max(x1, shotX + shot.W); y1 = Math.Max(y1, shotY + shot.H); }
        int w = Math.Min(2400, x1 - x0), h = Math.Min(1600, y1 - y0); Surface s = overlay.Begin(w, h);
        if (tear)
            foreach (Strip q in Strip.Plan(o.distortionRadius * scale, n, Math.Min(1.6, o.intensity), ts, seed))
                for (int y = q.Y; y < q.Y + q.H && y < shot.H; y++)
                {
                    int oy = tearY + y - y0; if (oy < 0 || oy >= h) continue; bool line = q.Line && y < q.Y + Math.Max(1, (int)scale);
                    for (int x = q.X0; x < q.X1; x++)
                    {
                        int ox = tearX + x - x0; if (ox < 0 || ox >= w) continue;
                        int a = Clamp(tearX + x - q.Dx - q.Split - shotX, shot.W), b = Clamp(tearX + x - q.Dx + q.Split - shotX, shot.W);
                        s.Px[oy * s.W + ox] = line ? unchecked((int)0xFFF8F8F5) : unchecked((int)0xFF000000) | (shot.Px[y * shot.W + a] & 0xFF0000) | (shot.Px[y * shot.W + b] & 0xFFFF);
                    }
                }
        if (ghosts)
        {
            Ghosts();
            for (int i = 0; i < trail.Count; i++) { Point2 p = trail[i]; Blend(s, w, h, i % 2 == 0 ? ghostCyan : ghostRed, p.X - hot[0] - x0, p.Y - hot[1] - y0, 0.62 * (1 - (t - p.T) / 90) * p.V); }
        }
        overlay.Present(x0, y0, w, h); return true;
    }
    static int Clamp(int v, int n) { return v < 0 ? 0 : v >= n ? n - 1 : v; }
    void Blend(Surface s, int w, int h, int[] g, int gx, int gy, double alpha)      // premultiplied source-over
    {
        int n = atlas.N, k = (int)(alpha * 256); if (k <= 0) return;
        for (int y = Math.Max(0, -gy); y < n && y + gy < h; y++) for (int x = Math.Max(0, -gx); x < n && x + gx < w; x++)
        {
            int c = g[y * n + x]; if (c == 0) continue; int a = ((c >> 24) & 255) * k >> 8, i = (y + gy) * s.W + x + gx, d = s.Px[i], r = 255 - a;
            int A = a + (((d >> 24) & 255) * r / 255), R = ((c >> 16) & 255) * a / 255 + ((d >> 16) & 255) * r / 255, G = ((c >> 8) & 255) * a / 255 + ((d >> 8) & 255) * r / 255, B = (c & 255) * a / 255 + (d & 255) * r / 255;
            s.Px[i] = A << 24 | R << 16 | G << 8 | B;
        }
    }

    void BuildTray()
    {
        ContextMenuStrip m = new ContextMenuStrip(); m.Opening += delegate { Fill(m); }; Fill(m); tray.ContextMenuStrip = m;
        using (Bitmap b = new Bitmap(atlas.N, atlas.N, PixelFormat.Format32bppArgb))
        {
            BitmapData d = b.LockBits(new Rectangle(0, 0, atlas.N, atlas.N), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb); int[] c = atlas.Cell("arrow", 0); Marshal.Copy(c, 0, d.Scan0, c.Length); b.UnlockBits(d);
            tray.Icon = Icon.FromHandle(b.GetHicon());
        }
        tray.Text = "GLITCH.exe"; tray.Visible = true;
    }
    void Fill(ContextMenuStrip m)
    {
        m.Items.Clear();
        foreach (string p in Settings.Presets) { string q = p; Item(m, char.ToUpper(p[0]) + p.Substring(1), o.preset == p, delegate { o.ApplyPreset(q); }); }
        m.Items.Add(new ToolStripSeparator());
        foreach (int n in new[] { 32, 48, 64, 96, 128 }) { int q = n; Item(m, "Size " + n, o.size == n, delegate { o.size = q; }); }
        m.Items.Add(new ToolStripSeparator());
        Item(m, "Movement trails", o.trails, delegate { o.trails = !o.trails; }); Item(m, "Click effects", o.clicks, delegate { o.clicks = !o.clicks; });
        Item(m, "Display tear", o.distortion, delegate { o.distortion = !o.distortion; }); Item(m, "Reduced motion", o.reducedMotion, delegate { o.reducedMotion = !o.reducedMotion; });
        Item(m, "Static mode", o.staticMode, delegate { o.staticMode = !o.staticMode; });
        m.Items.Add(new ToolStripSeparator());
        ToolStripMenuItem pause = new ToolStripMenuItem(enabled ? "Pause" : "Resume"); pause.Click += delegate { enabled = !enabled; if (enabled) Reload(); else { tick.Stop(); overlay.Drop(); Native.RestoreCursors(); } Schedule(); }; m.Items.Add(pause);
        ToolStripMenuItem quit = new ToolStripMenuItem(Scheme.Installed(root) ? "Exit effects (cursors stay)" : "Quit and restore cursors"); quit.Click += delegate { Close(); }; m.Items.Add(quit);
    }
    void Item(ContextMenuStrip m, string text, bool on, Action act)
    {
        ToolStripMenuItem i = new ToolStripMenuItem(text); i.Checked = on;
        i.Click += delegate { act(); try { o.Save(config); } catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; } trail.Clear(); tearStart = -1;
            if (Scheme.Installed(root)) Scheme.Apply(o.preset, o.staticMode, o.size);      // the choice also holds after this program exits
            Reload(); Schedule(); };
        m.Items.Add(i);
    }
    public void Close()
    {
        if (closed) return; closed = true; tick.Stop(); idle.Stop(); tray.Visible = false; overlay.Drop(); Native.RestoreCursors(); ExitThread();
    }
}

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--restore") { Native.RestoreCursors(); return 0; }
        if (args.Length > 0 && args[0] == "--strips")       // parity check used by tools/test.js
        {
            for (uint seed = 1; seed < 6; seed++) for (int i = 0; i < Strip.Steps; i++) foreach (Strip s in Strip.Plan(90, 64, 1, i, seed)) Console.WriteLine(string.Join(",", new[] { s.Y, s.H, s.X0, s.X1, s.Dx, s.Split, s.Line ? 1 : 0 }));
            return 0;
        }
        bool first; using (Mutex one = new Mutex(true, "GLITCH.exe.live", out first))
        {
            EventWaitHandle stop = new EventWaitHandle(false, EventResetMode.AutoReset, "GLITCH.exe.stop");
            if (args.Length > 0 && args[0] == "--stop") { if (!first) stop.Set(); return 0; }
            if (!first) return 0;
            stop.Reset();
            try { Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
            Application.EnableVisualStyles(); Engine e = null;
            AppDomain.CurrentDomain.UnhandledException += delegate { Native.RestoreCursors(); };
            AppDomain.CurrentDomain.ProcessExit += delegate { Native.RestoreCursors(); };
            Application.ThreadException += delegate(object s, ThreadExceptionEventArgs x) { if (e != null) e.Close(); MessageBox.Show(x.Exception.Message, "GLITCH.exe stopped"); };
            try { e = new Engine(); }
            catch (Exception x) { Native.RestoreCursors(); MessageBox.Show(x.Message, "GLITCH.exe could not start"); return 1; }
            Control ui = new Control(); IntPtr h = ui.Handle;
            RegisteredWaitHandle w = ThreadPool.RegisterWaitForSingleObject(stop, delegate { ui.BeginInvoke((Action)e.Close); }, null, -1, true);
            Application.Run(e); w.Unregister(null); Native.RestoreCursors(); return 0;
        }
    }
}
