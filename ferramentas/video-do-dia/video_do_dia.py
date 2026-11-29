#!/usr/bin/env python3
"""Vídeo do dia — vlog de viagem de mochilão: cor natural e quente, grão fino de filme,
carimbo de data de câmera antiga, cortes calmos no ritmo do violão, fusões suaves e
legendas de diário de viagem (serifa + letra de mão).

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
X = 0.60                      # duração das fusões (s)
AQUI = os.path.dirname(os.path.abspath(__file__))
FONTES = os.path.join(AQUI, "fontes")
FOTO = (".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif")
VIDEO = (".mp4", ".mov", ".m4v", ".3gp", ".webm", ".mkv")
CREME, AREIA, CARIMBO = (250, 244, 232), (236, 214, 178), (255, 156, 66)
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
    elif nome.startswith(("Caveat", "Montserrat")):
        f.set_variation_by_axes([peso or 600])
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
    f = fonte("Montserrat.ttf", 22, 600)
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
    nf = max(2, round(3.2 / beat))      # foto ~3,2 s (ritmo de violão, sem pressa)
    nv = max(3, round(4.6 / beat))      # trecho de vídeo ~4,6 s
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
# cor natural com leve calor de filme: pretos um pouco levantados, altas suaves, saturação quase original
COR = ("eq=contrast=1.02:saturation=1.03:gamma=1.01,"
       "colorbalance=rs=0.02:bs=-0.02:rm=0.015:bm=-0.015:rh=0.015:bh=-0.02,"
       "curves=all='0/0.035 0.5/0.505 1/0.975'")
TEXTURA = "vignette=angle=PI/7,noise=alls=3:allf=t"


def filtro_trecho(seg, i):
    m, L = seg["m"], seg["L"]
    paisagem = m["w"] > m["h"] * 1.05
    frames = int(round(L * FPS))
    if m["tipo"] == "foto":
        dirx, diry = random.Random(i).choice([(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1)])
        zexp = "1.0+0.06*on/%d" % frames
        xexp = "(iw-iw/zoom)/2+%d*(iw-iw/zoom)/2*(on/%d-0.5)" % (dirx, frames)
        yexp = "(ih-ih/zoom)/2+%d*(ih-ih/zoom)/2*(on/%d-0.5)" % (diry, frames)
        if paisagem:
            base = ("[0:v]split[a][b];[a]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,gblur=sigma=45,eq=brightness=-0.09:saturation=0.9[bg];"
                    "[b]scale=%d:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,scale=%d:%d,"
                    % (W, H, W, H, W - 60, int(W * 1.5), int(H * 1.5)))
        else:
            base = "[0:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d," % (int(W * 1.5), int(H * 1.5), int(W * 1.5), int(H * 1.5))
        mov = "zoompan=z='%s':x='%s':y='%s':d=1:s=%dx%d:fps=%d," % (zexp, xexp, yexp, W, H, FPS)
    else:
        if paisagem:
            base = ("[0:v]split[a][b];[a]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,gblur=sigma=45,eq=brightness=-0.09:saturation=0.9[bg];"
                    "[b]scale=%d:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2," % (W, H, W, H, W))
        else:
            base = "[0:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d," % (W, H, W, H)
        mov = "fps=%d,zoompan=z='1.0+0.03*on/%d':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=1:s=%dx%d:fps=%d," % (FPS, frames, W, H, FPS)
    return base + mov + COR + "," + TEXTURA + ",setsar=1,format=yuv420p[v]"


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


TRANS = ["fade", "fade", "dissolve", "fade", "smoothleft", "fade", "dissolve", "fade"]   # fusões calmas, um deslize de vez em quando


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
        t = TRANS[k % len(TRANS)]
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
    """Legendas em estilo diário de viagem + carimbo de data laranja de câmera de filme."""

    def __init__(self, info, segs, total):
        self.info, self.segs, self.total = info, segs, total
        self.f_carimbo = fonte("VT323.ttf", 58)
        self.f_rot = fonte("Montserrat.ttf", 30, 600)
        self.f_rot_p = fonte("Montserrat.ttf", 27, 600)
        self.f_cid = fonte("DMSerif.ttf", 176)
        self.f_tit = fonte("DMSerif.ttf", 84)
        self.f_mao = fonte("Caveat.ttf", 78, 600)
        self.f_frase = fonte("Caveat.ttf", 98, 600)
        self.f_fim = fonte("Caveat.ttf", 160, 700)
        self.inicios = []
        t = 0.0
        for s in segs:
            self.inicios.append(t)
            t += s["L"] - X
        self.legendas = self._legendas()
        self.grad = self._gradiente()

    def relogio(self, t):
        k = max(i for i, a in enumerate(self.inicios) if a <= t + 1e-6)
        return self.segs[k]["m"]["quando"] + dt.timedelta(seconds=t - self.inicios[k])

    def _gradiente(self):
        """Sombra suave na parte de baixo, só enquanto há legenda (deixa o texto legível sem caixa)."""
        g = Image.new("L", (1, H), 0)
        for y in range(H):
            v = clamp((y - H * 0.55) / (H * 0.45))
            g.putpixel((0, y), int(150 * v ** 1.6))
        g = g.resize((W, H))
        cam = Image.new("RGBA", (W, H), (10, 8, 6, 0))
        cam.putalpha(g)
        return cam

    def _legendas(self):
        info, segs, out, usados = self.info, self.segs, [], set()
        intro_fim = 3.8
        frases = info.get("legendas") or {}
        for k, s in enumerate(segs):
            fr = frases.get(s["m"]["nome"])
            if fr and s.get("parte", 0) == 0 and self.inicios[k] >= intro_fim - 0.5 and self.inicios[k] + 3.4 < self.total - 3.6 \
                    and all(abs(self.inicios[k] - c["t"]) > 3.6 for c in out):
                out.append({"t": max(self.inicios[k] + 0.4, intro_fim), "tipo": "frase", "texto": fr, "dur": min(3.2, s["L"])})
                usados.add(k)
        data = dt.date.fromisoformat(info["data"]) if info.get("data") else None
        def cabe(t0, dur):
            return all(not (t0 < c["t"] + c["dur"] + 0.4 and c["t"] < t0 + dur + 0.4) for c in out)
        itens = []
        for it in info.get("itens", []):
            hora = it.get("hora") or PERIODO_HORA.get(it.get("periodo", ""), "")
            if it.get("titulo") and hora and data:
                itens.append((hora, it))
        itens.sort(key=lambda x: x[0])
        for hora, it in itens:
            alvo = dt.datetime.combine(data, dt.time.fromisoformat(hora)).replace(tzinfo=segs[0]["m"]["quando"].tzinfo)
            for k, s in enumerate(segs):
                if k in usados:
                    continue
                q = s["m"]["quando"]
                if not (alvo - dt.timedelta(minutes=40) <= q <= alvo + dt.timedelta(hours=3)):
                    continue
                t0 = max(self.inicios[k] + 0.4, intro_fim + 0.1)
                if t0 + 2.6 > self.inicios[k] + s["L"] or not cabe(t0, 3.3) or t0 + 3.3 > self.total - 3.6:
                    continue
                tag = PERIODO_ROT.get(it.get("periodo", "")) if it.get("tipo") in ("rest", "nota") else None
                tag = tag or ROTULO.get(it.get("tipo", ""), "")
                out.append({"t": t0, "tipo": "lugar", "tag": tag, "hora": hora, "texto": it["titulo"], "dur": 3.3})
                usados.add(k)
                break
        out.sort(key=lambda c: c["t"])
        return out

    def chave(self, t):
        ani = []
        if t < 4.2 or t > self.total - 3.6:
            ani.append(round(t * FPS))
        for i, c in enumerate(self.legendas):
            if c["t"] - 0.3 <= t <= c["t"] + c["dur"] + 0.3:
                rel = t - c["t"]
                ani.append((i, round(rel * FPS) if rel < 0.9 or rel > c["dur"] - 0.7 else "fixo"))
        return (self.relogio(t).date(), tuple(ani))

    # ---- utilidades de texto ----
    def texto_camada(self, texto, fonte_, cor, espaco=0):
        if espaco:
            larg = sum(fonte_.getlength(ch) for ch in texto) + espaco * (len(texto) - 1)
            asc, desc = fonte_.getmetrics()
            cam = Image.new("RGBA", (int(larg) + 40, asc + desc + 40), (0, 0, 0, 0))
            dd = ImageDraw.Draw(cam); x = 20
            for ch in texto:
                dd.text((x, 20), ch, font=fonte_, fill=cor)
                x += fonte_.getlength(ch) + espaco
            return cam
        caixa = fonte_.getbbox(texto)
        w, h = caixa[2] - caixa[0], caixa[3] - caixa[1]
        cam = Image.new("RGBA", (w + 40, h + 40), (0, 0, 0, 0))
        ImageDraw.Draw(cam).text((20 - caixa[0], 20 - caixa[1]), texto, font=fonte_, fill=cor)
        return cam

    def colar(self, base, cam, x, cy, alfa=1.0, centro=True, sombra=True, ang=0.0):
        if alfa <= 0.01:
            return
        if ang:
            cam = cam.rotate(ang, resample=Image.BICUBIC, expand=True)
        if alfa < 1:
            cam = cam.copy(); cam.putalpha(cam.getchannel("A").point(lambda v: int(v * alfa)))
        x0 = int(x - cam.width / 2) if centro else int(x - 20)
        y0 = int(cy - cam.height / 2)
        if sombra:
            sh = Image.new("RGBA", cam.size, (0, 0, 0, 0))
            sh.putalpha(cam.getchannel("A").point(lambda v: int(v * 0.45)))
            sh = sh.filter(ImageFilter.GaussianBlur(10))
            base.alpha_composite(sh, (x0 + 2, y0 + 4))
        base.alpha_composite(cam, (x0, y0))

    def caber(self, cam, maxw):
        if cam.width > maxw:
            cam = cam.resize((maxw, int(cam.height * maxw / cam.width)), Image.LANCZOS)
        return cam

    def alfa_gradiente(self, img, a):
        if a > 0.01:
            g = self.grad.copy(); g.putalpha(g.getchannel("A").point(lambda v: int(v * a)))
            img.alpha_composite(g)

    # ---- quadro ----
    def quadro(self, t):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        # sombra de baixo só quando há texto
        a = 0.0
        if t < 4.2:
            a = max(a, 1 - clamp((t - 3.3) / 0.8))
        if t > self.total - 3.6:
            a = max(a, clamp((t - (self.total - 3.6)) / 0.6))
        for c in self.legendas:
            r = t - c["t"]
            if -0.3 <= r <= c["dur"] + 0.3:
                a = max(a, clamp((r + 0.3) / 0.6) * (1 - clamp((r - c["dur"] + 0.3) / 0.6)))
        self.alfa_gradiente(img, a)
        self.carimbo(img, t)
        self.abertura(img, t)
        self.encerramento(img, t)
        for c in self.legendas:
            r = t - c["t"]
            if 0 <= r <= c["dur"]:
                (self.leg_lugar if c["tipo"] == "lugar" else self.leg_frase)(img, c, r)
        return img

    def carimbo(self, img, t):
        """Data laranja no canto, como as câmeras de filme dos anos 90."""
        q = self.relogio(t)
        txt = "'%s  %d  %d" % (str(q.year)[2:], q.month, q.day)
        cam = self.texto_camada(txt, self.f_carimbo, CARIMBO + (235,), espaco=4)
        brilho = cam.filter(ImageFilter.GaussianBlur(6))
        x, y = W - 90 - cam.width + 20, H - 200
        img.alpha_composite(brilho, (x, y)); img.alpha_composite(cam, (x, y))

    def abertura(self, img, t):
        if t > 4.2:
            return
        info = self.info
        sai = ease_out(clamp((t - 3.3) / 0.8))
        def entra(t0, d=0.9):
            return ease_out(clamp((t - t0) / d))
        y_base = H * 0.66
        dia = info.get("dia")
        rot = ("DIA %s" % dia if dia else "") + ("  ·  " if dia and info.get("viagem") else "") + (info.get("viagem") or "").upper()
        if rot:
            p = entra(0.3)
            cam = self.texto_camada(rot, self.f_rot, CREME + (255,), espaco=7)
            self.colar(img, self.caber(cam, W - 160), W / 2, y_base - 150 + 16 * (1 - p), alfa=p * (1 - sai))
        cid = info.get("cidade") or ""
        if cid:
            p = entra(0.6, 1.1)
            cam = self.caber(self.texto_camada(cid, self.f_cid, (255, 255, 255, 255)), W - 140)
            self.colar(img, cam, W / 2, y_base + 24 * (1 - p), alfa=p * (1 - sai))
            # linha fina que se abre do centro
            lw = 220 * entra(1.0, 1.0)
            if lw > 1:
                ImageDraw.Draw(img).rectangle([W / 2 - lw / 2, y_base + 112, W / 2 + lw / 2, y_base + 115], fill=AREIA + (int(220 * (1 - sai)),))
        if info.get("data"):
            dd = dt.date.fromisoformat(info["data"])
            mes = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"][dd.month - 1]
            txt = "%s, %d de %s" % (SEMANA[dd.weekday()], dd.day, mes)
            p = entra(1.2)
            cam = self.texto_camada(txt, self.f_mao, AREIA + (255,))
            self.colar(img, cam, W / 2, y_base + 185 + 14 * (1 - p), alfa=p * (1 - sai), ang=-1.5)

    def encerramento(self, img, t):
        ini = self.total - 3.4
        if t < ini:
            return
        r = t - ini
        txt = "fim da viagem" if self.info.get("fim") else "até amanhã"
        p = ease_out(clamp(r / 1.0))
        cam = self.caber(self.texto_camada(txt, self.f_fim, (255, 255, 255, 255)), W - 140)
        self.colar(img, cam, W / 2, H * 0.68 + 20 * (1 - p), alfa=p, ang=-2)
        p2 = ease_out(clamp((r - 0.6) / 0.9))
        dia, tot = self.info.get("dia"), self.info.get("total_dias")
        sub = ("DIA %s DE %s" % (dia, tot) if dia and tot else "") + ("  ·  " if dia and tot and self.info.get("viagem") else "") + (self.info.get("viagem") or "").upper()
        if sub:
            cam = self.caber(self.texto_camada(sub, self.f_rot_p, AREIA + (255,), espaco=6), W - 160)
            self.colar(img, cam, W / 2, H * 0.68 + 130 + 12 * (1 - p2), alfa=p2)

    def leg_lugar(self, img, c, r):
        ent = ease_out(clamp(r / 0.9))
        ent2 = ease_out(clamp((r - 0.25) / 0.9))
        sai = clamp((r - (c["dur"] - 0.6)) / 0.6)
        alfa = 1 - sai
        x, y = 96, H - 430
        # rótulo: alfinete + PASSEIO · 10:00
        rot = " · ".join([v for v in (c.get("tag"), c.get("hora")) if v])
        d = ImageDraw.Draw(img)
        a8 = int(255 * ent * alfa)
        px, py = x + 12, y - 52 + 10 * (1 - ent)
        d.ellipse([px - 12, py - 14, px + 12, py + 10], fill=AREIA + (a8,))
        d.polygon([(px - 9, py + 4), (px + 9, py + 4), (px, py + 22)], fill=AREIA + (a8,))
        d.ellipse([px - 5, py - 7, px + 5, py + 3], fill=(60, 45, 30, a8))
        if rot:
            cam = self.texto_camada(rot, self.f_rot_p, AREIA + (255,), espaco=5)
            self.colar(img, cam, x + 40, py + 2, alfa=ent * alfa, centro=False, sombra=True)
        cam = self.caber(self.texto_camada(c["texto"], self.f_tit, (255, 255, 255, 255)), W - 180)
        self.colar(img, cam, x, y + 50 + 18 * (1 - ent2), alfa=ent2 * alfa, centro=False)

    def leg_frase(self, img, c, r):
        p = ease_out(clamp(r / 0.9))
        sai = clamp((r - (c["dur"] - 0.6)) / 0.6)
        cam = self.caber(self.texto_camada(c["texto"], self.f_frase, (255, 255, 255, 255)), W - 160)
        self.colar(img, cam, W / 2, H * 0.74 + 18 * (1 - p), alfa=p * (1 - sai), ang=-1.5)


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
               "[0:v][ov]overlay=0:0:shortest=1,fade=t=in:d=0.8,fade=t=out:st=%.3f:d=1.2,format=yuv420p[v]" % (total - 1.2)]
    if musicas:
        ent += ["-stream_loop", "-1", "-i", musicas[0]]
        filtros += ["[2:a]atrim=start=%.3f,asetpts=PTS-STARTPTS,atrim=0:%.3f,afade=t=in:d=1.0,afade=t=out:st=%.3f:d=3.0,volume=0.8[mus]" % (fase, total, total - 3.0),
                    "[0:a]volume=0.35,highpass=f=90[amb]",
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
