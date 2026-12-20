// Vynoriq Enhance Setup: our own installer window. The real work (files, shortcuts, registry, uninstaller) is done by the
// electron-builder NSIS installer that build.py adds to the end of this exe; we run it silently and show its true progress.
// Built with the C# compiler that is part of Windows (.NET Framework 4.x), so users need nothing extra.
using System; using System.Diagnostics; using System.IO; using System.Linq; using System.Reflection; using System.Runtime.InteropServices; using System.Security.Cryptography;
using System.Threading; using System.Threading.Tasks; using System.Windows; using System.Windows.Controls; using System.Windows.Input; using System.Windows.Interop; using System.Windows.Markup; using System.Windows.Media;
using System.Windows.Media.Animation; using System.Windows.Media.Imaging; using System.Windows.Shell; using System.Windows.Threading; using Microsoft.Win32;
[assembly: AssemblyTitle("Vynoriq Enhance Setup")][assembly: AssemblyProduct("Vynoriq Enhance")][assembly: AssemblyCompany("Vynoriq")][assembly: AssemblyCopyright("Copyright © 2026 Vynoriq")]
[assembly: AssemblyVersion("@VER@.0")][assembly: AssemblyFileVersion("@VER@.0")][assembly: AssemblyInformationalVersion("@VER@")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]
static class Setup {
  const string App = "Vynoriq Enhance", AppKey = "42809386-c094-548f-864d-6a881642876a", Magic = "VYNSETUP1"; const long NeedBytes = 1100L << 20, IoTotal = @IO@;
  [StructLayout(LayoutKind.Sequential)] struct Io { public ulong a, b, c, read, write, other; }
  [DllImport("kernel32.dll")] static extern bool GetProcessIoCounters(IntPtr h, out Io c);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
  class Bad : Exception { public string T; public Bad(string t, string m) : base(m) { T = t; } }
  static Window w; static string dir; static bool busy, upd; static double target, shown; static string self = Assembly.GetExecutingAssembly().Location;
  static T F<T>(string n) where T : class { return (T)w.FindName(n); }
  static Stream Res(string n) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(n); }
  static BitmapImage Img(string n) { var b = new BitmapImage(); b.BeginInit(); b.CacheOption = BitmapCacheOption.OnLoad; b.StreamSource = Res(n); b.EndInit(); b.Freeze(); return b; }

  [STAThread] static int Main(string[] args) {
    upd = args.Contains("--updated") && args.Contains("--force-run"); // started by the app itself: no questions, only our progress page, then the app opens again
    if (!upd && args.Any(a => a.ToUpperInvariant() == "/S")) { // quiet install for IT tools: all switches go to the inner installer (/S /D=path)
      string t = null; try { t = Unpack(null); var line = Environment.CommandLine.Trim(); int i = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
        using (var p = Process.Start(new ProcessStartInfo(t, line.Substring(i).Trim()) { UseShellExecute = false })) { p.WaitForExit(); return p.ExitCode; } }
      catch { return 2; } finally { Clean(t); } }
    bool first; using (new Mutex(true, "VynoriqEnhanceSetup", out first)) { if (!first) return 0; new Application(); Build(); return Application.Current.Run(w); }
  }
  static string Installed() { using (var k = Registry.CurrentUser.OpenSubKey("Software\\" + AppKey)) { var d = k == null ? null : k.GetValue("InstallLocation") as string; return d != null && File.Exists(Path.Combine(d, App + ".exe")) ? d : null; } }

  static void Build() {
    using (var r = new StreamReader(Res("ui.xaml"))) w = (Window)XamlReader.Parse(r.ReadToEnd());
    WindowChrome.SetWindowChrome(w, new WindowChrome { CaptionHeight = 40, ResizeBorderThickness = new Thickness(0), GlassFrameThickness = new Thickness(0, 0, 0, 1), UseAeroCaptionButtons = false });
    w.SourceInitialized += (s, e) => { int round = 2; try { DwmSetWindowAttribute(new WindowInteropHelper(w).Handle, 33, ref round, 4); } catch { } };
    F<Image>("Before").Source = Img("before.jpg"); F<Image>("After").Source = Img("after.jpg"); F<Image>("V").Source = Img("icon.png"); F<Image>("Icon1").Source = F<Image>("Icon2").Source = Img("icon.png"); w.Icon = Img("icon.png");
    using (var r = new StreamReader(Res("licences.txt"))) F<TextBox>("LicT").Text = r.ReadToEnd();
    var old = Installed(); dir = old ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", App);
    F<TextBlock>("Ver").Text = "Version @VER@  ·  Free"; if (old != null) F<Button>("Go").Content = "Install again"; ShowDir();
    if (SystemParameters.ClientAreaAnimation) Move(); 
    F<Button>("Min").Click += (s, e) => w.WindowState = WindowState.Minimized; F<Button>("X").Click += (s, e) => w.Close(); F<Button>("Fin").Click += (s, e) => w.Close();
    w.Closing += (s, e) => { if (busy) e.Cancel = true; };
    w.PreviewKeyDown += (s, e) => { if (e.Key == Key.Escape) { if (F<Grid>("LicBox").IsVisible) F<Grid>("LicBox").Visibility = Visibility.Collapsed; else w.Close(); } };
    F<Button>("Lic").Click += (s, e) => { F<Grid>("LicBox").Visibility = Visibility.Visible; F<Button>("LicOk").Focus(); }; F<Button>("LicOk").Click += (s, e) => F<Grid>("LicBox").Visibility = Visibility.Collapsed;
    F<Button>("Pick").Click += (s, e) => PickDir(); F<Button>("Back").Click += (s, e) => { if (upd) { OpenApp(); w.Close(); } else Page("Start"); }; F<Button>("Go").Click += (s, e) => Install(); F<Button>("Again").Click += (s, e) => Install();
    F<Button>("Open").Click += (s, e) => { OpenApp(); w.Close(); };
    if (upd) { w.Title = "Updating " + App; F<TextBlock>("WorkT").Text = "Updating"; F<TextBlock>("WorkP").Text = "Your settings and your list of videos are kept. The app opens again by itself."; F<Button>("Back").Content = "Open the app"; Page("Work"); w.Loaded += (s, e) => Install(); }
    var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(33) }; t.Tick += (s, e) => { shown += (target - shown) * .12; if (target >= 1 && shown > .995) shown = 1; F<TextBlock>("Pct").Text = Math.Floor(shown * 100) + "%"; F<Border>("Fill").Width = F<Grid>("Bar").ActualWidth * shown; }; t.Start();
  }
  
  static void OpenApp() { try { Process.Start(new ProcessStartInfo(Path.Combine(dir, App + ".exe"), upd && target >= 1 ? "--updated" : "") { WorkingDirectory = dir, UseShellExecute = false }); } catch { } }
  static void Move() { // before/after line, slowly from side to side
    var ease = new SineEase { EasingMode = EasingMode.EaseInOut }; Func<double, double, DoubleAnimation> a = (x, y) => new DoubleAnimation(x, y, TimeSpan.FromSeconds(5)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, EasingFunction = ease };
    F<TranslateTransform>("LineX").BeginAnimation(TranslateTransform.XProperty, a(430, 150)); F<TranslateTransform>("CutX").BeginAnimation(TranslateTransform.XProperty, a(430 - 560, 150 - 560)); }
  static void Page(string n) { foreach (var p in new[] { "Start", "Work", "Done", "Fail" }) { var g = F<Grid>(p); g.Visibility = p == n ? Visibility.Visible : Visibility.Collapsed; if (p == n && SystemParameters.ClientAreaAnimation) g.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(220))); } }
  static void ShowDir() { string free = ""; try { free = ", " + (new DriveInfo(Path.GetPathRoot(dir)).AvailableFreeSpace / 1e9).ToString("0") + " GB free"; } catch { } F<TextBlock>("Need").Text = "Needs 920 MB" + free; F<TextBlock>("Dir").Text = dir; F<TextBlock>("Dir").ToolTip = dir; }
  static void PickDir() { using (var d = new System.Windows.Forms.FolderBrowserDialog { Description = "Choose where to install Vynoriq Enhance", SelectedPath = Directory.Exists(dir) ? dir : "" }) if (d.ShowDialog() == System.Windows.Forms.DialogResult.OK) {
      // always our own folder: uninstall removes the whole folder, so it must never be one the user already uses
      dir = string.Equals(Path.GetFileName(d.SelectedPath.TrimEnd('\\')), App, StringComparison.OrdinalIgnoreCase) ? d.SelectedPath : Path.Combine(d.SelectedPath, App); ShowDir(); } }
  static void Say(string s) { w.Dispatcher.BeginInvoke(new Action(() => F<TextBlock>("Step").Text = s)); }

  static async void Install() {
    busy = true; target = shown = 0; Page("Work"); F<Button>("X").IsEnabled = false; bool desk = F<CheckBox>("Desk").IsChecked == true; Bad err = null;
    try { await Task.Run(() => Run(desk)); } catch (Bad b) { err = b; } catch (Exception e) { err = new Bad("Setup could not finish", e.Message); }
    if (err == null) { target = 1; await Task.Delay(900); }
    busy = false; F<Button>("X").IsEnabled = true;
    if (err != null) { F<TextBlock>("FailT").Text = err.T; F<TextBlock>("FailP").Text = err.Message; Page("Fail"); F<Button>("Again").Focus(); } else if (upd) { OpenApp(); await Task.Delay(1500); w.Close(); return; } else { Page("Done"); F<Button>("Open").Focus(); }
    if (!w.IsActive) { var f = w.TaskbarItemInfo ?? (w.TaskbarItemInfo = new TaskbarItemInfo()); f.ProgressState = TaskbarItemProgressState.None; }
  }
  static void Run(bool desk) {
    if (upd) { Say("Waiting for the app to close"); for (int i = 0; i < 40 && Process.GetProcessesByName(App).Length > 0; i++) Thread.Sleep(500);
      foreach (var p in Process.GetProcessesByName(App)) try { p.Kill(); p.WaitForExit(5000); } catch { } } // it saved everything before it started us, so after 20 s it only hangs
    if (Process.GetProcessesByName(App).Length > 0) throw new Bad("Vynoriq Enhance is open", "Close the app first, then press Try again.");
    Say("Checking the download");
    try { Directory.CreateDirectory(dir); var probe = Path.Combine(dir, ".write-test"); File.WriteAllText(probe, ""); File.Delete(probe); } catch { throw new Bad("This folder cannot be used", "Windows does not allow writing to " + dir + ". Go back and choose another folder."); }
    foreach (var p in new[] { dir, Path.GetTempPath() }) try { if (new DriveInfo(Path.GetPathRoot(p)).AvailableFreeSpace < NeedBytes + (p == dir ? 0 : 400L << 20)) throw new Bad("Not enough space", "Drive " + Path.GetPathRoot(p) + " needs about 1.5 GB free while installing. Free some space and try again."); } catch (ArgumentException) { }
    string t = null; try { t = Unpack(v => target = v * .12); Say("Copying the app and its AI models");
      using (var p = Process.Start(new ProcessStartInfo(t, (upd ? "--updated " : "") + "/S /D=" + dir) { UseShellExecute = false })) { Io c; while (!p.WaitForExit(120)) if (GetProcessIoCounters(p.Handle, out c)) { target = Math.Max(target, .12 + .87 * Math.Min(1, c.write / (double)IoTotal)); if (c.write >= IoTotal * .97) Say("Finishing"); }
        if (Environment.GetEnvironmentVariable("VYN_SETUP_LOG") != null && GetProcessIoCounters(p.Handle, out c)) File.WriteAllText(Environment.GetEnvironmentVariable("VYN_SETUP_LOG"), c.write.ToString());
        if (p.ExitCode != 0 || !File.Exists(Path.Combine(dir, App + ".exe"))) throw new Bad("Setup could not finish", "Windows stopped the installation (code " + p.ExitCode + "). Restart your PC and try again. If it still fails, write to support@vynoriq.com."); } }
    finally { Clean(t); }
    if (!desk && !upd) try { File.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), App + ".lnk")); } catch { }
  }
  // exe layout: [this program][NSIS installer][32 bytes SHA-256][8 bytes length][magic]
  static string Unpack(Action<double> prog) {
    var d = Path.Combine(Path.GetTempPath(), "vynoriq-setup-" + Guid.NewGuid().ToString("N").Substring(0, 8)); Directory.CreateDirectory(d); var o = Path.Combine(d, "Vynoriq Enhance Setup.exe"); bool ok = false;
    try { using (var f = File.OpenRead(self)) using (var sha = SHA256.Create()) {
        int tail = 32 + 8 + Magic.Length; var b = new byte[tail]; f.Seek(-tail, SeekOrigin.End); f.Read(b, 0, tail); long len = BitConverter.ToInt64(b, 32);
        if (System.Text.Encoding.ASCII.GetString(b, 40, Magic.Length) == Magic && len > 0 && len < f.Length) { f.Seek(-tail - len, SeekOrigin.End); long left = len; var buf = new byte[1 << 20];
          using (var w2 = File.Create(o)) while (left > 0) { int n = f.Read(buf, 0, (int)Math.Min(buf.Length, left)); if (n == 0) break; sha.TransformBlock(buf, 0, n, null, 0); w2.Write(buf, 0, n); left -= n; if (prog != null) prog(1 - left / (double)len); }
          sha.TransformFinalBlock(buf, 0, 0); ok = left == 0 && sha.Hash.SequenceEqual(b.Take(32)); } }
      if (!ok) throw new Bad("The download is damaged", "This setup file is not complete. Download it again from vynoriq.com/enhance."); return o; }
    catch { Clean(o); throw; }
  }
  static void Clean(string f) { if (f != null) for (int i = 0; i < 5; i++) try { Directory.Delete(Path.GetDirectoryName(f), true); return; } catch { Thread.Sleep(300); } }
}
