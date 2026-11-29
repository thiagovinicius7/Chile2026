# Vídeo do dia

Editor usado pela skill **video-do-dia-chile** do Claude: junta as fotos e vídeos de um dia da viagem
num vlog vertical (1080×1920) com cara de câmera de mão — REC, data e hora, grão leve —, cor vibrante,
cortes no ritmo da música, transições e legendas animadas com o roteiro do dia.

Fontes (Google Fonts, licença OFL): DM Serif Display, Montserrat, Caveat e VT323, baixadas na hora para `fontes/` (arquivos DMSerif.ttf, Montserrat.ttf, Caveat.ttf, VT323.ttf). Estilo: vlog de mochilão, cor natural e quente, carimbo de data laranja, fusões suaves.

```
python3 video_do_dia.py --midias PASTA --folha folha.jpg
python3 video_do_dia.py --midias PASTA --roteiro dia.json --musica musica.mp3 --saida dia3.mp4
```
