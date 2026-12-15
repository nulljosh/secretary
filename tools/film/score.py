#!/usr/bin/env python3
"""The film's sound: our own waltz on a piano, an old telephone ringing through it, the receiver coming up, and Millie's real
greeting. The piano is the Salamander Grand by Alexander Holm (CC BY 3.0), from tonejs.github.io/audio/salamander.
Usage: tools/film/score.py out.m4a   (needs numpy, ffmpeg and the samples in tools/film/piano)"""
import math, os, subprocess, sys, tempfile, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RATE, BEAT, PICKUP, LONG = 48000, .5, 36, 28.5      # 120 to the minute, three to the bar; she picks up on beat 36
NAMES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
key = lambda s: 12 * (int(s[-1]) + 1) + NAMES[s[:-1]]
rng = np.random.default_rng(1876)                   # the year of the first phone call
n = int(LONG * RATE); dry, dull = np.zeros((n, 2)), np.zeros((n, 2)); bank = {}


def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2)


def put(track, s, at):
    i = int(at * RATE); s = s[:max(0, n - i)]; track[i:i + len(s)] += s


def play(beat, note, vol, hold):
    m = key(note); near = min(range(24, 96, 3), key=lambda k: abs(k - m))
    if near not in bank: bank[near] = load(os.path.join(HERE, "piano", ["C", "Ds", "Fs", "A"][near % 12 // 3] + str(near // 12 - 1) + ".mp3"))
    s, r = bank[near], 2 ** ((m - near) / 12); q = np.arange(0, min(len(s) - 1, 7 * RATE * r), r)
    s = np.stack([np.interp(q, np.arange(len(s)), s[:, c]) for c in (0, 1)], 1)
    end = int(hold * BEAT * RATE); fade = int(.3 * RATE); env = np.ones(len(s)); env[end:] = 0; k = min(fade, len(s) - end)
    if k > 0: env[end:end + k] = np.cos(np.linspace(0, math.pi / 2, k)) ** 2
    put(dry, s * env[:, None] * vol * rng.uniform(.94, 1.05), beat * BEAT + rng.uniform(0, .008))


# Twelve bars. The left hand waltzes, and the right hand goes from quarters to eighths to triplets with the pictures.
bars = [("D2", "A3 D4 F#4"), ("B2", "B3 D4 F#4"), ("G2", "B3 D4 G4"), ("A2", "A3 C#4 G4"), ("D2", "A3 D4 F#4"), ("F#2", "A3 C#4 F#4"),
        ("G2", "B3 D4 G4"), ("A2", "C#4 E4 G4"), ("B2", "B3 D4 F#4"), ("G2", "B3 D4 G4"), ("E2", "B3 E4 G4"), ("A2", "C#4 E4 G4")]
tune = [(0, "F#5", 2), (2, "A5", 1), (3, "D6", 2), (5, "C#6", 1), (6, "B5", 2), (8, "D6", 1), (9, "C#6", 2), (11, "A5", 1)]
for k, (bass, chord) in enumerate(bars):
    b, grow = 3 * k, k / 11
    play(b, bass, .55 + .3 * grow, 2.8)
    for c in chord.split(): play(b + 1, c, .2 + .16 * grow, .8); play(b + 2, c, .2 + .16 * grow, .8)
    if k >= 4:
        up = [c[:-1] + str(int(c[-1]) + 1) for c in chord.split()]; up.append(up[0][:-1] + str(int(up[0][-1]) + 1)); step = 2 if k < 8 else 3
        wave_ = [0, 1, 2, 3, 2, 1] if step == 2 else [0, 1, 2, 3, 2, 1, 2, 3, 2]
        for j, c in enumerate(wave_): play(b + j / step, up[c], .34 + .3 * grow + (.12 if j % step == 0 else 0), .9 / step + .3)
for b, c, hold in tune: play(b, c, .6, hold + .2)

# The telephone: two bells and a hammer 20 times a second. It rings every six beats until the receiver comes up.
def ring(secs):
    q = np.arange(int((secs + .9) * RATE)) / RATE; out = np.zeros(len(q))
    for h in range(int(secs * 20)):
        i = int(h / 20 * RATE); p = q[:len(q) - i]; f = (1180, 1475)[h % 2]
        out[i:] += sum(a * np.sin(2 * math.pi * f * m * p) * np.exp(-p * d) for m, a, d in ((1, 1, 7), (2.76, .45, 11), (5.4, .2, 18)))
    return np.stack([out, out], 1) * np.minimum(1, q / .01)[:, None]
bell = ring(1.1); bell /= np.abs(bell).max()
for b in range(0, PICKUP, 6): put(dull, bell * (.15 if b else .24), b * BEAT)

up = PICKUP * BEAT                                  # everything stops dead when it's answered
for t in (dry, dull):
    i = int(up * RATE); k = int(.06 * RATE); t[i - k:i] *= np.linspace(1, 0, k)[:, None]; t[i:] = 0
q = np.arange(int(.12 * RATE)) / RATE
for at, hz, v in ((up, 900, .5), (up + .07, 420, .4)):
    click = rng.standard_normal(len(q)) * np.exp(-q * 160) * .5 + np.sin(2 * math.pi * hz * q) * np.exp(-q * 70); put(dull, np.stack([click, click], 1) * v * .5, at)
voice = load(os.path.join(HERE, "greeting.mp3"))    # cut before the French
voice = voice[:int(5.3 * RATE)].copy(); voice[-2400:] *= np.linspace(1, 0, 2400)[:, None]
voice /= np.abs(voice).max()
end = (up + .5 + len(voice) / RATE) / BEAT          # home to D, under the last card
for j, c in enumerate(["D2", "A2", "D3", "F#3", "A3", "D4", "F#4", "A4", "D5"]): play(end + j * .16, c, .6 if j else .75, 9)
play(end + 2.2, "F#5", .5, 8); play(end + 3, "A5", .42, 8)

size = 1 << (2 * n).bit_length(); t = np.arange(int(1.6 * RATE)) / RATE; room = np.zeros((n, 2))
for c in (0, 1):
    ir = rng.standard_normal(len(t)) * np.exp(-t * 4.2); ir = np.convolve(ir, np.ones(9) / 9, "same"); ir /= np.sqrt((ir ** 2).sum())
    room[:, c] = np.fft.irfft(np.fft.rfft(dry[:, c] + .5 * dull[:, c], size) * np.fft.rfft(ir, size), size)[:n]
s = dry + .22 * room; s *= .62 / np.abs(s).max(); s += dull
put(s, voice * .62, up + .5)
s *= np.interp(np.arange(n) / RATE, [0, LONG - 1.4, LONG], [1, 1, 0])[:, None]; s *= .85 / np.abs(s).max()
with tempfile.NamedTemporaryFile(suffix=".wav") as f:
    with wave.open(f.name, "wb") as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((s * 32767).astype("<i2").tobytes())
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f.name, "-af", "alimiter=limit=.9", "-c:a", "aac", "-b:a", "192k", sys.argv[1]], check=True)
print("score: %.1f s, the voice ends at %.2f s -> %s" % (LONG, end * BEAT, sys.argv[1]))
