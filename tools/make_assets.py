#!/usr/bin/env python3
"""Generate placeholder WAV samples, example patterns and PWA icons.
Run from the project root:  python3 tools/make_assets.py
Replace the generated wavs with real recordings any time (same file names)."""
import json, math, os, random, struct, wave, zlib

SR = 22050
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

def write_wav(path, samples):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    peak = max(1e-9, max(abs(s) for s in samples))
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, s)) * 32000)) for s in samples))
    return peak

def drum(hit, variant, tone_hz, noise_decay, tone_decay, seed):
    rnd = random.Random(seed * 100 + variant)
    dur = {'ghost': 0.12, 'normal': 0.21, 'accent': 0.28}[hit]
    amp = {'ghost': 0.30, 'normal': 0.60, 'accent': 0.95}[hit]
    bright = {'ghost': 0.5, 'normal': 0.8, 'accent': 1.0}[hit]
    f = tone_hz * (1 + rnd.uniform(-0.04, 0.04))
    n = int(SR * dur); out = []; prev = 0.0
    for i in range(n):
        t = i / SR
        tone = math.sin(2 * math.pi * f * t) * math.exp(-t / tone_decay)
        noise = rnd.uniform(-1, 1)
        hp = noise - prev * 0.6; prev = noise
        wires = hp * math.exp(-t / (noise_decay * (0.6 + 0.4 * bright)))
        click = math.exp(-t / 0.002) * rnd.uniform(-1, 1)
        out.append((0.45 * tone + 0.8 * wires * bright + 0.4 * click) * amp)
    pk = max(abs(s) for s in out)
    return [s / pk * amp for s in out]

def click(freq, decay):
    n = int(SR * 0.18)
    return [0.85 * math.sin(2 * math.pi * freq * (i / SR)) * math.exp(-(i / SR) / decay)
            + 0.25 * math.sin(2 * math.pi * freq * 2.01 * (i / SR)) * math.exp(-(i / SR) / (decay * 0.5))
            for i in range(n)]

def boom(f_end, f_start, decay, harmonics=0, length=0.6, drive=0.0):
    """808-style: sine with a fast downward pitch sweep. harmonics=True adds saturation and
    2nd/3rd harmonics so the pitch is still heard on speakers that cannot reproduce f_end."""
    n = int(SR * length); out = []; phase = 0.0
    for i in range(n):
        t = i / SR
        f = f_end + (f_start - f_end) * math.exp(-t / 0.03)
        phase += 2 * math.pi * f / SR
        env = min(1.0, t / 0.002) * math.exp(-t / decay)
        s = math.sin(phase)
        if drive:  # soft saturation: rounds the peaks so the average level (loudness) goes up
            s = math.tanh(drive * s) / math.tanh(drive)
        if harmonics:  # harmonics = how many upper partials to add (more for lower notes)
            s = math.tanh(3.0 * s) * 0.5
            for h in range(2, 2 + harmonics):
                s += (0.9 / h ** 0.5) * math.sin(h * phase) * math.exp(-t / (decay * 0.7))
        out.append(s * env)
    pk = max(abs(x) for x in out)
    return [x / pk * 0.97 for x in out]

INSTR = {  # id: (label, tone_hz, noise_decay, tone_decay, seed)
    # body and wires closer to the old kit snare, with a slightly shorter release
    'caixa': ('Caixa', 170, 0.055, 0.058, 1),
}
VARIANTS = 2
index = {'instruments': {}, 'metronome': {}}
for iid, (label, hz, nd, td, seed) in INSTR.items():
    index['instruments'][iid] = {'label': label, 'variants': {}}
    for hit in ('ghost', 'normal', 'accent'):
        index['instruments'][iid]['variants'][hit] = VARIANTS
        for v in range(1, VARIANTS + 1):
            write_wav(f'{ROOT}/samples/{iid}/{hit}_{v}.wav', drum(hit, v, hz, nd, td, seed))
METRO = {  # id: (label, bim samples, bom samples)  bim = slightly higher, bom = lowest
    'deep-phone': ('Deep (phone-friendly)', boom(82, 160, 0.22, 3), boom(55, 110, 0.32, 5)),
    'deep': ('Deep (laptop / speakers)', boom(82, 160, 0.25, length=0.8, drive=2.4), boom(55, 110, 0.37, length=0.9, drive=2.4)),
    'click': ('Click', click(1100, 0.03), click(750, 0.04)),
}
for mid, (label, bim, bom) in METRO.items():
    write_wav(f'{ROOT}/samples/metronome/{mid}/bim.wav', bim)
    write_wav(f'{ROOT}/samples/metronome/{mid}/bom.wav', bom)
    index['metronome'][mid] = {'label': label, 'bim': f'samples/metronome/{mid}/bim.wav', 'bom': f'samples/metronome/{mid}/bom.wav'}
