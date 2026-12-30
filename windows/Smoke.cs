using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Threading.Tasks;
using System.Windows.Forms;
using LittleWars;

static class Smoke
{
    static void Expect(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    static void Versions()
    {
        var current = new Version(0, 9, 0);
        const string json = "{\"tag_name\":\"v0.10.0\",\"prerelease\":false,\"draft\":false}";
        var release = Release.Newer(json, current);
        Expect(release.Page == "https://github.com/tpskowski/the-art-of-little-wars/releases/tag/v0.10.0", "Release link");
        Expect(Release.Newer(json.Replace("v0.10.0", "0.9.0"), current) == null, "Same version");
        Expect(Release.Newer(json, new Version(1, 0, 0)) == null, "Older version");
        Expect(Release.Newer(json.Replace("prerelease\":false", "prerelease\":true"), current) == null, "Preview");
        Expect(Release.Newer(json.Replace("draft\":false", "draft\":true"), current) == null, "Draft");
        try { Release.Newer(json.Replace("v0.10.0", "../other"), current); }
        catch (InvalidDataException) { return; }
        throw new Exception("Unexpected tag accepted");
    }

    static async Task Test(Server server, string folder)
    {
        using (var client = new HttpClient(new HttpClientHandler { UseProxy = false }))
        {
            await server.Start();
            var home = await client.GetStringAsync(server.Url);
            Expect(home.Contains("The Art of Little Wars"), "Client missing");
            Expect(await client.GetStringAsync(server.Url + "little-wars") == home, "System link failed");
            var assets = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "client", "dist", "assets");
            foreach (var file in Directory.GetFiles(assets))
            {
                var path = "assets/" + Path.GetFileName(file);
                var served = await client.GetByteArrayAsync(server.Url + path);
                Expect(served.SequenceEqual(File.ReadAllBytes(file)), "Wrong bundled asset: " + path);
            }
            var library = Path.Combine(folder, "library");
            File.WriteAllText(Path.Combine(library, "modules", "sample.txt"), "backup fixture");
            string backup = Path.Combine(folder, "library backup.alwbackup.zip");
            await server.Backup(backup);
            using (var archive = ZipFile.OpenRead(backup))
            {
                Expect(archive.GetEntry("library.sqlite").Length > 0, "Database not backed up");
                Expect(archive.GetEntry("modules/sample.txt") == null, "Unregistered file in archive");
                Expect(archive.GetEntry("manifest.json") != null && archive.GetEntry("manifest.sha256") != null, "Manifest missing");
            }
            Expect((await client.GetStringAsync(server.Url + "api/v1/health")).Contains("\"ok\""), "Restart failed");
            bool refused = false;
            try { await server.Backup(Path.Combine(library, "recursive.zip")); }
            catch (IOException) { refused = true; }
            Expect(refused && server.Running, "Unsafe backup path");
            var other = new Server(AppDomain.CurrentDomain.BaseDirectory, Path.Combine(folder, "other"), new Uri(server.Url).Port);
            try
            {
                await other.Start();
                await other.Stop();
                throw new Exception("Port conflict was not detected");
            }
            catch (IOException) { Expect(!other.Running && server.Running, "Second process took over"); }
        }
    }

    static void TestTray(Server server, string folder)
    {
        // Exercise the real notification icon and message loop without opening a
        // browser, contacting GitHub or modifying the user's desktop preferences.
        File.WriteAllText(Path.Combine(folder, "manual-only"), "");
        Application.EnableVisualStyles();
        System.Threading.SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        using (var signal = new System.Threading.AutoResetEvent(false))
        using (var tray = new Tray(signal, false, server, folder))
        using (var timer = new Timer { Interval = 100 })
        {
            bool ready = false;
            var deadline = DateTime.UtcNow.AddSeconds(35);
            timer.Tick += async (s, e) => {
                if (DateTime.UtcNow > deadline) { Application.Exit(); return; }
                if (server.Url == null) return;
                timer.Stop();
                ready = server.Running;
                await tray.Quit();
            };
            timer.Start();
            Application.Run(tray);
            Expect(ready && !server.Running, "Tray lifecycle failed");
        }
    }

    [STAThread]
    static void Main()
    {
        Versions();
        string folder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "test-" + Guid.NewGuid().ToString("N"));
        var server = new Server(AppDomain.CurrentDomain.BaseDirectory, Path.Combine(folder, "library"), 0);
        try { Test(server, folder).GetAwaiter().GetResult(); }
        finally { server.Stop().GetAwaiter().GetResult(); }
        Expect(!server.Running, "Server still running");
        TestTray(server, folder);
        Console.WriteLine("Passed release checks, client assets, system link, backup, restart, port conflict, tray startup and shutdown.");
    }
}
