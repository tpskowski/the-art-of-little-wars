using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.ExceptionServices;
using System.Text;
using System.Threading.Tasks;

namespace LittleWars
{
    // Own only the process we launched. Never use a port probe as proof of ownership.
    internal sealed class Server
    {
        readonly string folder;
        readonly string data;
        readonly int port;
        Process child;
        public string Url { get; private set; }
        public string DataDirectory { get { return data; } }
        public bool Running { get { return child != null && !child.HasExited; } }

        public Server(string folder, string data, int port)
        {
            this.folder = folder;
            this.data = data;
            this.port = port;
        }

        public async Task Start()
        {
            if (child != null) throw new InvalidOperationException("Server already started.");
            string client = Path.Combine(folder, "client", "dist");
            if (!File.Exists(Path.Combine(client, "index.html")))
                throw new FileNotFoundException("The web client is missing. Please reinstall the application.");
            var info = new ProcessStartInfo(Path.Combine(folder, "little-wars.exe"), "--desktop") {
                WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["LW_ADDR"] = "127.0.0.1:" + port;
            info.EnvironmentVariables["LW_CLIENT_DIR"] = client;
            info.EnvironmentVariables["LW_DATA_DIR"] = data;
            info.EnvironmentVariables["LW_SECURE_COOKIE"] = "0";
            var process = Process.Start(info);
            child = process;
            var errors = process.StandardError.ReadToEndAsync();
            var timeout = Task.Delay(30000);
            ExceptionDispatchInfo failure;
            try
            {
                while (true)
                {
                    var next = process.StandardOutput.ReadLineAsync();
                    if (await Task.WhenAny(next, timeout) == timeout)
                        throw new TimeoutException("The server did not start within 30 seconds.");
                    string line = await next;
                    if (line == null)
                        throw new IOException("Could not start the local server. Check for another copy on port " +
                            port + ".\n\n" + (await errors).Trim());
                    const string prefix = "The Art of Little Wars · ";
                    if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
                    var address = new Uri(line.Substring(prefix.Length));
                    if (address.Host != "127.0.0.1" || address.Scheme != "http" || (port != 0 && address.Port != port))
                        throw new IOException("Unexpected server address.");
                    Url = address.AbsoluteUri;
                    return;
                }
            }
            catch (Exception ex) { failure = ExceptionDispatchInfo.Capture(ex); }
            await Stop();
            failure.Throw();
        }

        public async Task Stop()
        {
            var process = child;
            if (process == null) return;
            if (!process.HasExited)
            {
                process.StandardInput.Close();
                if (!await Task.Run(() => process.WaitForExit(15000)))
                    throw new TimeoutException("Server is still stopping. Please try again shortly.");
            }
            child = null;
            Url = null;
            process.Dispose();
        }

        public async Task Backup(string destination)
        {
            string root = Path.GetFullPath(data).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string target = Path.GetFullPath(destination);
            if (target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Save backups outside the data folder.");
            if (File.Exists(target)) throw new IOException("Choose a new backup file name.");
            var info = new ProcessStartInfo(Path.Combine(folder, "little-wars.exe"),
                "backup create full --export \"" + target + "\" --json")
            {
                WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["LW_DATA_DIR"] = data;
            using (var process = Process.Start(info))
            {
                var output = process.StandardOutput.ReadToEndAsync();
                var errors = process.StandardError.ReadToEndAsync();
                await Task.Run(() => process.WaitForExit());
                if (process.ExitCode != 0)
                    throw new IOException("Backup failed. " + (await output).Trim() + " " + (await errors).Trim());
            }
        }
    }
}