json.dump(index, open(f'{ROOT}/samples/index.json', 'w'), indent=2)

# ---- example patterns
# A note's position is "bar.slot": the bar, then the slot counted from 1 across the whole bar.
# 4/4 has 16 slots per bar (4 per count), 6/8 has 12 (3 per count). The names below are only used to describe accents here.
def tokens(ts):
    names = ['', 'e', 'and', 'a'] if ts == '4/4' else ['', 'and', 'a']
    return [(f'{c}{n}', (c - 1) * len(names) + i + 1) for c in range(1, 5) for i, n in enumerate(names)]

def pattern(title, ts, accents_by_bar, swing_a=0):
    notes = []
    for b, acc in enumerate(accents_by_bar, 1):
        for t, slot in tokens(ts):
            hit = 'accent' if t in acc else ('normal' if t[-1].isdigit() else 'ghost')
            n = {'at': f'{b}.{slot}', 'hit': hit}
            if swing_a and t.endswith('a') and ts == '6/8': n['swing'] = swing_a
            notes.append(n)
    return {'title': title, 'timesig': ts, 'bars': len(accents_by_bar), 'resolution': 16 if ts == '4/4' else 12, 'instrument': 'Caixa', 'notes': notes}

pats = {
  'caixa-4-4-basic.json': pattern('Caixa 4/4 - 16ths, accents on 1 and 3', '4/4', [['1', '3'], ['1', '2and', '4']]),
  'caixa-6-8-basic.json': pattern('Caixa 6/8 - triplet count, accents on 1 and 3', '6/8', [['1', '3'], ['1', '2and', '4']], 1),
  'caixa-4-4-and.json': pattern('Caixa 4/4 - accents on the "and"', '4/4', [['1and', '2and', '3and', '4and']] * 2),
  'caixa-6-8-and.json': pattern('Caixa 6/8 - accents on the "and"', '6/8', [['1and', '2and', '3and', '4and']] * 2),
}
def swung_16ths(title, bars=2):
    """Samba-style uneven 16ths. Per count: 1 on time + accent, e late + normal,
    and early + ghost, a early + accent. Swing steps are 2.5% of a slot each.
    Values come from measuring the 'Samba Swing' example at amizade-montereno.nl/samba-swing:
    e +5%, and -8%, a -22% of a 16th  =>  +2, -3, -9."""
    feel = [('', 'accent', 0), ('e', 'normal', 2), ('and', 'ghost', -3), ('a', 'accent', -9)]
    notes = []
    for b in range(1, bars + 1):
        for c in range(1, 5):
            for i, (sub, hit, sw) in enumerate(feel):
                n = {'at': f'{b}.{(c - 1) * 4 + i + 1}', 'hit': hit}
                if sw: n['swing'] = sw
                notes.append(n)
    return {'title': title, 'timesig': '4/4', 'bars': bars, 'resolution': 16, 'instrument': 'Caixa', 'notes': notes}

pats['caixa-4-4-swing.json'] = swung_16ths('Caixa 4/4 - samba swing 16ths')
os.makedirs(f'{ROOT}/patterns', exist_ok=True)
for fn, p in pats.items():
    json.dump(p, open(f'{ROOT}/patterns/{fn}', 'w'), indent=1)
json.dump([{'file': fn, 'title': p['title']} for fn, p in pats.items()], open(f'{ROOT}/patterns/index.json', 'w'), indent=2)

# ---- icons
def png(path, size):
    bg, fg, hi = (0, 0, 0), (255, 110, 0), (255, 255, 255)
    rows = []
    c = size / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            d = math.hypot(x - c, y - c) / size
            col = hi if d < 0.10 else fg if d < 0.30 else bg if d < 0.34 else fg if d < 0.40 else bg
            row += bytes(col)
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(t, d): 
        b = struct.pack('>I', len(d)) + t + d
        return b + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
os.makedirs(f'{ROOT}/icons', exist_ok=True)
LOGO = f'{ROOT}/img/sol.jpg'
try:
    from PIL import Image  # optional: only needed to build icons from the logo
    use_logo = os.path.exists(LOGO)
except ImportError:
    use_logo = False
for s in (180, 192, 512):
    if use_logo:  # logo centred on white, with a margin so maskable icons are not cropped
        icon = Image.new('RGB', (s, s), (247, 247, 247))  # same grey as the logo's own background
        inner = int(s * 0.78)
        logo = Image.open(LOGO).convert('RGB').resize((inner, inner), Image.LANCZOS)
        icon.paste(logo, ((s - inner) // 2, (s - inner) // 2))
        icon.save(f'{ROOT}/icons/icon-{s}.png')
    else:
        png(f'{ROOT}/icons/icon-{s}.png', s)
print('done')
