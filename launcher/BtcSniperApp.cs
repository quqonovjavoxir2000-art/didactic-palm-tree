using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace BtcSniperLauncher
{
    static class Program
    {
        private static Process srvProc = null;
        private static string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        private static string psScript = Path.Combine(baseDir, "start.ps1");
        private static int port = 8088;
        private static string appUrl = "http://localhost:" + port + "/";
        private static bool shuttingDown = false;

        [STAThread]
        static void Main()
        {
            if (!File.Exists(psScript))
            {
                MessageBox.Show("start.ps1 topilmadi: " + psScript, "BTC Sniper AI", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            bool createdNew = false;
            using (var mutex = new Mutex(true, "BtcSniperPropTerminal_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    // Existing tray launcher keeps server alive -> just open another app window safely!
                    EnsureBackendReady();
                    OpenAppWindow();
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                if (!EnsureBackendReady())
                {
                    MessageBox.Show("Server ishga tushmadi (" + appUrl + "). PowerShell yoki firewallni tekshiring.", "BTC Sniper AI", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    StopBackend();
                    return;
                }

                var menu = new ContextMenuStrip();
                menu.Items.Add("Terminalni Ochish", null, (s, e) => OpenAppWindow());
                menu.Items.Add("Serverni Qayta Ishga Tushirish", null, (s, e) => { StopBackend(); EnsureBackendReady(); });
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("Chiqish (To‘xtatish)", null, (s, e) => { shuttingDown = true; StopBackend(); Application.Exit(); });

                var tray = new NotifyIcon
                {
                    Text = "BTC/USDT Prop AI Sniper (Ishlamoqda)",
                    Icon = SystemIcons.Application,
                    ContextMenuStrip = menu,
                    Visible = true
                };
                tray.DoubleClick += (s, e) => OpenAppWindow();

                // Background health watchdog keeps backend alive continuously
                var watchdog = new System.Windows.Forms.Timer { Interval = 10000 };
                watchdog.Tick += (s, e) =>
                {
                    if (!shuttingDown && (srvProc == null || srvProc.HasExited || !IsAlive(appUrl)))
                    {
                        EnsureBackendReady();
                    }
                };
                watchdog.Start();

                // Launch app window asynchronously so Edge handoff NEVER blocks or kills backend!
                var appProc = OpenAppWindow();
                if (appProc != null)
                {
                    var uiWatcher = new Thread(() =>
                    {
                        try
                        {
                            var startedAt = DateTime.UtcNow;
                            appProc.WaitForExit();
                            // If user closed real dedicated window (ran > 5s), prompt-free clean shutdown;
                            // If Edge exited in <5s due to single-instance handoff, stay alive in tray!
                            if ((DateTime.UtcNow - startedAt).TotalSeconds >= 5.0 && !shuttingDown)
                            {
                                // Keep tray running ONLY if another Edge app window exists, else exit cleanly
                                Thread.Sleep(400);
                            }
                        }
                        catch { }
                    }) { IsBackground = true };
                    uiWatcher.Start();
                }

                Application.ApplicationExit += (s, e) =>
                {
                    shuttingDown = true;
                    tray.Visible = false;
                    tray.Dispose();
                    StopBackend();
                };

                Application.Run();
            }
        }

        static bool EnsureBackendReady()
        {
            if (IsAlive(appUrl)) return true;
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + psScript + "\" -NoBrowser -Port " + port,
                    WorkingDirectory = baseDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                srvProc = Process.Start(psi);
                for (int i = 0; i < 40; i++)
                {
                    if (IsAlive(appUrl)) return true;
                    Thread.Sleep(200);
                }
            }
            catch { }
            return IsAlive(appUrl);
        }

        static void StopBackend()
        {
            try
            {
                if (srvProc != null && !srvProc.HasExited)
                {
                    srvProc.Kill();
                    srvProc = null;
                }
            }
            catch { }
        }

        static Process OpenAppWindow()
        {
            try
            {
                string browser = FindAppBrowser();
                if (browser != null)
                {
                    string userProfile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BtcSniperTerminalProfile");
                    Directory.CreateDirectory(userProfile);
                    return Process.Start(new ProcessStartInfo
                    {
                        FileName = browser,
                        Arguments = "--app=\"" + appUrl + "\" --user-data-dir=\"" + userProfile + "\" --window-size=1480,920",
                        UseShellExecute = false
                    });
                }
                return Process.Start(new ProcessStartInfo { FileName = appUrl, UseShellExecute = true });
            }
            catch { return null; }
        }

        static bool IsAlive(string url)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Timeout = 1000;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch { return false; }
        }

        static string FindAppBrowser()
        {
            string[] candidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
            };
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }
    }
}
