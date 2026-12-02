"""Draw the existing AIUsage three-bar mark as dependency-free Chrome PNG icons."""
from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1]


def png(size):
    scale = 4
    pixels = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            colors = []
            for sy in range(scale):
                for sx in range(scale):
                    px = (x + (sx + 0.5) / scale) / size * 108
                    py = (y + (sy + 0.5) / scale) / size * 108
                    dx = max(19 - px, 0, px - 89)
                    dy = max(19 - py, 0, py - 89)
                    inside = dx * dx + dy * dy <= 19 * 19
                    color = (164, 216, 180, 255) if inside else (164, 216, 180, 0)
                    for bx, by, width in [(30, 34, 22), (30, 50, 34), (30, 66, 48)]:
                        if bx <= px < bx + width and by <= py < by + 8:
                            color = (30, 62, 48, 255)
                    colors.append(color)
            row.extend(round(sum(color[c] for color in colors) / len(colors)) for c in range(4))
        pixels.append(bytes(row))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(pixels))) + chunk(b"IEND", b""))


if __name__ == "__main__":
    for icon_size in [16, 32, 48, 128]:
        (ROOT / "icons" / f"{icon_size}.png").write_bytes(png(icon_size))
    print("Generated 16, 32, 48 and 128 px icons from the AIUsage bar mark.")
