#!/usr/bin/env python3
"""สร้างชุดเพลง MIDI ตัวอย่างของรุ่นทดลองใช้ (รูปแบบ NCN: .mid + .lyr + .cur + SONG.DBF)

ต้นฉบับ: The Public Domain Song Anthology (David Berger, Chuck Israels), CC0 1.0, doi:10.18130/V3/C4RD06
ใช้: python3 make.py <โฟลเดอร์ MusicXML ชื่อ <รหัส>.xml> <ไฟล์ออก .zip> [ไฟล์รายงาน]
ทำนอง คำร้อง และคอร์ดมาจากต้นฉบับ ส่วนเครื่องดนตรีประกอบสคริปต์นี้แต่งเอง
"""
import os, re, struct, sys, unicodedata, zipfile
import xml.etree.ElementTree as ET
from fractions import Fraction as Fr

HERE = os.path.dirname(os.path.abspath(__file__))
PPQ = 480
STEP = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
MEL, PIANO, BASS, GTR, PAD, LEAD, DRUM = 8, 0, 1, 2, 3, 4, 9
# แนว: (โปรแกรมเสียงของแต่ละช่อง, พยางค์ต่อวินาทีที่ร้องสบาย)
STYLES = {
    'hymn':   (dict(PIANO=0, BASS=32, PAD=48, LEAD=73, MEL=73), 1.35),
    'ballad': (dict(PIANO=0, BASS=32, PAD=48, LEAD=68, MEL=73), 1.45),
    'waltz':  (dict(PIANO=0, BASS=32, PAD=48, LEAD=71, MEL=73), 1.75),
    'folk':   (dict(PIANO=0, BASS=32, GTR=25, PAD=48, LEAD=73, MEL=73), 2.0),
    'march':  (dict(PIANO=0, BASS=32, GTR=24, PAD=61, LEAD=56, MEL=73), 2.25),
    'swing':  (dict(PIANO=0, BASS=32, GTR=26, PAD=48, LEAD=71, MEL=66), 1.95),
}
CH = dict(PIANO=PIANO, BASS=BASS, GTR=GTR, PAD=PAD, LEAD=LEAD, MEL=MEL)


KINDS = {
    'major': [0, 4, 7], 'minor': [0, 3, 7], 'dominant': [0, 4, 7, 10], 'minor-seventh': [0, 3, 7, 10], 'major-seventh': [0, 4, 7, 11],
    'diminished': [0, 3, 6, 9], 'half-diminished': [0, 3, 6, 10], 'augmented': [0, 4, 8], 'dominant-ninth': [0, 4, 7, 10, 14],
    'major-sixth': [0, 4, 7, 9], 'minor-sixth': [0, 3, 7, 9], 'major-minor': [0, 3, 7, 11], 'minor-11th': [0, 3, 7, 10],
    'dominant-13th': [0, 4, 7, 10], 'suspended-fourth': [0, 5, 7],
}


def chord(h):
    """<harmony> -> (ราก, [ช่วงเสียง], เบส)"""
    root = (STEP[h.findtext('root/root-step')] + int(h.findtext('root/root-alter') or 0)) % 12
    tones = list(KINDS[h.findtext('kind')])
    for d in h.findall('degree'):
        v, a, t = int(d.findtext('degree-value')), int(d.findtext('degree-alter') or 0), d.findtext('degree-type')
        k = {1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 10, 9: 14, 11: 17, 13: 21}[v] + a
        if v == 5 and t != 'add':
            tones[2] = k if t == 'alter' else 7
        elif t == 'add':
            tones.append(k)
    bass = root
    if h.find('bass') is not None:
        bass = (STEP[h.findtext('bass/bass-step')] + int(h.findtext('bass/bass-alter') or 0)) % 12
    return root, tones, bass


def clean(t):
    t = t.replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"').replace('–', '-').replace('—', '-').replace('…', '...').replace('\xa0', ' ')
    return unicodedata.normalize('NFKD', t).encode('ascii', 'ignore').decode()


