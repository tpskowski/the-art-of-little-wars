// The favicon uses only solid, filled paths in a 64-unit square. WPF can
// draw their path data directly at each Windows icon size.
using System.IO;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Xml;

static class IconBuilder
{
    static byte[] Render(XmlDocument svg, int size)
    {
        var visual = new DrawingVisual();
        using (var drawing = visual.RenderOpen())
        {
            drawing.PushTransform(new ScaleTransform(size / 64.0, size / 64.0));
            foreach (XmlElement path in svg.GetElementsByTagName("path"))
            {
                var color = (Color)ColorConverter.ConvertFromString(path.GetAttribute("fill"));
                var shape = Geometry.Parse("F1 " + path.GetAttribute("d")); // SVG nonzero fill rule
                drawing.DrawGeometry(new SolidColorBrush(color), null, shape);
            }
        }
        var bitmap = new RenderTargetBitmap(size, size, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(visual);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using (var output = new MemoryStream())
        {
            encoder.Save(output);
            return output.ToArray();
        }
    }

    [System.STAThread]
    static void Main(string[] args)
    {
        var svg = new XmlDocument();
        svg.Load(args[1]);
        int[] sizes = { 16, 20, 24, 32, 40, 48, 64, 128, 256 };
        using (var file = new BinaryWriter(File.Create(args[0])))
        {
            file.Write((short)0);
            file.Write((short)1);
            file.Write((short)sizes.Length);
            int offset = 6 + sizes.Length * 16;
            foreach (int size in sizes)
            {
                byte[] png = Render(svg, size);
                if (size == 256) File.WriteAllBytes(Path.ChangeExtension(args[0], ".png"), png);
                file.Write((byte)size);
                file.Write((byte)size);
                file.Write((short)0);
                file.Write((short)1);
                file.Write((short)32);
                file.Write(png.Length);
                file.Write(offset);
                long next = file.BaseStream.Position;
                file.BaseStream.Position = offset;
                file.Write(png);
                offset += png.Length;
                file.BaseStream.Position = next;
            }
        }
    }
}
