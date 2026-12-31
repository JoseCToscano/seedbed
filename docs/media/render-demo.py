# Renders docs/media/demo.gif from docs/media/demo-transcript.json (real seedbed output with timestamps).
# The first apply's 44 s are shown about 12x faster, line timing kept proportional; the second apply in real time.
# Usage: python3 docs/media/render-demo.py   (needs Pillow; macOS Menlo font)
import json, os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
T = json.load(open(os.path.join(HERE, "demo-transcript.json")))
W, H, PAD, LH, COLS = 880, 520, 28, 19, 84
BG, CARD, RULE, INK, DIM, GREEN = "#F8F9F8", "#FFFFFF", "#E4E7E5", "#111111", "#8A908C", "#0E9F4F"  # site tokens
font = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 13)
bold = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 13, index=1)
SPEED = 12.0

def short(line: str) -> str:
    if line.startswith("tx ") and " https://" in line:  # drop the explorer URL, keep the hash and change count
        line = line.split("  https://")[0]
    return line if len(line) <= COLS else line[: COLS - 1] + "…"

def frame(lines, cursor=False, caption=""):
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([14, 14, W - 14, H - 34], radius=12, fill=CARD, outline=RULE)
    d.text((PAD + 4, 26), "seedbed · public testnet", font=font, fill=DIM)
    d.line([14, 50, W - 14, 50], fill=RULE)
    rows = lines[-((H - 110) // LH):]
    y = 62
    for text, kind in rows:
        f, c = font, INK
        if kind == "cmd": f, c = bold, INK
        elif kind == "ok": f, c = bold, GREEN
        elif text.lstrip().startswith("+"): c = GREEN
        elif text.startswith("tx "): c = DIM
        d.text((PAD + 4, y), text, font=f, fill=c)
        y += LH
    if cursor:
        d.rectangle([PAD + 4, y + 2, PAD + 12, y + 15], fill=INK)
    d.text((PAD, H - 26), caption, font=font, fill=DIM)
    return im

frames, durs = [], []
def add(im, ms): frames.append(im); durs.append(int(ms))

cmd = "$ " + T["command"]
shown = []
cap1 = "first apply: 44 s on testnet, shown 12x faster"
shown.append((cmd, "cmd"))  # open on the command itself, so the first frame is never a blank terminal
add(frame(shown, True, cap1), 700)
last = 0.0
for t, line in T["first"]:
    gap = (t - last) * 1000 / SPEED
    if gap > 0: add(frame(shown, True, cap1), gap)
    last = t
    shown.append((short(line), "ok" if line.startswith("Applied") else "out"))
add(frame(shown, False, cap1), 1100)
cmd2 = "$ " + T["command"] + "   # again"
cap2 = "second apply: real time"
for i in range(0, len(cmd2) + 1, 4):
    add(frame(shown + [("", "out"), (cmd2[:i], "cmd")], True, cap2), 40)
shown += [("", "out"), (cmd2, "cmd")]
add(frame(shown, True, cap2), 700)
for t, line in T["second"]:
    shown.append((short(line), "ok"))
add(frame(shown, False, cap2), 2500)

out = os.path.join(HERE, "demo.gif")
frames[0].save(out, save_all=True, append_images=frames[1:], duration=durs, loop=0, optimize=True)
print(out, f"{len(frames)} frames, {sum(durs) / 1000:.1f} s, {os.path.getsize(out) / 1e6:.2f} MB")
