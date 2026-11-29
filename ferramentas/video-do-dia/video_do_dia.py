#!/usr/bin/env python3
"""Vídeo do dia — vlog de viagem com cara de câmera de mão (REC, data, grão leve),
cor vibrante, cortes no ritmo da música, transições fluidas e legendas animadas.

Uso:
  python3 video_do_dia.py --midias PASTA --roteiro dia.json --musica musica.mp3 --saida dia3.mp4
  python3 video_do_dia.py --midias PASTA --folha folha.jpg        # só a folha de contato (para escrever legendas)

dia.json:
  {"dia": 3, "total_dias": 12, "data": "2026-12-08", "cidade": "Pucón", "viagem": "Chile em Família",
   "itens": [{"hora": "10:00", "periodo": "manha", "tipo": "passeio", "titulo": "Termas Geométricas"}],
   "legendas": {"IMG_1234.jpg": "Primeiro mergulho!"},       # opcional: frase curta por arquivo
   "fim": false}                                              # true no último dia
"""
import argparse, json, math, os, random, shutil, subprocess, sys, tempfile, datetime as dt
from zoneinfo import ZoneInfo
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps

try:
    import pillow_heif; pillow_heif.register_heif_opener()
except Exception:
    pass

W, H, FPS = 1080, 1920, 30
X = 0.30                      # duração das transições (s)
AQUI = os.path.dirname(os.path.abspath(__file__))
FONTES = os.path.join(AQUI, "fontes")
FOTO = (".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif")
VIDEO = (".mp4", ".mov", ".m4v", ".3gp", ".webm", ".mkv")
CORAL, AZUL, CREME = (255, 94, 77), (58, 147, 171), (255, 246, 232)
MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
MESES_OSD = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"]
SEMANA = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]
ROTULO = {"passeio": "PASSEIO", "rest": "COMIDA", "hosp": "CASA", "voo": "VOO", "carro": "ESTRADA", "nota": ""}
PERIODO_ROT = {"cafe": "CAFÉ DA MANHÃ", "almoco": "ALMOÇO", "jantar": "JANTAR"}
PERIODO_HORA = {"cafe": "08:30", "manha": "10:00", "almoco": "13:00", "tarde": "16:00", "jantar": "20:00", "noite": "22:00"}


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode:
        sys.stderr.write(r.stderr[-3000:])
        raise SystemExit("ffmpeg falhou: " + " ".join(cmd[:6]))
    return r


# ---------------- fontes ----------------
def fonte(nome, tam, peso=None):
    f = ImageFont.truetype(os.path.join(FONTES, nome), tam)
    if nome.startswith("Bricolage"):
        f.set_variation_by_axes([96, peso or 800, 100])     # opsz, wght, wdth
    elif nome.startswith("Caveat"):
        f.set_variation_by_axes([peso or 700])
    return f


# ---------------- mídias ----------------
def sonda(p):
    r = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", p])
    return json.loads(r.stdout)


def hora_video(info, p, tz):
    tags = dict(info.get("format", {}).get("tags", {}))
    for s in info.get("streams", []):
        tags.update({k: v for k, v in s.get("tags", {}).items() if k not in tags})
    for k in ("com.apple.quicktime.creationdate", "creation_time"):
        v = tags.get(k)
        if v:
            try:
                d = dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
                if d.tzinfo is None:
                    d = d.replace(tzinfo=dt.timezone.utc)
                return d.astimezone(tz)
            except ValueError:
                pass
    print("aviso: %s sem horário de gravação; usei a data do arquivo" % os.path.basename(p))
    return dt.datetime.fromtimestamp(os.path.getmtime(p), tz)


def hora_foto(img, p, tz):
    try:
        ex = img.getexif()
        sub = ex.get_ifd(0x8769)
        v = sub.get(36867) or ex.get(306)
        if v:
            d = dt.datetime.strptime(str(v).strip()[:19], "%Y:%m:%d %H:%M:%S")
            off = sub.get(36881)
            if off:
                sinal = -1 if off.startswith("-") else 1
                hh, mm = off.strip("+-").split(":")
                d = d.replace(tzinfo=dt.timezone(sinal * dt.timedelta(hours=int(hh), minutes=int(mm))))
                return d.astimezone(tz)
            return d.replace(tzinfo=tz)
    except Exception:
        pass
    return dt.datetime.fromtimestamp(os.path.getmtime(p), tz)


