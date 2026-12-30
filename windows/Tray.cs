using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace LittleWars
{
    internal sealed class Tray : ApplicationContext
    {
        const string Title = "The Art of Little Wars";
        const string Instance = @"Local\TheArtOfLittleWars.Desktop";
        readonly Version installed = Version.Parse(Assembly.GetExecutingAssembly().GetName().Version.ToString(3));
        readonly string preferences;
        readonly NotifyIcon icon = new NotifyIcon();
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 500 };
        readonly ToolStripMenuItem automatic = new ToolStripMenuItem("Check daily for updates");
        readonly ToolStripMenuItem available = new ToolStripMenuItem { Visible = false };
        readonly ToolStripMenuItem check = new ToolStripMenuItem("Check for updates...");
        readonly EventWaitHandle activate;
        readonly Server server;
        bool busy, openWhenReady, checking, quitting;
        DateTime nextCheck;
        Release newer;

        [STAThread]
        static void Main(string[] args)
        {
            bool startup = Array.IndexOf(args, "--startup") >= 0;
            bool created;
            using (var single = new Mutex(false, Instance, out created))
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, Instance + ".Open"))
            {
                if (!created)
                {
                    if (!startup) signal.Set();
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
                try
                {
                    string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    string data = Environment.GetEnvironmentVariable("LW_DATA_DIR") ?? Path.Combine(local, "the-art-of-little-wars");
                    if (!Path.IsPathRooted(data)) throw new IOException("Use an absolute LW_DATA_DIR for the desktop application.");
                    var server = new Server(AppDomain.CurrentDomain.BaseDirectory, Path.GetFullPath(data), 4370);
                    using (var tray = new Tray(signal, !startup, server, Path.Combine(local, "Little Wars Desktop")))
                        Application.Run(tray);
                }
                catch (Exception ex) { Error(ex); }
            }
        }

        internal Tray(EventWaitHandle activate, bool open, Server server, string preferences)
        {
            this.activate = activate;
            this.server = server;
            this.preferences = preferences;
            openWhenReady = open;
            menu.Items.Add(Title + "  " + installed).Enabled = false;
            menu.Items.Add("Open application", null, (s, e) => Open());
            menu.Items.Add("Open data folder", null, (s, e) => Launch(server.DataDirectory));
            menu.Items.Add("Create backup...", null, async (s, e) => await Backup());
            menu.Items.Add(new ToolStripSeparator());
            available.Click += (s, e) => Launch(newer.Page);
            menu.Items.Add(available);
            check.Click += async (s, e) => await Check(true);
            menu.Items.Add(check);
            automatic.Checked = !File.Exists(Path.Combine(preferences, "manual-only"));
            nextCheck = File.GetLastWriteTimeUtc(Path.Combine(preferences, "last-check")).AddDays(1);
            automatic.Click += (s, e) => {
                try
                {
                    Directory.CreateDirectory(preferences);
                    string flag = Path.Combine(preferences, "manual-only");
                    if (automatic.Checked) File.WriteAllText(flag, "");
                    else File.Delete(flag);
                    automatic.Checked = !automatic.Checked;
                }
                catch (Exception ex) { Error(ex); }
            };
            menu.Items.Add(automatic);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit and stop server", null, async (s, e) => await Quit());
            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += (s, e) => Open();
            icon.BalloonTipClicked += (s, e) => { if (newer != null) Launch(newer.Page); };
            icon.Visible = true;
            timer.Tick += Tick;
            timer.Start();
            SetBusy("Starting");
            SynchronizationContext.Current.Post(async _ => {
                try { await server.Start(); }
                catch (Exception ex) { Error(ex); ExitThread(); return; }
                SetBusy(null);
                if (openWhenReady) Open();
            }, null);
        }

        static void Error(Exception ex)
        {
            MessageBox.Show(ex.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        static void Launch(string path)
        {
            try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
            catch (Exception ex) { Error(ex); }
        }

        void Open()
        {
            if (busy) { openWhenReady = true; return; }
            openWhenReady = false;
            if (server.Running) Launch(server.Url);
        }

        void SetBusy(string status)
        {
            busy = status != null;
            menu.Enabled = !busy;
            icon.Text = Title + " · " + (status ?? "Running");
        }

        async void Tick(object sender, EventArgs e)
        {
            if (activate.WaitOne(0)) Open();
            if (busy || quitting) return;
            if (!server.Running)
            {
                timer.Stop();
                Error(new IOException("The local server stopped unexpectedly. Reopen the application to restart it."));
                ExitThread();
                return;
            }
            if (automatic.Checked && DateTime.UtcNow >= nextCheck) await Check(false);
        }

        async Task Check(bool manual)
        {
            if (checking) return;
            checking = true;
            check.Enabled = false;
            nextCheck = DateTime.UtcNow.AddDays(1);
            try
            {
                try
                {
                    Directory.CreateDirectory(preferences);
                    File.WriteAllText(Path.Combine(preferences, "last-check"), "");
                }
                catch (IOException) { /* Keep the in-memory schedule. */ }
                catch (UnauthorizedAccessException) { }
                var release = await Release.Check(installed);
                if (quitting) return;
                newer = release;
                available.Visible = newer != null;
                if (newer != null) available.Text = "View release " + newer.Tag + " on GitHub";
                if (manual)
                {
                    if (newer == null) MessageBox.Show("No newer stable release is available.", Title);
                    else if (MessageBox.Show("Version " + newer.Tag + " is available. Open the GitHub release page?",
                        Title, MessageBoxButtons.YesNo) == DialogResult.Yes) Launch(newer.Page);
                }
                else if (newer != null)
                    icon.ShowBalloonTip(7000, Title, "Version " + newer.Tag + " is available. Click to view on GitHub.", ToolTipIcon.Info);
            }
            catch (Exception ex)
            {
                if (manual && !quitting) Error(new IOException("Could not check GitHub for a public release.\n\n" + ex.Message));
            }
            finally { checking = false; if (!quitting) check.Enabled = true; }
        }

        async Task Backup()
        {
            if (busy) return;
            bool encrypted = !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("LW_BACKUP_KEY_FILE"));
            string extension = encrypted ? ".alwbackup.zip.enc" : ".alwbackup.zip";
            using (var dialog = new SaveFileDialog {
                Title = "Export a private library backup", Filter = "ALW backup|*" + extension,
                FileName = "Little-Wars-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + extension
            })
            {
                if (dialog.ShowDialog() != DialogResult.OK) return;
                if (MessageBox.Show("Wait for Saved in each open editor. A local backup and an exported copy will be created. " +
                    "They contain accounts, sessions, saved lists and installed games. " +
                    (encrypted ? "Keep the recovery key safe." : "These files are unencrypted. Keep them private."),
                    Title, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;
                SetBusy("Backing up");
                try
                {
                    await server.Backup(dialog.FileName);
                    MessageBox.Show("Backup verified and exported.", Title);
                }
                catch (Exception ex) { Error(ex); }
                SetBusy(null);
                if (openWhenReady) Open();
            }
        }

        internal async Task Quit()
        {
            if (busy) return;
            quitting = true;
            SetBusy("Stopping");
            try { await server.Stop(); ExitThread(); }
            catch (Exception ex) { Error(ex); quitting = false; SetBusy(null); }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                quitting = true;
                timer.Dispose();
                icon.Visible = false;
                icon.Dispose();
                menu.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
