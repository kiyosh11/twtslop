"""Generate the extension's geometric shield icon, using only Python's standard library."""
import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "extension" / "icons"
ROOT.mkdir(exist_ok=True)

def polygon(x, y, points):
    inside = False
    j = len(points) - 1
    for i, (xi, yi) in enumerate(points):
        xj, yj = points[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside

shield = [(18, 8), (82, 8), (91, 17), (87, 65), (78, 81), (50, 96), (22, 81), (13, 65), (9, 17)]
letter = [(66, 25), (34, 25), (26, 33), (26, 47), (34, 55), (57, 55), (57, 63), (28, 63), (28, 74), (65, 74), (73, 66), (73, 52), (65, 44), (42, 44), (42, 36), (66, 36)]

def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)

for size in (16, 32, 48, 128):
    rows = bytearray()
    scale = 4
    for py in range(size):
        rows.append(0)
        for px in range(size):
            sums = [0, 0, 0, 0]
            for sy in range(scale):
                for sx in range(scale):
                    x = (px + (sx + 0.5) / scale) * 100 / size
                    y = (py + (sy + 0.5) / scale) * 100 / size
                    color = (184, 237, 108, 255) if polygon(x, y, shield) else (0, 0, 0, 0)
                    if polygon(x, y, letter):
                        color = (25, 37, 14, 255)
                    for index in range(4):
                        sums[index] += color[index]
            rows.extend(round(v / scale**2) for v in sums)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    (ROOT / f"{size}.png").write_bytes(png)
print("Generated 4 extension icons.")