def read(path):
    """อ่าน MusicXML เป็นรายการห้อง: dict(len, full, notes, chords, rep, end)"""
    part = ET.parse(path).getroot().find('part')
    div, full, compound, bars = 1, Fr(4), False, []
    tie = None
    for m in part.findall('measure'):
        a = m.find('attributes')
        if a is not None:
            if a.findtext('divisions'):
                div = int(a.findtext('divisions'))
            t = a.find('time')
            if t is not None:
                b, bt = int(t.findtext('beats')), int(t.findtext('beat-type'))
                full, compound = Fr(4 * b, bt), bt == 8 and b in (6, 9, 12)
        pos = top = Fr(0)
        last = Fr(0)
        bar = dict(full=full, compound=compound, notes=[], chords=[], fwd=False, back=0, end=None)
        for e in m:
            if e.tag == 'backup':
                pos -= Fr(int(e.findtext('duration')), div)
            elif e.tag == 'forward':
                pos += Fr(int(e.findtext('duration')), div)
            elif e.tag == 'harmony':  # คอร์ดแบบดั้งเดิมของเพลง (แถวคอร์ดแจ๊สทางเลือกอยู่ใน <words> ไม่ใช้)
                bar['chords'].append((pos + Fr(int(e.findtext('offset') or 0), div), chord(e)))
            elif e.tag == 'barline':
                r, n = e.find('repeat'), e.find('ending')
                if r is not None:
                    if r.get('direction') == 'forward':
                        bar['fwd'] = True
                    else:
                        bar['back'] = 1
                if n is not None and n.get('type') == 'start':
                    bar['end'] = [int(x) for x in re.findall(r'\d+', n.get('number'))]
                if n is not None and n.get('type') in ('stop', 'discontinue'):
                    bar['endstop'] = True
            elif e.tag == 'note':
                if e.find('grace') is not None or e.find('cue') is not None:
                    continue
                d = Fr(int(e.findtext('duration')), div)
                start = last if e.find('chord') is not None else pos
                p = e.find('pitch')
                if p is not None and (e.findtext('voice') or '1') == '1' and e.find('chord') is None:
                    key = 12 * (int(p.findtext('octave')) + 1) + STEP[p.findtext('step')] + int(p.findtext('alter') or 0)
                    ly = {}
                    for l in e.findall('lyric'):
                        v = re.search(r'verse(\d+)', l.get('number') or '')
                        tx = clean(l.findtext('text') or '')
                        if tx.strip():
                            ly[int(v[1]) if v else 1] = (l.findtext('syllabic') or 'single', tx)
                    ties = {t.get('type') for t in e.findall('tie')}
                    bar['notes'].append(dict(t=start, d=d, k=key, ly=ly, cont='stop' in ties))
                if e.find('chord') is None:
                    last = pos
                    pos += d
            top = max(top, pos)
        bar['len'] = top or full
        bars.append(bar)
    return bars


def key_of(path):
    """คีย์จากเครื่องหมายกำหนดกุญแจเสียง (ไมเนอร์ดูจากโน้ตจบเพลง)"""
    root = ET.parse(path).getroot()
    major = int(root.findtext('.//key/fifths') or 0) * 7 % 12
    bars = [b for b in read(path) if b['chords']]
    last = [x['k'] % 12 for b in bars for x in b['notes'] if x['ly']][-1]
    if last in ((major + 9) % 12, (major + 2) % 12):
        return NAMES[last] + 'm'
    return NAMES[major]


def fix_table():
    """fixes.txt: รหัส|ข้อความเดิม|ข้อความใหม่ (รหัส * ใช้กับทุกเพลง)"""
    t = {}
    for line in open(os.path.join(HERE, 'fixes.txt'), encoding='utf8'):
        if line.strip() and not line.startswith('#'):
            sid, a, b = line.rstrip('\n').split('|')
            t.setdefault(sid, []).append((a, b))
    return t


def unroll(bars):
    """คลายเครื่องหมายย้อน คืน [(ห้อง, เที่ยวที่)]"""
    out, i, start, n = [], 0, 0, 1
    ending = None
    guard = 0
    while i < len(bars):
        guard += 1
        if guard > 2000:
            raise ValueError('เครื่องหมายย้อนวนไม่จบ')
        b = bars[i]
        if b['fwd'] and i != start:
            start, n = i, 1
        if b['end']:
            ending = b['end']
        if ending and n not in ending:
            stop = i
            while stop < len(bars) - 1 and not bars[stop].get('endstop'):
                stop += 1
            ending = None
            i = stop + 1
            continue
        out.append((b, n))
        if b.get('endstop'):
            last = ending
            ending = None
        else:
            last = ending
        if b['back']:
            again = max(last) if last and len(last) > 1 else 1
            if n <= again and n < 4:
                n += 1
                i = start
                continue
            start, n = i + 1, 1
        i += 1
    return out


