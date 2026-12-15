#!/usr/bin/env python3
"""Cuts the landing film, a sister to Joshua Tree's: full frame, on the beat of our own waltz (score.py).

The phone rings over four paintings. Then 27 more museum pieces (Cleveland Museum of Art, Open Access, CC0, see art.py) flash by
full screen, one a beat, then two, then three, and again inside the handset, until it's answered: our logo, and Millie's voice.
Every picture is brought to the same overall brightness and no beat has more than three, so the flashing is never light to dark.

Needs ffmpeg, numpy and Pillow, and a Mac for the title face (Charter).
Usage: tools/film/build.py [--out film.mp4]"""
import argparse, math, os, re, subprocess, tempfile
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import art

HERE = os.path.dirname(os.path.abspath(__file__)); LANDING = os.path.join(HERE, "..", "..", "landing")
W, H, FPS, BEAT, PICKUP, LONG = 1920, 1080, 24, .5, 36, 28.5
WHITE, NAVY, TOP, LOW = (255, 255, 255), (8, 19, 48), (58, 110, 224), (8, 71, 196)
ease = lambda t: (lambda t: t * t * (3 - 2 * t))(max(0.0, min(1.0, t)))
charter = lambda s: next(f for f in (ImageFont.truetype("/System/Library/Fonts/Supplemental/Charter.ttc", s, index=i) for i in range(8)) if f.getname()[1] == "Black Italic")
mono = lambda s: ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", s, index=1)

TITLES = ["It’s ringing.", "You’re asleep.", "You’re busy.", "You’re out."]
SAID = [(0, 2.1, "Hi, you’ve reached Joshua’s line."), (2.26, 4.35, "I’m Millie, his AI assistant."), (4.56, 5.6, "How can I help?")]
flash = [p[0] for p in art.FLASH]
# (first beat, beats, picture, words, inside the handset)
SHOTS = [(3 * k, 3, art.TITLED[k][0], TITLES[k], False) for k in range(4)]
turn, b = iter(flash[:27]), 12.0
for each, count in ((1, 6), (.5, 12), (1 / 3, 9)):
    for _ in range(count): SHOTS.append((b, each, next(turn), None, False)); b += each
# Inside the handset, the pieces with the most colour.
turn = iter([125249, 127571, 169298, 314488, 122158, 102578, 118792, 146878, 162397, 155783, 128394, 74228, 155860, 84370, 125249, 127571, 314488, 169298])
for each, count in ((1, 3), (.5, 6), (1 / 3, 9)):
    for _ in range(count): SHOTS.append((b, each, next(turn), None, True)); b += each
SHOTS.append((PICKUP, (LONG - PICKUP * BEAT) / BEAT, None, None, False))
frame = lambda beat: round(beat * BEAT * FPS)


def handset(size):
    """The handset from landing/icon.svg, as a mask of that size. Its curves are flattened here, so no SVG library is needed."""
    d = re.search(r'fill="#fff" d="([^"]+)"', open(os.path.join(LANDING, "icon.svg")).read())[1]
    tok = re.findall(r"[a-zA-Z]|-?\d*\.?\d+", d); pts, x, y, i, cmd = [], 0, 0, 0, ""
    while i < len(tok):
        if tok[i].isalpha(): cmd = tok[i]; i += 1
        if cmd in "zZ": continue
        k = {"M": 2, "c": 6, "l": 2, "V": 1, "h": 1}[cmd]; v = [float(q) for q in tok[i:i + k]]; i += k
        if cmd == "M": x, y = v
        elif cmd == "l": x, y = x + v[0], y + v[1]
        elif cmd == "V": y = v[0]
        elif cmd == "h": x += v[0]
        else:
            for s in range(1, 25):
                t = s / 24; u = 1 - t
                pts.append((x + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t ** 3 * v[4], y + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t ** 3 * v[5]))
            x, y = x + v[4], y + v[5]; continue
        pts.append((x, y))
    m = Image.new("L", (size * 2, size * 2), 0); ImageDraw.Draw(m).polygon([((a - 3) / 18 * size * 2, (c - 3) / 18 * size * 2) for a, c in pts], fill=255)
    return m.resize((size, size), Image.LANCZOS)


def picture(a, even):
    """A museum piece, a little cooler than it hangs. even: how far to bring it to the film's brightness, all the way where the cuts are quick."""
    v = np.asarray(Image.open(os.path.join(HERE, "art", "%d.jpg" % a)).convert("RGB"), np.float32) / 255
    light = lambda: float((v @ np.float32([.3, .59, .11])).mean()); goal = .44 * even + light() * (1 - even)
    for _ in range(3): v = np.clip(v, 1e-4, 1) ** (math.log(goal) / math.log(light()))
    return Image.fromarray((np.clip(v * np.float32([.97, 1, 1.05]), 0, 1) * 255).astype(np.uint8))


