#!/usr/bin/env python3
"""The film's paintings and prints: Cleveland Museum of Art, Open Access, CC0. Named by the museum's artwork id.
Each one is cut to a full 16:9 frame around what matters in it: (id, centre x, centre y, width), all as a share of the picture.
Usage: tools/film/art.py   (fetches what's missing into tools/film/art, which is not committed)"""
import io, json, os, urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, "art")
# The four with words over them: ringing, asleep, busy, out.
TITLED = [(127571, .58, .28, .84), (166508, .45, .62, .72), (153129, .45, .27, .88), (84370, .50, .36, .92)]
# Bright, full colour pieces, with an ink drawing every few so the colour keeps landing.
FLASH = [
    (118792, .52, .34, .90), (162477, .46, .30, .84), (84371, .50, .40, .90), (168002, .46, .27, .88), (314488, .52, .42, .66), (169298, .48, .42, .86),
    (115067, .46, .62, .92), (135310, .48, .42, .92), (122158, .50, .36, .90), (102850, .42, .34, .80), (142659, .50, .48, .94), (146469, .50, .26, .90),
    (121439, .50, .46, .80), (102578, .62, .34, .62), (143846, .62, .27, .84), (146878, .58, .30, .80), (125234, .55, .46, .90), (162397, .50, .26, .84),
    (155865, .50, .45, .78), (133027, .48, .48, .72), (122716, .50, .42, .80), (79235, .55, .52, .80), (74228, .50, .46, .86), (109442, .50, .42, .84),
    (125249, .50, .45, .86), (102580, .50, .40, .80), (117602, .50, .50, .70),
]
# More for inside the handset, where only all-over colour reads.
INSIDE = [(124971, .50, .50, .80), (164627, .50, .50, .60)]


def fetch(a, cx, cy, w):
    path = os.path.join(OUT, "%d.jpg" % a)
    if os.path.exists(path): return path
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "film"}), timeout=90).read()
    d = json.loads(get("https://openaccess-api.clevelandart.org/api/artworks/%d" % a))["data"]
    if d["share_license_status"] != "CC0": raise SystemExit("%d is not CC0" % a)
    im = Image.open(io.BytesIO(get((d["images"].get("print") or d["images"]["web"])["url"]))).convert("RGB")
    W, H = im.size; bw = w * W; bh = bw * 9 / 16
    if bh > H * .94: bh = H * .94; bw = bh * 16 / 9
    x = min(max(cx * W - bw / 2, 0), W - bw); y = min(max(cy * H - bh / 2, 0), H - bh)
    im.crop((round(x), round(y), round(x + bw), round(y + bh))).resize((2112, 1188), Image.LANCZOS).save(path, quality=90)
    print(a, d["title"][:50], im.size, flush=True)
    return path


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for p in TITLED + FLASH + INSIDE: fetch(*p)