def coletar(pasta, tmp, tz):
    out = []
    for nome in sorted(os.listdir(pasta)):
        p = os.path.join(pasta, nome)
        if nome.startswith(".") or ".thumb." in nome:
            continue
        ext = os.path.splitext(nome)[1].lower()
        if ext in FOTO:
            try:
                img = Image.open(p)
                quando = hora_foto(img, p, tz)
                img = ImageOps.exif_transpose(img).convert("RGB")
                img.thumbnail((2600, 2600))
                dst = os.path.join(tmp, "foto_%03d.jpg" % len(out))
                img.save(dst, quality=93)
                out.append({"tipo": "foto", "nome": nome, "arq": dst, "quando": quando, "w": img.width, "h": img.height})
            except Exception as e:
                print("pulei a foto", nome, e)
        elif ext in VIDEO:
            info = sonda(p)
            v = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
            if not v:
                continue
            w, h = int(v["width"]), int(v["height"])
            rot = 0
            for sd in v.get("side_data_list", []):
                rot = int(sd.get("rotation", rot) or rot)
            rot = int(v.get("tags", {}).get("rotate", rot))
            if abs(rot) % 180 == 90:
                w, h = h, w
            dur = float(info["format"].get("duration") or v.get("duration") or 0)
            tem_audio = any(s.get("codec_type") == "audio" for s in info["streams"])
            if dur < 0.8:
                continue
            out.append({"tipo": "video", "nome": nome, "arq": p, "quando": hora_video(info, p, tz), "w": w, "h": h, "dur": dur, "audio": tem_audio})
    out.sort(key=lambda m: m["quando"])
    return out