def syllables(notes):
    """โน้ต -> [(เริ่ม, จบ, ข้อความ, ขึ้นคำใหม่)]"""
    out = []
    for x in notes:
        if x['ly']:
            syl, t = x['ly']
            out.append([x['t'], x['t'] + x['d'], t.strip(), syl in ('single', 'begin')])
        elif out and x['t'] - out[-1][1] < Fr(1, 8):
            out[-1][1] = x['t'] + x['d']
    return out


def words_of(syl, fixes):
    """พยางค์ -> คำ: dict(s=ข้อความ, ts=เวลาทุกตัวอักษร, a=เริ่ม, z=จบ) แล้วแก้คำที่ต้นฉบับพิมพ์ผิด"""
    out = []
    for a, z, tx, new in syl:
        d = min(z - a, Fr(1)) if len(tx) > 1 else 0
        ts = [float(a + d * i / (len(tx) + 1)) for i in range(len(tx))]
        if new or not out:
            out.append(dict(s=tx, ts=ts, a=float(a), z=float(z)))
        else:
            w = out[-1]
            w['s'] += tx
            w['ts'] += ts
            w['z'] = float(z)
    i = 0
    while i < len(out):
        for old, new in fixes:
            n = old.count(' ') + 1
            if ' '.join(w['s'] for w in out[i:i + n]) != old:
                continue
            ts = sum((w['ts'] for w in out[i:i + n]), [])
            m = len(new)
            one = dict(s=new, ts=[ts[min(len(ts) - 1, k * len(ts) // m)] for k in range(m)], a=out[i]['a'], z=out[i + n - 1]['z'])
            used.add((old, new))
            out[i:i + n] = [one]
            break
        i += 1
    return out


used = set()


def split_lines(words):
    """แบ่งบรรทัดเนื้อร้องที่จุดพัก เครื่องหมายวรรคตอน และคำขึ้นต้นด้วยตัวใหญ่"""
    text = [w['s'] for w in words]
    n = len(words)
    best = [0] + [None] * n
    prev = [0] * (n + 1)

    def cut(j):  # คะแนนเสียของการขึ้นบรรทัดใหม่ก่อนคำที่ j
        if j >= n:
            return 0
        w = text[j - 1]
        gap, hold = words[j]['a'] - words[j - 1]['z'], words[j - 1]['z'] - words[j - 1]['a']
        c = 46 - min(gap, 2) * 14 - min(hold, 3) * 5
        c -= 18 if re.search(r'[.;:!?]["\')]*$', w) else 13 if re.search(r',["\')]*$', w) else 0
        nx = text[j].lstrip('"\'(')
        if nx[:1].isupper() and nx not in PROPER and w.rstrip(',') not in ('St.', 'Oh', 'O'):
            c -= 22
        return max(c, 0)
    for j in range(1, n + 1):
        for i in range(max(0, j - 14), j):
            if best[i] is None:
                continue
            ln = sum(len(x) for x in text[i:j]) + j - i - 1
            if ln > 46 and j - i > 1:
                continue
            c = best[i] + cut(j) + max(0, 15 - ln) ** 1.3 + max(0, ln - 36) * 2.5 + 4
            for a in range(i + 1, j):  # จุดพักที่ดีไม่ควรอยู่กลางบรรทัด
                c += max(0, 16 - cut(a)) * 1.2
            if best[j] is None or c < best[j]:
                best[j], prev[j] = c, i
    cuts, j = [], n
    while j:
        cuts.append((prev[j], j))
        j = prev[j]
    return [words[a:b] for a, b in reversed(cuts)]


# คำขึ้นต้นด้วยตัวใหญ่ที่ไม่ใช่ต้นบรรทัด
PROPER = set("""I I'm I'll I've God Lord Lord, Lord! Jesus Jesus, King Christ Christmas Christmas, Christmas! Day; Year! Him He His Thee Thee, Thee. Thou
Bethlehem Bethlehem. Bethlehem." Israel Israel. Mary Mary's Maggie, Billy Billy? Boy, Boy? Betsy Pike, Ike, Bonnie Lomond. Lomond, Loch Laurie Laurie, Afton, Afton
Rhody Rhody, Bridge MacDonald Wenceslas Stephen, Annie Savior Satan's Virgin Mother Child, Infant, Tree, Tree Scotland Laredo, Laredo. Wyoming Dinah, Dinah Missouri.
Jordan, Jordan. Jordan Aura Lee. Lee! Henry Shanghai Jeanie Dreamer Clementine. Clementine: Clementine; Jericho, Jericho. Gideon, Saul, Joshua Egypt's Pharaoh, Bailey Bailey,
Irish Rose. Rose, Tipperary, Tipperary! Piccadilly, Leicester Square, Square. Broadway. Broadway, Street Forty-Second Louis, Louis. Matilda Bay. Bay Baby, Baby Mamie O'Rourke, York.
Danny Ave Scarborough Fair? Spring. River. Noel Noel, Suzanna March Maria""".split())


def warp(t, on):
    """จังหวะสวิง: เลื่อนเฉพาะตัวเขบ็ตที่อยู่ครึ่งจังหวะพอดี"""
    return t + Fr(1, 6) if on and t % 1 == Fr(1, 2) else t


def tight(tones, root, lo, near):
    """วางคอร์ดให้อยู่ใกล้คอร์ดก่อนหน้า"""
    pcs = sorted({(root + x) % 12 for x in tones})
    if len(pcs) > 4:
        pcs = [p for p in pcs if p != root]
    best = None
    for inv in range(len(pcs)):
        o = []
        for p in pcs[inv:] + pcs[:inv]:
            k = lo + (p - lo) % 12
            while o and k <= o[-1]:
                k += 12
            o.append(k)
        c = abs(sum(o) / len(o) - near)
        if best is None or c < best[0]:
            best = (c, o)
    return best[1]


def vlq(n):
    b = [n & 127]
    while n > 127:
        n >>= 7
        b.append(128 | n & 127)
    return bytes(reversed(b))


def midi(tracks, qpm, metas):
    def chunk(ev, name):
        o, t = bytearray(vlq(0) + b'\xff\x03' + vlq(len(name)) + name.encode()), 0
        for tick, _, d in sorted(ev, key=lambda e: (e[0], e[1])):
            o += vlq(tick - t) + d
            t = tick
        o += vlq(0) + b'\xff\x2f\x00'
        return b'MTrk' + struct.pack('>I', len(o)) + bytes(o)
    u = round(60e6 / qpm)
    tempo = [(0, 0, b'\xff\x51\x03' + u.to_bytes(3, 'big'))] + metas
    out = [chunk(tempo, 'Tempo')] + [chunk(e, n) for n, e in tracks.items() if len(e) > 4]
    return b'MThd' + struct.pack('>IHHH', 6, 1, len(out), PPQ) + b''.join(out)


def build(bars, style, fixes, key):
    prog, rate = STYLES[style]
    seq = unroll(bars)
    # ข้อที่สอง: ถ้าไม่ได้อยู่ในช่วงย้อน ให้ร้องทั้งเพลงอีกเที่ยว
    v1 = sum(1 in x['ly'] for b in bars for x in b['notes'])
    v2 = sum(2 in x['ly'] for b in bars for x in b['notes'])
    in_rep = any(n > 1 and any(2 in x['ly'] for x in b['notes']) for b, n in seq)
    if not v1:
        raise ValueError('ไม่มีเนื้อร้อง')
    whole = v2 and not in_rep
    if whole and v2 < 0.8 * v1:
        whole = v2 = 0

    def take(b, n, tour):
        verse = tour if whole else n
        has = any(verse in x['ly'] for x in b['notes'])
        return verse if has else 1
    sung = sum(float(b['len']) for b, n in seq if any(x['ly'] for x in b['notes']))
    count = sum(take(b, n, 1) in x['ly'] for b, n in seq for x in b['notes'])
    comp = bars[0]['compound']
    qpm = 60 * rate * sung / count
    lo, hi = (96, 200) if comp else (72, 176) if style in ('hymn', 'ballad') else (88, 208)
    qpm = round(min(hi, max(lo, qpm)))
    once = sum(float(b['len']) for b, _ in seq) * 60 / qpm
    tours = 2 if whole or once < 62 else 1
    if once * tours < 45:
        tours = 3
    # อินโทร: สี่ห้องท้ายเพลง
    intro = [(b, 1, 0) for b, _ in seq[-4:]]
    while intro and intro[-1][0]['len'] < intro[-1][0]['full']:
        intro.pop()
    if sum(b['len'] for b, _, _ in intro) * 60 / qpm > 10:
        intro = intro[-2:]
    elif len(intro) < 3:
        intro = [(b, 1, 0) for b, _ in seq[-6:-2]]
    plan = intro + [(b, n, t) for t in range(1, tours + 1) for b, n in seq]

    swing = style == 'swing'
    tr = {k: [] for k in ('MEL', 'PIANO', 'BASS', 'GTR', 'PAD', 'LEAD', 'DRUM')}
    vol = dict(MEL=100, PIANO=82, BASS=96, GTR=72, PAD=58, LEAD=92)
    pan = dict(MEL=64, PIANO=52, BASS=64, GTR=88, PAD=40, LEAD=70)
    for k, p in prog.items():
        c = CH[k]
        tr[k] += [(0, 0, bytes([0xC0 | c, p])), (0, 1, bytes([0xB0 | c, 7, vol[k]])), (0, 2, bytes([0xB0 | c, 10, pan[k]])), (0, 3, bytes([0xB0 | c, 91, 45]))]
    tr['DRUM'] += [(0, 0, bytes([0xC9, 40 if swing else 0])), (0, 1, bytes([0xB9, 7, 80])), (0, 2, bytes([0xB9, 91, 30])), (0, 3, bytes([0xB9, 10, 64]))]
    tick = lambda t: round(t * PPQ)

    def play(k, t, d, key, v):
        c = DRUM if k == 'DRUM' else CH[k]
        a, z = tick(warp(t, swing)), tick(warp(t + d, swing))
        z = max(a + 20, z - 12)
        tr[k].append((a, 9, bytes([0x90 | c, key, v])))
        tr[k].append((z, 5, bytes([0x80 | c, key, 0])))

    metas, sig, t0, cur, near = [], None, Fr(0), None, 60
    first = next((c for b, _, _ in plan for _, c in b['chords']), None)
    if first is None:
        raise ValueError('ไม่มีคอร์ด')
    cur = first
    mel, held = [], None
    for idx, (b, n, tour) in enumerate(plan):
        full, L = b['full'], b['len']
        if sig != (full, b['compound']):
            sig = (full, b['compound'])
            num, den = (int(full * 2), 3) if b['compound'] else (int(full), 2) if full.denominator == 1 else (int(full * 2), 3)
            metas.append((tick(t0), 1, bytes([0xff, 0x58, 4, num, den, 24, 8])))
        off = full - L if L < full and (idx == 0 or b is bars[0]) else Fr(0)
        final = idx == len(plan) - 1
        # คอร์ดในห้องนี้เป็นช่วง ๆ
        cs = sorted(b['chords'], key=lambda c: c[0])
        segs, p, c0 = [], Fr(0), cur
        for at, c in cs:
            at = min(max(at, Fr(0)), L)
            if at > p:
                segs.append((p, at, c0))
            p, c0 = at, c
        if L > p:
            segs.append((p, L, c0))
        cur = c0
        at_chord = lambda x: next((c for a, z, c in segs if a <= x < z), cur)
        beat = Fr(3, 2) if b['compound'] else Fr(1)
        beats = [k * beat for k in range(int(full / beat))]
        pick = L < full and off > 0
        for a, z, c in segs:
            root, tones, bass = c
            v = tight(tones, root, 53, near)
            near = max(57, min(64, sum(v) / len(v)))
            bk = 36 + (bass - 4) % 12 + (4 - 12)
            bk = 28 + (bass - 28) % 12
            fifth = bk + tones[2] if bk + tones[2] < 46 else bk + tones[2] - 12
            if fifth < 28 or bass != root:
                fifth = bk
            if pick:
                continue
            if final or style == 'hymn':
                for k in v:
                    play('PIANO', t0 + a, z - a, k, 62)
                    play('PAD', t0 + a, z - a, k, 56)
                play('BASS', t0 + a, z - a, bk, 74)
                continue
            if style in ('ballad', 'waltz', 'folk'):
                for k in v[:4]:
                    play('PAD', t0 + a, z - a, k, 46)
            if style == 'ballad':
                step = beat / 3 if b['compound'] else Fr(1, 2)
                ar = [v[0], v[1], v[2], v[-1], v[2], v[1]]
                x, i = a, 0
                while x < z:
                    play('PIANO', t0 + x, min(step * 2, z - x), ar[i % len(ar)] , 64 if i == 0 else 54)
                    x += step
                    i += 1
                play('BASS', t0 + a, z - a, bk, 76)
                continue
            hits = [q for q in beats if a <= q < z]
            if a not in hits:
                play('BASS', t0 + a, min(beat, z - a), bk, 76)
            for q in hits:
                i = beats.index(q)
                d = min(beat, z - q)
                if b['compound']:
                    play('BASS', t0 + q, d, bk if i % 2 == 0 or q == a else fifth, 82)
                    for s in (1, 2):
                        x = q + Fr(s, 2)
                        if x < z:
                            for k in v:
                                play('GTR' if 'GTR' in prog else 'PIANO', t0 + x, Fr(1, 2), k, 58)
                elif full == 3:
                    if i == 0 or q == a:
                        play('BASS', t0 + q, min(Fr(2) if i == 0 else beat, z - q), bk, 84)
                    if i > 0:
                        for k in v:
                            play('PIANO', t0 + q, d * Fr(3, 4), k, 60 if i == 1 else 55)
                    if 'GTR' in prog and i > 0:
                        for k in v:
                            play('GTR', t0 + q, d, k, 50)
                elif swing:
                    walk = [bk, bk + tones[1], bk + tones[2], bk + tones[1]]
                    if full >= 4:
                        j = int(q - a)
                        w = bk if j == 0 else walk[j % 4] if bass == root else bk
                        play('BASS', t0 + q, d, w if w < 50 else w - 12, 84)
                    else:
                        play('BASS', t0 + q, d, bk if q == a or i % 2 == 0 else fifth, 84)
                    for k in v:
                        play('GTR', t0 + q, d * Fr(1, 2), k, 52)
                    if i % 2 == 1:
                        for k in v:
                            play('PIANO', t0 + q + Fr(1, 2) if (idx + i) % 4 == 3 and q + Fr(1, 2) < z else t0 + q, Fr(1, 2), k, 62)
                else:  # folk / march สองหรือสี่จังหวะ
                    if full <= 2:
                        play('BASS', t0 + q, d / 2, bk if i == 0 or q == a else fifth, 84)
                        if q + Fr(1, 2) < z:
                            for k in v:
                                play('GTR', t0 + q + Fr(1, 2), Fr(1, 2), k, 60)
                                if style == 'march':
                                    play('PIANO', t0 + q + Fr(1, 2), Fr(1, 4), k, 54)
                    elif i % 2 == 0:
                        play('BASS', t0 + q, d, bk if i == 0 or q == a else fifth, 84)
                        if q == a and style == 'folk':
                            for k in v:
                                play('PIANO', t0 + a, min(z - a, Fr(2)), k, 50)
                    else:
                        if q == a:
                            play('BASS', t0 + q, d, bk, 78)
                        for k in v:
                            play('GTR', t0 + q, d * Fr(3, 4), k, 62)
                            if style == 'march':
                                play('PIANO', t0 + q, Fr(1, 2), k, 54)
                        if style == 'folk' and q + Fr(1, 2) < z:
                            for k in v[1:]:
                                play('GTR', t0 + q + Fr(1, 2), Fr(1, 2), k, 48)
        # กลอง
        if style not in ('hymn', 'ballad') and not pick and not final:
            for i, q in enumerate(beats):
                if q >= L:
                    break
                T = t0 + q
                if b['compound']:
                    play('DRUM', T, Fr(1, 4), 36 if i % 2 == 0 else 38, 74 if i % 2 == 0 else 50)
                    for s in range(3):
                        play('DRUM', T + Fr(s, 2), Fr(1, 4), 42, 48 if s == 0 else 34)
                elif full == 3:
                    play('DRUM', T, Fr(1, 4), 36 if i == 0 else 42, 72 if i == 0 else 46)
                    if i:
                        play('DRUM', T, Fr(1, 4), 38, 32)
                elif swing:
                    play('DRUM', T, Fr(1, 4), 51, 62 if i % 2 else 54)
                    if i % 2:
                        play('DRUM', T + Fr(1, 2), Fr(1, 4), 51, 44)
                        play('DRUM', T, Fr(1, 4), 44, 56)
                        play('DRUM', T, Fr(1, 4), 38, 40)
                    else:
                        play('DRUM', T, Fr(1, 4), 36, 56)
                elif style == 'march':
                    if full <= 2:
                        play('DRUM', T, Fr(1, 4), 36, 78 if i == 0 else 62)
                        play('DRUM', T + Fr(1, 2), Fr(1, 4), 38, 58)
                        play('DRUM', T + Fr(1, 2), Fr(1, 4), 42, 46)
                    else:
                        play('DRUM', T, Fr(1, 4), 36 if i % 2 == 0 else 38, 76 if i % 2 == 0 else 60)
                        play('DRUM', T, Fr(1, 4), 42, 46)
                        play('DRUM', T + Fr(1, 2), Fr(1, 4), 42, 34)
                else:
                    play('DRUM', T, Fr(1, 4), 36 if i % 2 == 0 else 37, 66 if i % 2 == 0 else 48)
                    play('DRUM', T, Fr(1, 4), 70, 44)
                    play('DRUM', T + Fr(1, 2), Fr(1, 4), 70, 36)
        verse = take(b, n, tour) if tour else 0
        # คำท้ายห้องที่ใช้ร่วมกันทุกข้อ (คำเข้าท่อนสร้อย) เขียนไว้ที่ข้อแรกเท่านั้น
        share = Fr(99)
        if verse > 1:
            nxt = plan[idx + 1][0]['notes'] if not final else []
            if not any(verse in x['ly'] for x in nxt):
                share = max(x['t'] for x in b['notes'] if verse in x['ly'])
        for x in b['notes']:
            if x['t'] > share and 1 in x['ly']:
                x = dict(x, ly={verse: x['ly'][1]})
            y = dict(t=t0 + x['t'], d=x['d'], k=x['k'], ly=x['ly'].get(verse) if tour else None, tour=tour)
            # โน้ตที่โยงเสียงต่อกันนับเป็นตัวเดียว
            if x['cont'] and not y['ly'] and mel and mel[-1]['k'] == y['k'] and mel[-1]['t'] + mel[-1]['d'] == y['t'] and bool(mel[-1]['tour']) == bool(tour):
                mel[-1]['d'] += y['d']
            else:
                mel.append(y)
        t0 += L
    top = t0
    if min(x['k'] for x in mel) >= 72:  # ต้นฉบับเขียนสูงเกินช่วงเสียงร้องหนึ่งช่วงเสียง
        for x in mel:
            x['k'] -= 12
    for x in mel:
        play('MEL' if x['tour'] else 'LEAD', x['t'], x['d'], x['k'], 92 if x['tour'] else 88)
    metas.append((tick(top) + PPQ * 2, 9, b'\xff\x06\x03end'))
    mid = midi(tr, qpm, metas)

    lines = []
    for tour in range(1, tours + 1):
        syl = syllables([x for x in mel if x['tour'] == tour])
        for s in syl:
            s[0], s[1] = warp(s[0], swing), warp(s[1], swing)
        lines += split_lines(words_of(syl, fixes))
    text, cur = [], [round(lines[0][0]['a'] * 24)]
    for ln in lines:
        t, ts = '', []
        for w in ln:
            if t:
                t += ' '
                ts.append(ts[-1])
            t += w['s']
            ts += w['ts']
        c = [round(x * 24) for x in ts]
        end = max(round(ln[-1]['z'] * 24), c[-1] + 2)
        # แอปหาจุดจบบรรทัดจากช่องไฟหลังตัวอักษรสุดท้าย จึงต้องกว้างกว่าช่องไฟกลางบรรทัด
        gaps = sorted(b - a for a, b in zip(c, c[1:]))
        need = int(max(2, 1.5 * gaps[len(gaps) // 2])) + 1 if gaps else 3
        lim = end - need
        i = len(c) - 1
        while i > 0 and c[i] > lim:
            c[i] = max(lim, c[i - 1] if c[i - 1] <= lim else lim)
            i -= 1
        cur += c + [end]
        text.append(t)
    assert max(cur) < 65536
    info = dict(qpm=qpm, sec=float(top) * 60 / qpm, lines=len(text), tours=tours, rate=round(count / (sung * 60 / qpm), 2), start=float(mel[0]['t']) * 60 / qpm,
                lo=min(x['k'] for x in mel), hi=max(x['k'] for x in mel), key=key)
    return mid, text, struct.pack('<%dH' % len(cur), *cur), info


def dbf(rows):
    F = [('CODE', 12), ('TITLE', 80), ('ARTIST', 80), ('KEY', 5)]
    b = bytearray(struct.pack('<BBBBIHH20x', 3, 126, 12, 24, len(rows), 32 + 32 * len(F) + 1, 1 + sum(n for _, n in F)))
    for n, w in F:
        b += struct.pack('<11sc4xBB14x', n.encode(), b'C', w, 0)
    b += b'\r'
    for r in rows:
        b += b' '
        for v, (_, w) in zip(r, F):
            e = v.encode('cp874')
            assert len(e) <= w, (v, w)
            b += e.ljust(w)
    return bytes(b + b'\x1a')


NOTICE = """เพลงตัวอย่างของรุ่นทดลองใช้ คาราOK

ทำนอง คำร้อง และคอร์ด: The Public Domain Song Anthology
โดย David Berger และ Chuck Israels (University of Virginia)
ชุดข้อมูล https://doi.org/10.18130/V3/C4RD06 สัญญาอนุญาต CC0 1.0 (ใช้และแจกได้)
https://creativecommons.org/publicdomain/zero/1.0/
ดนตรีประกอบ: เรียบเรียงใหม่ด้วยโปรแกรมของ คาราOK

รายชื่อเพลงและผู้แต่ง (วงเล็บคือปีที่เสียชีวิต)
"""


def main(src, out, report=None):
    rows, files, log, bad, fx = [], [], [], 0, fix_table()
    for line in open(os.path.join(HERE, 'songs.txt'), encoding='utf8'):
        if line.startswith('#') or not line.strip():
            continue
        sid, title, who, style = line.strip().split('|')
        path = os.path.join(src, sid + '.xml')
        code = 'PD%03d' % (len(rows) + 1)
        try:
            mid, text, cur, info = build(read(path), style, fx.get(sid, []) + fx.get('*', []), key_of(path))
        except Exception as e:
            bad += 1
            print('ข้าม', sid, title, '|', type(e).__name__, e)
            continue
        lyr = '\r\n'.join([title, re.sub(r' \([^)]*\)', '', who), info['key'], ''] + text) + '\r\n'
        rows.append([code, title, re.sub(r' \([^)]*\)', '', who), info['key']])
        files += [(f'NCN/Song/P/{code}.mid', mid), (f'NCN/Lyrics/P/{code}.lyr', lyr.encode('cp874')), (f'NCN/Cursor/P/{code}.cur', cur)]
        log.append(f'== {code} {sid} {title} | {style} {info}\n' + '\n'.join('   ' + t for t in text))
    note = NOTICE + ''.join(f'{r[0]} {r[1]} - {r[2]}\n' for r in rows)
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        def put(n, d):
            i = zipfile.ZipInfo(n, (2026, 12, 24, 0, 0, 0))
            i.compress_type = zipfile.ZIP_DEFLATED
            i.flag_bits |= 0x800
            z.writestr(i, d)
        put('SONG.DBF', dbf(rows))
        put('LICENSE-CC0.txt', note.encode('utf-8-sig'))
        for n, d in files:
            put(n, d)
    if report:
        open(report, 'w', encoding='utf8').write('\n'.join(log))
    for sid, lst in fx.items():
        for f in lst:
            if f not in used:
                print('ไม่ได้ใช้', sid, f)
    print(len(rows), 'เพลง', os.path.getsize(out), 'ไบต์ ข้าม', bad)


if __name__ == '__main__':
    main(*sys.argv[1:])