def words(text, size, y):
    m = Image.new("L", (W, H), 0); ImageDraw.Draw(m).text((W // 2, y), text, font=charter(size), fill=255, anchor="ms"); return m


def spaced(text, size, y, gap):
    m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m); f = mono(size); x = (W - sum(d.textlength(c, font=f) + gap for c in text) + gap) / 2
    for c in text: d.text((x, y), c, font=f, fill=255, anchor="ls"); x += d.textlength(c, font=f) + gap
    return m


def over(im, mask, a, ink=WHITE, shade=0):
    if a <= 0: return im
    if shade:
        dark = mask.filter(ImageFilter.GaussianBlur(26)).point(lambda q: int(min(255, q * 1.6) * shade * a)); im = Image.composite(Image.new("RGB", im.size, (4, 10, 28)), im, dark)
    return Image.composite(Image.new("RGB", im.size, ink), im, mask.point(lambda q: int(q * a)))


def move(im, zoom, dx=0):
    """The 2112 wide picture, filling the frame."""
    w = 1920 / zoom; s = w / W; x = (im.width - w) / 2 + dx; y = (im.height - w * H / W) / 2
    return im.transform((W, H), Image.AFFINE, (s, 0, x, 0, s, y), Image.BICUBIC)


def shoot(job):
    k, path = job; first, beats, a, title, inside = SHOTS[k]; n = frame(first + beats) - frame(first); rng = np.random.default_rng(k)
    grain = [np.asarray(Image.fromarray(rng.integers(0, 256, (H, W), dtype=np.uint8)).filter(ImageFilter.GaussianBlur(.6)), np.float32) for _ in range(4)]
    grain = [((g - g.mean()) / g.std() * 1.7)[..., None] for g in grain]
    enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-", "-c:v", "libx264rgb", "-preset", "ultrafast", "-qp", "0", path], stdin=subprocess.PIPE)
    if a: im = picture(a, 0 if inside else 1 if beats < 1 else .5)
    if title: mask = words(title, 168, H // 2 + 56)
    if inside:
        size = 860; shape = Image.new("L", (W, H), 0); shape.paste(handset(size), ((W - size) // 2, (H - size) // 2))
        shade = Image.new("L", (W, H), 0); shade.paste(shape.point(lambda q: q * 60 // 255), (0, 20)); shade = shade.filter(ImageFilter.GaussianBlur(26))
        page = Image.composite(Image.new("RGB", (W, H), (60, 84, 140)), Image.new("RGB", (W, H), (236, 242, 252)), shade)
    if not a:
        blue = np.linspace(0, 1, H)[:, None, None]; blue = Image.fromarray((np.broadcast_to(np.float32(TOP) * (1 - blue) + np.float32(LOW) * blue, (H, W, 3))).astype(np.uint8))
        big, lines = handset(860), [(s, e, words(t, 92, 880)) for s, e, t in SAID]
        name, under, foot = words("Secretary", 230, 690), spaced("EVERY CALL, ANSWERED", 34, 790, 7), spaced("+1 604 262 1424    SECRETARY.JAYBULB.COM", 30, 985, 4)
    for i in range(n):
        t, p = i / FPS, i / max(1, n - 1)
        if a and inside: v = Image.composite(move(im, .915), page, shape)
        elif title: v = over(move(im, 1 + .07 * p, (-18 if k % 2 else 18) * (p - .5)), mask, ease((t - .1) / .3), shade=.62)
        elif a: v = move(im, 1.0 + .035 * p * beats)
        else:
            # The handset lands with a small bounce, steps up while she talks, then makes room for the name.
            talk, last = t - .5, t - 6.1; pop = 1 + .16 * math.exp(-t * 9) * math.cos(t * 26); s = 860 * pop; y = H / 2
            g = ease((t - .14) / .34); s += (430 - 860) * g; y += (430 - H / 2) * g
            g = ease(last / .6); s += (250 - 430) * g; y += (330 - 430) * g
            size = max(2, round(s)); m = Image.new("L", (W, H), 0); m.paste(big.resize((size, size), Image.LANCZOS), (round(W / 2 - size / 2), round(y - size / 2))); v = over(blue, m, 1)
            for start, stop, line in lines: v = over(v, line, ease((talk - start + .02) / .12) * (1 - ease((talk - stop) / .12)))
            for m, wait in ((name, .25), (under, .7), (foot, 1.1)): v = over(v, m, ease((last - wait) / .5))
        v = np.asarray(v, np.float32) + grain[i % 4] * (1 if a else .5)
        if not a: v = v * ease((LONG - PICKUP * BEAT - t) / .9)
        v = np.clip(v, 0, 255).astype(np.uint8); enc.stdin.write(v.tobytes())
        if not a and i == int(9.2 * FPS): Image.fromarray(v).save(path + ".png")
    enc.stdin.close()
    if enc.wait(): raise SystemExit("ffmpeg failed on shot %d" % k)
    return path


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--out", default=os.path.join(LANDING, "ad.mp4")); out = ap.parse_args().out
    for p in art.TITLED + art.FLASH: art.fetch(*p)
    with tempfile.TemporaryDirectory() as tmp:
        with Pool(3) as pool: parts = pool.map(shoot, [(k, "%s/%02d.mkv" % (tmp, k)) for k in range(len(SHOTS))], 1)
        open(tmp + "/list", "w").write("".join("file '%s'\n" % p for p in parts))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", tmp + "/list", "-i", os.path.join(HERE, "music.m4a"), "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "medium", "-crf", "25",
                        "-maxrate", "4M", "-bufsize", "8M", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out], check=True)
        Image.open(parts[-1] + ".png").save(os.path.join(os.path.dirname(out), "ad-poster.jpg"), quality=88, optimize=True)
    print("film: %.1f s, %d shots, %.1f MB -> %s" % (LONG, len(SHOTS), os.path.getsize(out) / 1e6, out))