def folha_contato(midias, saida):
    cols, tw, th = 5, 300, 400
    linhas = math.ceil(len(midias) / cols)
    folha = Image.new("RGB", (cols * tw, linhas * (th + 50)), (20, 24, 28))
    d = ImageDraw.Draw(folha)
    f = fonte("Bricolage.ttf", 22, 600)
    for i, m in enumerate(midias):
        if m["tipo"] == "foto":
            im = Image.open(m["arq"])
        else:
            tmpj = os.path.join(os.path.dirname(saida) or ".", ".miniatura_%03d.jpg" % i)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(min(1.0, m["dur"] / 2)), "-i", m["arq"], "-frames:v", "1", tmpj])
            im = Image.open(tmpj) if os.path.exists(tmpj) else Image.new("RGB", (tw, th))
        im = ImageOps.fit(im.convert("RGB"), (tw, th))
        x, y = (i % cols) * tw, (i // cols) * (th + 50)
        folha.paste(im, (x, y))
        rot = ("▶ %.0fs " % m["dur"] if m["tipo"] == "video" else "") + m["quando"].strftime("%H:%M")
        d.text((x + 8, y + th + 4), m["nome"][:22], font=f, fill=(240, 240, 240))
        d.text((x + 8, y + th + 26), rot, font=f, fill=(160, 200, 210))
    folha.save(saida, quality=85)
    for f in os.listdir(os.path.dirname(saida) or "."):
        if f.startswith(".miniatura_"):
            os.remove(os.path.join(os.path.dirname(saida) or ".", f))
    print("folha:", saida)


# ---------------- música e ritmo ----------------
def ritmo(musica):
    """Devolve (segundos por batida, onde cai a primeira batida)."""
    try:
        import numpy as np
        r = subprocess.run(["ffmpeg", "-v", "error", "-t", "75", "-i", musica, "-ac", "1", "-ar", "11025", "-f", "f32le", "-"], capture_output=True)
        a = np.frombuffer(r.stdout, dtype=np.float32)
        hop = 128
        n = len(a) // hop
        if n < 200:
            return 0.5, 0.0
        e = np.sqrt((a[: n * hop].reshape(n, hop) ** 2).mean(axis=1))
        on = np.maximum(0, np.diff(e, prepend=e[0]))
        on = on - on.mean()
        fr = 11025 / hop
        melhor, bpm_ok = -1, 120
        for bpm in [b / 2 for b in range(160, 323)]:
            lag = fr * 60 / bpm
            l0, l1 = int(math.floor(lag)), int(math.ceil(lag))
            w = lag - l0
            c = (np.dot(on[:-l0], on[l0:]) * (1 - w) + np.dot(on[:-l1], on[l1:]) * w) if l1 < len(on) else 0
            c *= 1 + 0.03 * math.exp(-((bpm - 115) / 25) ** 2)   # leve preferência por andamentos de estrada
            if c > melhor:
                melhor, bpm_ok = c, bpm
        beat = 60 / bpm_ok
        if abs(bpm_ok - round(bpm_ok)) <= 0.5:
            beat = 60 / round(bpm_ok)
        passo = int(round(beat * fr))
        fases = [on[f::passo].sum() for f in range(passo)]
        fase = int(max(range(passo), key=lambda f: fases[f])) / fr
        return beat, fase
    except Exception as e:
        print("não detectei o ritmo:", e)
        return 0.5, 0.0


# ---------------- planejamento ----------------
def planejar(midias, beat, alvo):
    nf = max(2, round(2.2 / beat))      # foto ~2,2 s
    nv = max(3, round(3.6 / beat))      # trecho de vídeo ~3,6 s
    segs = []
    for m in midias:
        if m["tipo"] == "foto":
            segs.append({"m": m, "n": nf})
        else:
            cabe = int((m["dur"] - 0.35 - X) / beat)
            if cabe < 2:
                continue
            partes = 2 if m["dur"] > 14 else 1
            for k in range(partes):
                segs.append({"m": m, "n": min(nv, cabe), "parte": k, "de": partes})
    if not segs:
        raise SystemExit("Nenhuma foto ou vídeo utilizável na pasta.")
    maxb = alvo / beat
    if sum(s["n"] for s in segs) > maxb:                       # 1º encurta
        for s in segs:
            s["n"] = max(2, s["n"] - (1 if s["m"]["tipo"] == "foto" else 2))
    while sum(s["n"] for s in segs) > maxb and len(segs) > 8:  # 2º deixa de fora alguns, espalhando
        segs.pop(random.Random(len(segs)).randrange(1, len(segs) - 1))
    for s in segs:
        s["L"] = s["n"] * beat + X
        if s["m"]["tipo"] == "video":
            m = s["m"]
            folga = max(0.0, m["dur"] - 0.3 - s["L"])
            s["ini"] = 0.3 + folga * ((s.get("parte", 0) + 0.5) / s.get("de", 1)) * 0.9
    return segs


# ---------------- render de cada trecho ----------------
COR = ("eq=contrast=1.07:saturation=1.32:brightness=0.012:gamma=0.98,"
       "colorbalance=rs=0.035:bs=-0.035:rm=0.025:bm=-0.02:rh=0.02:bh=-0.01")
TEXTURA = ("rgbashift=rh=-2:bh=2,vignette=angle=PI/5.4,noise=alls=4:allf=t+u,unsharp=5:5:0.35")


def filtro_trecho(seg, i):
    m, L = seg["m"], seg["L"]
    paisagem = m["w"] > m["h"] * 1.05
    frames = int(round(L * FPS))
    if m["tipo"] == "foto":
        dirx, diry = random.Random(i).choice([(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1)])
        zexp = "1.0+0.10*on/%d" % frames
        xexp = "(iw-iw/zoom)/2+%d*(iw-iw/zoom)/2*(on/%d-0.5)" % (dirx, frames)
        yexp = "(ih-ih/zoom)/2+%d*(ih-ih/zoom)/2*(on/%d-0.5)" % (diry, frames)
        if paisagem:
            base = ("[0:v]split[a][b];[a]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,gblur=sigma=45,eq=brightness=-0.06:saturation=1.2[bg];"
                    "[b]scale=%d:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,scale=%d:%d,"
                    % (W, H, W, H, W - 60, int(W * 1.5), int(H * 1.5)))
        else:
            base = "[0:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d," % (int(W * 1.5), int(H * 1.5), int(W * 1.5), int(H * 1.5))
        mov = "zoompan=z='%s':x='%s':y='%s':d=1:s=%dx%d:fps=%d," % (zexp, xexp, yexp, W, H, FPS)
    else:
        if paisagem:
            base = ("[0:v]split[a][b];[a]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,gblur=sigma=45,eq=brightness=-0.06:saturation=1.2[bg];"
                    "[b]scale=%d:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2," % (W, H, W, H, W))
        else:
            base = "[0:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d," % (W, H, W, H)
        mov = "fps=%d,zoompan=z='1.0+0.05*on/%d':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=1:s=%dx%d:fps=%d," % (FPS, frames, W, H, FPS)
    glow = "split[c][d];[d]gblur=sigma=22,eq=brightness=0.04[g];[c][g]blend=all_mode=screen:all_opacity=0.13,"
    return base + mov + COR + "," + glow + TEXTURA + ",setsar=1,format=yuv420p[v]"


def render_trecho(seg, i, tmp):
    m, L = seg["m"], seg["L"]
    dst = os.path.join(tmp, "t%03d.mp4" % i)
    if m["tipo"] == "foto":
        entrada = ["-loop", "1", "-framerate", str(FPS), "-t", "%.3f" % L, "-i", m["arq"],
                   "-f", "lavfi", "-t", "%.3f" % L, "-i", "anullsrc=r=48000:cl=stereo"]
        audio = ["-map", "1:a"]
    else:
        entrada = ["-ss", "%.3f" % seg["ini"], "-t", "%.3f" % L, "-i", m["arq"]]
        if m["audio"]:
            audio = ["-map", "0:a:0", "-af", "aresample=48000,aformat=channel_layouts=stereo,apad", "-t", "%.3f" % L]
        else:
            entrada += ["-f", "lavfi", "-t", "%.3f" % L, "-i", "anullsrc=r=48000:cl=stereo"]
            audio = ["-map", "1:a"]
    cmd = ["ffmpeg", "-v", "error", "-y"] + entrada + ["-filter_complex", filtro_trecho(seg, i), "-map", "[v]"] + audio + \
          ["-t", "%.3f" % L, "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", dst]
    run(cmd)
    return dst


TRANS = ["smoothleft", "zoomin", "smoothup", "fadewhite", "smoothright", "circleopen", "slideleft", "dissolve", "smoothdown", "fadewhite"]


def juntar(arquivos, segs, tmp):
    dst = os.path.join(tmp, "juntos.mp4")
    if len(arquivos) == 1:
        shutil.copy(arquivos[0], dst)
        return dst
    ent = []
    for a in arquivos:
        ent += ["-i", a]
    fv, fa, off = [], [], 0.0
    pv, pa = "[0:v]", "[0:a]"
    for k in range(1, len(arquivos)):
        off += segs[k - 1]["L"] - X
        t = TRANS[(k * 7 + k // 3) % len(TRANS)]
        fv.append("%s[%d:v]xfade=transition=%s:duration=%.3f:offset=%.3f[v%d]" % (pv, k, t, X, off, k))
        fa.append("%s[%d:a]acrossfade=d=%.3f:c1=tri:c2=tri[a%d]" % (pa, k, X, k))
        pv, pa = "[v%d]" % k, "[a%d]" % k
    run(["ffmpeg", "-v", "error", "-y"] + ent + ["-filter_complex", ";".join(fv + fa), "-map", pv, "-map", pa,
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-c:a", "aac", "-b:a", "192k", dst])
    return dst


# ---------------- camada de legendas e visor ----------------
def ease_out_back(x):
    c1 = 1.70158; c3 = c1 + 1
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2


def ease_out(x):
    return 1 - (1 - x) ** 3


def clamp(x):
    return max(0.0, min(1.0, x))


class Camada:
    def __init__(self, info, segs, total):
        self.info, self.segs, self.total = info, segs, total
        self.f_osd = fonte("VT323.ttf", 62)
        self.f_osd_p = fonte("VT323.ttf", 50)
        self.f_dia = fonte("Bricolage.ttf", 230, 800)
        self.f_cid = fonte("Bricolage.ttf", 150, 800)
        self.f_mao = fonte("Caveat.ttf", 82, 700)
        self.f_tag = fonte("Bricolage.ttf", 38, 700)
        self.f_tit = fonte("Bricolage.ttf", 78, 800)
        self.f_frase = fonte("Caveat.ttf", 92, 700)
        self.inicios = []
        t = 0.0
        for s in segs:
            self.inicios.append(t)
            t += s["L"] - X
        self.legendas = self._legendas()

    # momento do vídeo -> horário da mídia (para o relógio do visor)
    def relogio(self, t):
        k = max(i for i, a in enumerate(self.inicios) if a <= t + 1e-6)
        return self.segs[k]["m"]["quando"] + dt.timedelta(seconds=t - self.inicios[k])

    def _legendas(self):
        info, segs, out, usados = self.info, self.segs, [], set()
        intro_fim = 3.0
        frases = info.get("legendas") or {}
        for k, s in enumerate(segs):            # frases escritas para arquivos específicos
            fr = frases.get(s["m"]["nome"])
            if fr and s.get("parte", 0) == 0 and self.inicios[k] >= intro_fim - 0.5 and self.inicios[k] + 3 < self.total - 3.2 \
                    and all(abs(self.inicios[k] - c["t"]) > 3.2 for c in out):
                out.append({"t": max(self.inicios[k] + 0.15, intro_fim), "tipo": "frase", "texto": fr, "dur": min(2.8, s["L"] + 0.6)})
                usados.add(k)
        data = dt.date.fromisoformat(info["data"]) if info.get("data") else None
        livre_em = [0.0]
        def cabe(t0, dur):
            return all(not (t0 < c["t"] + c["dur"] + 0.3 and c["t"] < t0 + dur + 0.3) for c in out)
        itens = []
        for it in info.get("itens", []):
            hora = it.get("hora") or PERIODO_HORA.get(it.get("periodo", ""), "")
            if it.get("titulo") and hora and data:
                itens.append((hora, it))
        itens.sort(key=lambda x: x[0])
        for hora, it in itens:
            alvo = dt.datetime.combine(data, dt.time.fromisoformat(hora)).replace(tzinfo=segs[0]["m"]["quando"].tzinfo)
            for k, s in enumerate(segs):
                if k in usados or self.inicios[k] < intro_fim - 0.3:
                    continue
                q = s["m"]["quando"]
                if not (alvo - dt.timedelta(minutes=40) <= q <= alvo + dt.timedelta(hours=3)):
                    continue
                t0 = self.inicios[k] + 0.2
                if not cabe(t0, 2.9) or t0 + 2.9 > self.total - 3.2:
                    continue
                tag = PERIODO_ROT.get(it.get("periodo", "")) if it.get("tipo") in ("rest", "nota") else None
                tag = tag or ROTULO.get(it.get("tipo", ""), "")
                out.append({"t": t0, "tipo": "lugar", "tag": tag, "texto": it["titulo"], "dur": 2.9})
                usados.add(k)
                break
        out.sort(key=lambda c: c["t"])
        return out

    def chave(self, t):
        rec = int(t * 2) % 2 == 0
        hora = self.relogio(t).strftime("%H:%M")
        ani = []
        if t < 3.4 or t > self.total - 3.2:
            ani.append(round(t * FPS))
        for i, c in enumerate(self.legendas):
            if c["t"] <= t <= c["t"] + c["dur"]:
                rel = t - c["t"]
                ani.append((i, round(rel * FPS) if rel < 0.7 or rel > c["dur"] - 0.45 else "fixo"))
        return (rec, hora, tuple(ani))

    def sombra(self, base, desenho, raio=10, alfa=150, desloc=(0, 6)):
        sh = Image.new("RGBA", base.size, (0, 0, 0, 0))
        desenho(ImageDraw.Draw(sh), (0, 0, 0, alfa), desloc)
        sh = sh.filter(ImageFilter.GaussianBlur(raio))
        base.alpha_composite(sh)
        desenho(ImageDraw.Draw(base), None, (0, 0))

    def quadro(self, t):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        branco = (255, 255, 255, 235)
        # cantos do visor
        m, L, e = 54, 70, 5
        for (x, y, sx, sy) in [(m, m, 1, 1), (W - m, m, -1, 1), (m, H - m, 1, -1), (W - m, H - m, -1, -1)]:
            d.rectangle(sorted([x, x + sx * L]) and [min(x, x + sx * L), min(y, y + sy * e), max(x, x + sx * L), max(y, y + sy * e)], fill=branco)
            d.rectangle([min(x, x + sx * e), min(y, y + sy * L), max(x, x + sx * e), max(y, y + sy * L)], fill=branco)
        # REC piscando
        if int(t * 2) % 2 == 0:
            d.ellipse([96, 112, 128, 144], fill=(255, 45, 45, 255))
        d.text((142, 98), "REC", font=self.f_osd, fill=branco)
        # bateria
        bx, by = W - 210, 108
        d.rectangle([bx, by, bx + 96, by + 40], outline=branco, width=4)
        d.rectangle([bx + 96, by + 12, bx + 104, by + 28], fill=branco)
        for i in range(3):
            d.rectangle([bx + 10 + i * 28, by + 9, bx + 30 + i * 28, by + 31], fill=branco)
        # data e hora
        q = self.relogio(t)
        d.text((96, H - 168), "%s %02d %d" % (MESES_OSD[q.month - 1], q.day, q.year), font=self.f_osd, fill=branco)
        d.text((W - 96 - d.textlength(q.strftime("%H:%M"), font=self.f_osd), H - 168), q.strftime("%H:%M"), font=self.f_osd, fill=branco)
        d.text((96, H - 222), "DIA %s" % self.info.get("dia", ""), font=self.f_osd_p, fill=(255, 255, 255, 200))

        self.abertura(img, t)
        self.encerramento(img, t)
        for c in self.legendas:
            if c["t"] <= t <= c["t"] + c["dur"]:
                (self.leg_lugar if c["tipo"] == "lugar" else self.leg_frase)(img, c, t - c["t"])
        return img

    def texto_camada(self, texto, fonte_, cor, pad=0):
        caixa = fonte_.getbbox(texto)
        w, h = caixa[2] - caixa[0] + pad * 2, caixa[3] - caixa[1] + pad * 2
        cam = Image.new("RGBA", (w + 40, h + 40), (0, 0, 0, 0))
        dd = ImageDraw.Draw(cam)
        dd.text((20 + pad - caixa[0], 20 + pad - caixa[1]), texto, font=fonte_, fill=cor)
        return cam

    def colar(self, base, cam, cx, cy, escala=1.0, ang=0.0, alfa=1.0, sombra=True):
        if escala <= 0.01 or alfa <= 0.01:
            return
        if escala != 1.0:
            cam = cam.resize((max(1, int(cam.width * escala)), max(1, int(cam.height * escala))), Image.LANCZOS)
        if ang:
            cam = cam.rotate(ang, resample=Image.BICUBIC, expand=True)
        if alfa < 1:
            a = cam.getchannel("A").point(lambda v: int(v * alfa))
            cam.putalpha(a)
        x, y = int(cx - cam.width / 2), int(cy - cam.height / 2)
        if sombra:
            sh = Image.new("RGBA", cam.size, (0, 0, 0, 0))
            sh.putalpha(cam.getchannel("A").point(lambda v: int(v * 0.55)))
            sh = sh.filter(ImageFilter.GaussianBlur(14))
            base.alpha_composite(sh, (x + 4, y + 10))
        base.alpha_composite(cam, (x, y))

    def abertura(self, img, t):
        if t > 3.3:
            return
        info = self.info
        sai = clamp((t - 2.75) / 0.5)              # saída
        # "DIA 3" com pulo
        p = clamp(t / 0.45)
        if p > 0:
            cam = self.texto_camada("DIA %s" % info.get("dia", ""), self.f_dia, CREME + (255,))
            self.colar(img, cam, W / 2, H * 0.36 - 60 * ease_out(sai), escala=0.55 + 0.45 * ease_out_back(p), ang=-4 * (1 - p) + 3, alfa=1 - sai)
        # cidade com faixa coral crescendo e letras subindo
        cid = (info.get("cidade") or "").upper()
        if cid and t > 0.35:
            larg = ease_out(clamp((t - 0.35) / 0.4))
            fw = self.f_cid.getlength(cid) + 70
            y0 = H * 0.47
            d = ImageDraw.Draw(img)
            x0 = W / 2 - fw / 2
            d.rounded_rectangle([x0, y0 - 92, x0 + fw * larg, y0 + 92], radius=26, fill=CORAL + (int(240 * (1 - sai)),))
            x = W / 2 - (fw - 70) / 2
            for i, ch in enumerate(cid):
                pl = clamp((t - 0.5 - i * 0.045) / 0.35)
                if pl > 0:
                    cam = self.texto_camada(ch, self.f_cid, (255, 255, 255, 255))
                    lw = self.f_cid.getlength(ch)
                    self.colar(img, cam, x + lw / 2, y0 + 40 * (1 - ease_out_back(pl)), alfa=pl * (1 - sai), sombra=False)
                    x += lw
                else:
                    x += self.f_cid.getlength(ch)
        # data escrita à mão
        if info.get("data") and t > 1.0:
            dd = dt.date.fromisoformat(info["data"])
            txt = "%s, %d de %s" % (SEMANA[dd.weekday()], dd.day, MESES[dd.month - 1].replace("dez", "dezembro"))
            pf = ease_out(clamp((t - 1.0) / 0.5))
            cam = self.texto_camada(txt, self.f_mao, CREME + (255,))
            self.colar(img, cam, W / 2, H * 0.565 + 30 * (1 - pf), ang=-3, alfa=pf * (1 - sai))
        if info.get("viagem") and t > 1.4:
            pf = ease_out(clamp((t - 1.4) / 0.5))
            cam = self.texto_camada(info["viagem"].upper(), self.f_tag, (255, 255, 255, 230))
            self.colar(img, cam, W / 2, H * 0.27, alfa=pf * (1 - sai))

    def encerramento(self, img, t):
        ini = self.total - 3.0
        if t < ini:
            return
        r = t - ini
        txt = "FIM DA VIAGEM" if self.info.get("fim") else "ATÉ AMANHÃ"
        p = clamp(r / 0.5)
        cam = self.texto_camada(txt, self.f_cid if len(txt) < 12 else self.f_tit, CREME + (255,))
        self.colar(img, cam, W / 2, H * 0.44, escala=0.7 + 0.3 * ease_out_back(p), alfa=p)
        if r > 0.5:
            pf = ease_out(clamp((r - 0.5) / 0.5))
            dia, tot = self.info.get("dia"), self.info.get("total_dias")
            sub = ("dia %s de %s · " % (dia, tot) if dia and tot else "") + (self.info.get("viagem") or "")
            cam = self.texto_camada(sub, self.f_mao, (255, 255, 255, 255))
            self.colar(img, cam, W / 2, H * 0.53 + 20 * (1 - pf), ang=-2, alfa=pf)

    def leg_lugar(self, img, c, r):
        ent = ease_out_back(clamp(r / 0.5))
        sai = ease_out(clamp((r - (c["dur"] - 0.4)) / 0.4))
        y = H - 430
        dx = -W * (1 - ent) - 0 * sai
        alfa = 1 - sai
        d = ImageDraw.Draw(img)
        if c.get("tag"):
            tw = self.f_tag.getlength(c["tag"]) + 44
            d.rounded_rectangle([96 + dx, y - 70 + 30 * sai, 96 + dx + tw, y - 12 + 30 * sai], radius=29, fill=AZUL + (int(245 * alfa),))
            d.text((118 + dx, y - 62 + 30 * sai), c["tag"], font=self.f_tag, fill=(255, 255, 255, int(255 * alfa)))
        cam = self.texto_camada(c["texto"], self.f_tit, (255, 255, 255, 255))
        if cam.width > W - 160:
            cam = cam.resize((W - 160, int(cam.height * (W - 160) / cam.width)), Image.LANCZOS)
        self.colar(img, cam, 76 + cam.width / 2 + dx, y + 52 + 30 * sai, alfa=alfa)
        # sublinhado coral desenhando
        lw = (cam.width - 40) * ease_out(clamp((r - 0.25) / 0.45))
        d.rounded_rectangle([96 + dx, y + 104 + 30 * sai, 96 + dx + lw, y + 116 + 30 * sai], radius=6, fill=CORAL + (int(255 * alfa),))

    def leg_frase(self, img, c, r):
        p = ease_out_back(clamp(r / 0.45))
        sai = clamp((r - (c["dur"] - 0.35)) / 0.35)
        cam = self.texto_camada(c["texto"], self.f_frase, CREME + (255,))
        if cam.width > W - 140:
            cam = cam.resize((W - 140, int(cam.height * (W - 140) / cam.width)), Image.LANCZOS)
        self.colar(img, cam, W / 2, H * 0.73 + 40 * sai, escala=0.6 + 0.4 * p, ang=-3, alfa=1 - sai)


def renderizar_camada(info, segs, total, tmp):
    cam = Camada(info, segs, total)
    pasta = os.path.join(tmp, "camada"); os.makedirs(pasta, exist_ok=True)
    lista, ultimo, n_img, dur = [], None, 0, 0.0
    nfr = int(math.ceil(total * FPS))
    for f in range(nfr):
        t = f / FPS
        k = cam.chave(t)
        if k != ultimo:
            if ultimo is not None:
                lista.append((arq, dur))
            arq = os.path.join(pasta, "c%05d.png" % n_img); n_img += 1
            cam.quadro(t).save(arq, compress_level=1)
            ultimo, dur = k, 0.0
        dur += 1 / FPS
    lista.append((arq, dur))
    txt = os.path.join(tmp, "camada.txt")
    with open(txt, "w") as fh:
        fh.write("ffconcat version 1.0\n")
        for a, du in lista:
            fh.write("file '%s'\nduration %.5f\n" % (a, du))
        fh.write("file '%s'\n" % lista[-1][0])
    print("legendas: %d quadros únicos, %d legendas" % (n_img, len(cam.legendas)))
    return txt


def final(juntos, camada, musicas, fase, total, saida):
    ent = ["-i", juntos, "-f", "concat", "-safe", "0", "-i", camada]
    filtros = ["[1:v]fps=%d,format=rgba[ov]" % FPS,
               "[0:v][ov]overlay=0:0:shortest=1,fade=t=out:st=%.3f:d=0.6,format=yuv420p[v]" % (total - 0.6)]
    if musicas:
        ent += ["-stream_loop", "-1", "-i", musicas[0]]
        filtros += ["[2:a]atrim=start=%.3f,asetpts=PTS-STARTPTS,atrim=0:%.3f,afade=t=in:d=0.6,afade=t=out:st=%.3f:d=2.2,volume=0.85[mus]" % (fase, total, total - 2.2),
                    "[0:a]volume=0.32,highpass=f=90[amb]",
                    "[mus][amb]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95,aformat=sample_rates=48000:channel_layouts=stereo[a]"]
    else:
        filtros += ["[0:a]volume=1.0,afade=t=out:st=%.3f:d=1.5[a]" % (total - 1.5)]
    run(["ffmpeg", "-v", "error", "-y"] + ent + ["-filter_complex", ";".join(filtros), "-map", "[v]", "-map", "[a]",
         "-t", "%.3f" % total, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "6M", "-bufsize", "12M", "-profile:v", "high", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", saida])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--midias", required=True)
    ap.add_argument("--roteiro")
    ap.add_argument("--musica", nargs="*", default=[])
    ap.add_argument("--saida", default="video_do_dia.mp4")
    ap.add_argument("--duracao", type=float, default=150, help="duração máxima em segundos (padrão 150)")
    ap.add_argument("--fuso", default="America/Santiago")
    ap.add_argument("--folha")
    ap.add_argument("--bpm", type=float, help="andamento da música, se a detecção errar")
    a = ap.parse_args()
    tz = ZoneInfo(a.fuso)
    tmp = tempfile.mkdtemp(prefix="videodia_")
    midias = coletar(a.midias, tmp, tz)
    print("%d mídias (%d fotos, %d vídeos)" % (len(midias), sum(m["tipo"] == "foto" for m in midias), sum(m["tipo"] == "video" for m in midias)))
    if a.folha:
        folha_contato(midias, a.folha)
        return
    info = json.load(open(a.roteiro)) if a.roteiro else {}
    beat, fase = ritmo(a.musica[0]) if a.musica else (0.5, 0.0)
    if a.bpm:
        beat = 60 / a.bpm
    print("ritmo: %.0f bpm" % (60 / beat))
    segs = planejar(midias, beat, a.duracao)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=max(1, min(4, os.cpu_count() or 2))) as ex:
        arqs = list(ex.map(lambda a: render_trecho(a[1], a[0], tmp), enumerate(segs)))
    print("%d trechos prontos" % len(arqs))
    juntos = juntar(arqs, segs, tmp)
    total = sum(s["L"] for s in segs) - X * (len(segs) - 1)
    camada = renderizar_camada(info, segs, total, tmp)
    final(juntos, camada, a.musica, fase, total, a.saida)
    print("pronto: %s (%.0f s, %.1f MB)" % (a.saida, total, os.path.getsize(a.saida) / 1e6))
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
