"""App icons from the same three-bar mark as the Chrome extension (chrome-extension/scripts/make-icons.py)."""
import importlib.util
from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("ext_icons", ROOT.parent / "chrome-extension" / "scripts" / "make-icons.py")
ext = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ext)


def template(size):
    """Mac menu bar: black bars on transparent (macOS recolours it for light and dark menu bars)."""
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            px, py = (x + 0.5) / size * 108, (y + 0.5) / size * 108
            on = any(bx <= px < bx + w and by <= py < by + 12 for bx, by, w in [(18, 24, 42), (18, 48, 60), (18, 72, 78)])
            row.extend((0, 0, 0, 255 if on else 0))
        rows.append(bytes(row))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))


def ico(sizes):
    """Windows .ico holding PNG images (allowed since Windows Vista)."""
    images = [ext.png(size) for size in sizes]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    for size, data in zip(sizes, images):
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return header + entries + b"".join(images)


if __name__ == "__main__":
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    (build / "icon.png").write_bytes(ext.png(512))
    (build / "icon.ico").write_bytes(ico([16, 24, 32, 48, 64, 128, 256]))
    (build / "tray.png").write_bytes(template(18))
    (build / "tray@2x.png").write_bytes(template(36))
    print("Generated build/icon.png, icon.ico, tray.png and tray@2x.png.")
