# Draws the site's hero art: an order book as a seedbed. Ten plants, one per level of examples/stablecoin-fx.yaml
# (5 bids left, 5 asks right, linear depth 1..5 from the mid outwards); plant height = level size.
# Deterministic dither over the ramp " .:-=+*#%". Prints HTML spans: ink stems/leaves, accent blooms, grey soil.
# Usage: python3 docs/media/ascii-book.py > /tmp/art.html
import math
RAMP = " .:-=+*#%"
W, H = 64, 24
sizes = [5, 4, 3, 2, 1, 1, 2, 3, 4, 5]  # bids (far..near), asks (near..far)
cols = [3, 9, 15, 21, 27, 36, 42, 48, 54, 60]
grid = [[(" ", "") for _ in range(W)] for _ in range(H)]
def thr(x, y): return ((x * 73856093) ^ (y * 19349663)) % 97 / 97  # seeded per cell, same every render
def put(x, y, cov, role):
    if 0 <= x < W and 0 <= y < H and cov > 0.02:
        i = min(len(RAMP) - 1, int(cov * (len(RAMP) - 1) + thr(x, y) * 0.9))
        if i > 0 and RAMP[i] != " ": grid[y][x] = (RAMP[i], role)
soil = H - 2
for i, (cx, s) in enumerate(zip(cols, sizes)):
    top = soil - 3 - s * 3
    for y in range(top + 2, soil):  # stem
        put(cx, y, 0.85, "i")
    for k in range(s):  # leaves, alternating, growing with the level
        y = soil - 3 - k * 3
        d = -1 if (k + i) % 2 else 1
        for t in range(1, 2 + k // 2 + 1):
            put(cx + d * t, y - (t > 1), 0.75 - 0.12 * t, "i")
    r = 1 + s / 3  # bloom
    for y in range(top - 2, top + 3):
        for x in range(cx - 3, cx + 4):
            dd = math.hypot((x - cx) / 1.8, y - top)
            put(x, y, max(0, 1 - dd / r), "a")
for x in range(W):
    grid[soil][x] = ("." if x % 2 == 0 else " ", "m")
    grid[soil + 1][x] = (":" if (x * 7) % 5 == 0 else ".", "m") if x % 3 != 1 else (" ", "")
out = []
for row in grid:
    line, cur, buf = "", None, ""
    for ch, role in row:
        if role != cur:
            if buf: line += f'<span class="{cur}">{buf}</span>' if cur else buf
            cur, buf = role, ""
        buf += ch
    if buf: line += f'<span class="{cur}">{buf}</span>' if cur else buf
    out.append(line.rstrip())
print("\n".join(out))
