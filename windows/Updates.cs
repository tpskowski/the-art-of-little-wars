using System;
using System.IO;
using System.Net.Http;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace LittleWars
{
    [DataContract]
    internal sealed class Release
    {
        const string Repository = "tpskowski/the-art-of-little-wars";
        const string Endpoint = "https://api.github.com/repos/" + Repository + "/releases/latest";

        [DataMember(Name = "tag_name", IsRequired = true)] public string Tag { get; set; }
        [DataMember(Name = "draft", IsRequired = true)] public bool Draft { get; set; }
        [DataMember(Name = "prerelease", IsRequired = true)] public bool Preview { get; set; }

        // Never launch an arbitrary URL or execute a downloaded asset.
        public string Page { get { return "https://github.com/" + Repository + "/releases/tag/" + Tag; } }

        public static Release Newer(string json, Version installed)
        {
            var serializer = new DataContractJsonSerializer(typeof(Release));
            using (var input = new MemoryStream(Encoding.UTF8.GetBytes(json)))
            {
                var item = (Release)serializer.ReadObject(input);
                if (item == null || !Regex.IsMatch(item.Tag ?? "", @"\Av?[0-9]+\.[0-9]+\.[0-9]+\z"))
                    throw new InvalidDataException("Expected a stable vMajor.Minor.Patch GitHub release.");
                var version = Version.Parse(item.Tag.TrimStart('v'));
                return !item.Draft && !item.Preview && version > installed ? item : null;
            }
        }

        public static async Task<Release> Check(Version installed)
        {
            using (var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }))
            {
                client.Timeout = TimeSpan.FromSeconds(12);
                client.MaxResponseContentBufferSize = 1024 * 1024;
                client.DefaultRequestHeaders.UserAgent.ParseAdd("The-Art-of-Little-Wars/" + installed);
                client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
                using (var response = await client.GetAsync(Endpoint))
                {
                    if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
                        throw new InvalidOperationException("No public stable release is available at this repository yet.");
                    response.EnsureSuccessStatusCode();
                    return Newer(await response.Content.ReadAsStringAsync(), installed);
                }
            }
        }
    }
}
