import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, query, where,
  onSnapshot, setDoc, updateDoc, deleteDoc, addDoc, writeBatch, serverTimestamp, arrayUnion, arrayRemove, getDocs, Bytes }
  from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig, GEMINI_MODEL, APPCHECK_SITE_KEY } from "./config.js";

/* ---------- Firebase ---------- */
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
let db;
try { db = initializeFirestore(fb, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = initializeFirestore(fb, {}); }
let gemini = null, appCheckPronto = null; // carregados só quando alguém envia um PDF
async function ligarAppCheck() {
  if (!APPCHECK_SITE_KEY) return;
  if (!appCheckPronto) appCheckPronto = import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app-check.js")
    .then((m) => m.initializeAppCheck(fb, { provider: new m.ReCaptchaEnterpriseProvider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true }));
  return appCheckPronto;
}
let modeloAtual = GEMINI_MODEL;
try { modeloAtual = localStorage.getItem("v-gemini") || GEMINI_MODEL; } catch (e) {}
async function getGemini() {
  if (gemini) return gemini;
  await ligarAppCheck();
  const m = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-ai.js");
  const ai = m.getAI(fb, { backend: new m.GoogleAIBackend() });
  gemini = m.getGenerativeModel(ai, { model: modeloAtual, generationConfig: { responseMimeType: "application/json" } });
  return gemini;
}
// Quando o Google aposenta um modelo, a mensagem de erro diz qual usar: troca e tenta de novo uma vez.
async function gerarGemini(conteudo) {
  try { return await (await getGemini()).generateContent(conteudo); }
  catch (e) {
    const m = String(e && e.message || ""), sug = (m.match(/use (?:models\/)?(gemini-[\w.-]+)/i) || [])[1];
    const novo = sug || (modeloAtual !== GEMINI_MODEL ? GEMINI_MODEL : "");
    if (!novo || novo === modeloAtual || !/404|not found|no longer available|not supported/i.test(m)) throw e;
    modeloAtual = novo; gemini = null;
    try { localStorage.setItem("v-gemini", novo); } catch (x) {}
    return await (await getGemini()).generateContent(conteudo);
  }
}

/* ---------- estado ---------- */
const S = { user: null, viagens: [], vid: null, info: null, itens: [], view: "tempo", fam: "", open: {}, carregou: false };
try { S.view = localStorage.getItem("v-view") || "tempo"; } catch (e) {}
let unsubViagens = null, unsubItens = null, unsubInfo = null, unsubDocs = null;

const $ = (id) => document.getElementById(id);
const email = () => (S.user && S.user.email || "").toLowerCase();

/* ---------- utilidades ---------- */
const I = {
  voo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M10.5 13.5L3 11l1.5-1.5 8 .5 5-5c1-1 2.5-1 3 0s0 2-1 3l-5 5 .5 8L13.5 22l-2.5-7.5"/></svg>',
  hosp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9H3z"/><path d="M9 20v-6h6v6"/></svg>',
  carro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13.5" r="1"/><circle cx="16.5" cy="13.5" r="1"/></svg>',
  passeio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M2 20l7-12 4 6 3-4 6 10z"/></svg>',
  rest: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 0-3 3-3 6s1 3 3 3v9"/></svg>',
  nota: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 3h10l4 4v14H5z"/><path d="M9 11h6M9 15h6"/></svg>',
  bed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 18V8M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M12 17v-6M9 13.5l3-3 3 3"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.3"/></svg>',
  foto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-3px;margin-right:4px"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg>',
  google: '<svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>'
};
const NOME = { voo: "Voos", hosp: "Hospedagem", carro: "Carros", passeio: "Passeios", rest: "Restaurantes", nota: "Notas" };
const TNOME = { voo: "Voo", hosp: "Hospedagem", carro: "Carro", passeio: "Passeio", rest: "Restaurante", nota: "Nota" };
const CURTO = { voo: "voo", hosp: "hotel", carro: "carro", passeio: "passeio", rest: "restaurante", nota: "nota" };
const PLUR = { voo: "voos", hosp: "hotéis", carro: "carros", passeio: "passeios", rest: "restaurantes", nota: "notas" };
const VIEWS = [["tempo", "Roteiro"], ["passeios", "Passeios"], ["rest", "Restaurantes"], ["plan", "Planejar"], ["tudo", "Reservas"], ["docs", "Documentos"]];
const ORDEM = ["voo", "hosp", "carro", "passeio", "rest", "nota"];
const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pd = (s) => { if (!s) return null; const p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); };
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const fdt = (s) => { const d = pd(s); return d ? d.getDate() + " " + MES[d.getMonth()] : ""; };
const fdtAno = (s) => { const d = pd(s); return d ? d.getDate() + " " + MES[d.getMonth()] + " " + d.getFullYear() : ""; };
function money(v, m) {
  if (!v) return ""; const n = Number(v); const sym = { BRL: "R$", USD: "US$", CLP: "CLP" }[m] || m || "";
  const dec = m === "CLP" ? 0 : 2;
  return sym + " " + n.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
const familias = () => String(S.info && S.info.familias || "").split(",").map((s) => s.trim()).filter(Boolean);
const COMUNS = ["passeio", "rest", "nota"];
// Esconde uma reserva só quando ela é, com certeza, de OUTRO casal. Grupo todo, vários casais ou sem casal: aparece para todos.
const normF = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
function okFam(it) {
  if (!S.fam || COMUNS.indexOf(it.tipo) >= 0) return true;
  const eu = normF(S.fam), f = normF(it.familia);
  const div = Array.isArray(it.divide) ? it.divide.map(normF) : [];
  if (div.indexOf(eu) >= 0 || div.length > 1) return true;
  if (!f || f === eu || f === "geral" || f === "grupo todo" || f === "todos" || f.indexOf(eu) >= 0) return true;
  const outras = familias().map(normF).filter((x) => x !== eu);
  return outras.indexOf(f) < 0; // só some se for exatamente o nome de outro casal
}
const minhaFamilia = () => ((S.info && S.info.membrosFamilia) || {})[email()] || "";
function toast(t) { const r = $("toastRoot"); r.innerHTML = '<div class="toast" role="status">' + esc(t) + "</div>"; clearTimeout(toast.t); toast.t = setTimeout(() => { r.innerHTML = ""; }, 2200); }
function cidade(it) {
  const s = (it.titulo || "") + " " + (it.local || "");
  const salvas = String(S.info && S.info.cidades || "").split(",").map((x) => x.trim()).filter(Boolean);
  const c = salvas.concat(["Santiago", "Temuco", "Pucón", "Puerto Varas", "Castro", "Chiloé"].filter((x) => salvas.indexOf(x) < 0));
  const temChiloe = salvas.indexOf("Chiloé") >= 0 || salvas.indexOf("Castro") < 0;
  const norm = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const alvo = norm(s);
  for (const x of c) if (x.length > 2 && alvo.indexOf(norm(x)) >= 0) return x === "Castro" && temChiloe ? "Chiloé" : x;
  return "";
}
function cidadesViagem() {
  const fixas = String(S.info && S.info.cidades || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (fixas.length) return fixas;
  const vistas = [];
  S.itens.slice().sort((a, b) => (a.data || "9").localeCompare(b.data || "9")).forEach((it) => { const c = itemCidade(it); if (c && vistas.indexOf(c) < 0) vistas.push(c); });
  return vistas;
}
const itemCidade = (it) => it.cidade || cidade(it);
const nomeDe = (e) => { const n = String(e || "").split("@")[0].replace(/[._]+/g, " "); return n.charAt(0).toUpperCase() + n.slice(1); };
const mapsUrl = (q) => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
const rotaUrl = (q) => "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(q);
// Lugares de um item: endereço(s), aeroportos do trecho, ou o link de mapa colado.
function lugares(it) {
  const c = itemCidade(it), pais = (S.info && S.info.pais) || "";
  if (it.tipo === "voo") {
    return String(it.local || "").split("→").map((x) => x.trim()).filter((x) => /^[A-Z]{3}$/.test(x))
      .map((code, i) => ({ lbl: (i ? "Chegada " : "Saída ") + code, q: "Aeroporto " + code }));
  }
  const out = [];
  String(it.local || "").split("→").forEach((parte) => {
    let lbl = "", m = parte.match(/^\s*(Retirada|Devolução)\s*:\s*/i);
    if (m) { lbl = m[1]; parte = parte.slice(m[0].length); }
    let q = parte.split("·")[0].trim();
    if (!q) return;
    if (it.titulo && q.length < 25 && q.indexOf(it.titulo) < 0 && (it.tipo === "rest" || it.tipo === "passeio")) q = it.titulo + ", " + q;
    if (c && q.indexOf(c) < 0) q += ", " + c;
    if (pais && q.indexOf(pais) < 0) q += ", " + pais;
    out.push({ lbl, q });
  });
  if (!out.length && it.titulo && (it.tipo === "rest" || it.tipo === "passeio" || it.tipo === "hosp")) out.push({ lbl: "", q: it.titulo + (c ? ", " + c : "") + (pais ? ", " + pais : "") });
  return out;
}
function mapaBtns(it) {
  let h = "";
  if (it.mapa) h += '<a class="map" target="_blank" rel="noopener" href="' + esc(it.mapa) + '">' + I.pin + "Ver no mapa</a>";
  lugares(it).forEach((l, i) => {
    if (it.mapa && i === 0 && !l.lbl) return;
    h += '<a class="map" target="_blank" rel="noopener" href="' + esc(mapsUrl(l.q)) + '">' + I.pin + esc(l.lbl || "Ver no mapa") + "</a>";
    if (it.tipo !== "voo") h += '<a target="_blank" rel="noopener" href="' + esc(rotaUrl(l.q)) + '">Como chegar</a>';
  });
  return h;
}
const slug = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const novoId = (it) => (slug(it.tipo + "-" + it.titulo) || "item") + "-" + Date.now().toString(36).slice(-5);
function erroTexto(e) {
  const c = e && e.code || "";
  if (c.indexOf("permission-denied") >= 0) return "Seu e-mail não está na lista desta viagem.";
  if (c.indexOf("unavailable") >= 0) return "Sem conexão agora. Tente de novo em instantes.";
  return "Não deu para salvar. Tente de novo.";
}

/* ---------- telas ---------- */
function telaLogin(msg, codigo) {
  document.body.classList.add("no-login");
  $("app").innerHTML = '<section class="login">' +
    '<img class="login-logo" src="logo.webp" width="720" height="720" alt="Pucón, Puerto Varas, Chiloé e Santiago — dezembro de 2026">' +
    '<h1>Chile em Família</h1>' +
    '<p class="login-sub">Roteiro, reservas, passeios e restaurantes da viagem, num lugar só.</p>' +
    '<button class="gbtn" id="loginBtn"><span class="gico">' + I.google + "</span>Entrar com Google</button>" +
    (msg ? '<p class="login-msg">' + esc(msg) + (codigo ? '<span class="login-cod">' + esc(codigo) + "</span>" : "") + "</p>" +
      '<button class="link" id="loginRedir" style="margin:0">Tentar entrar de outro jeito</button>' : '<p class="login-nota">Só entra quem foi convidado para a viagem.</p>') +
    "</section>" +
    '<svg class="login-serra" viewBox="0 0 400 90" preserveAspectRatio="none" aria-hidden="true">' +
    '<path class="s1" d="M0 90V52l38-22 26 14 40-34 30 22 28-12 36 30 34-26 30 18 40-30 34 26 30-12 34 22v42z"/>' +
    '<path class="s2" d="M0 90V66l46-14 40 12 44-20 38 16 46-12 40 14 48-18 44 16 54-10v50z"/></svg>';
}
function telaLista() {
  document.body.classList.remove("no-login");
  const v = S.viagens.slice().sort((a, b) => (b.inicio || "").localeCompare(a.inicio || ""));
  let h = '<header><div class="topline"><span class="eyebrow">' + esc(S.user.email) + '</span><button class="mini" id="sairBtn">Sair</button></div><h1>Suas viagens</h1></header>';
  if (S.erroLista) h += '<div class="empty"><h3>O banco de dados recusou a leitura</h3>Você entrou como <b>' + esc(S.user.email) + '</b>, mas o Firestore não deixou ler as viagens. Isso costuma ser as <b>regras de acesso</b> do Firestore que não foram publicadas inteiras, ou esta conta não estar na lista da viagem.' +
    '<p class="login-cod">' + esc((S.erroLista.code || "") + " " + String(S.erroLista.message || "").slice(0, 160)) + '</p><div class="btns" style="justify-content:center"><button id="sairBtn">Entrar com outra conta</button></div></div>';
  else if (!S.carregou) h += '<p class="status">Carregando…</p>';
  else if (!v.length) h += '<div class="empty"><h3>Nenhuma viagem com o seu e-mail</h3>Se alguém te convidou, peça para conferir se cadastrou ' + esc(S.user.email) + ' na viagem. Ou crie uma nova.</div>';
  h += '<div class="trips">' + v.map((x) => '<button class="trip" data-abrir="' + esc(x.id) + '"><div><b>' + esc(x.nome || "Viagem") + "</b><span>" +
    (x.inicio ? fdt(x.inicio) + " a " + fdtAno(x.fim) : "Sem datas") + "</span></div>" + I.chev.replace('class="chev"', 'class="chev" style="transform:rotate(-90deg)"') + "</button>").join("") + "</div>";
  if (S.carregou) h += '<div class="bar"><button class="up" id="novaViagem">' + I.plus + "Nova viagem</button></div>";
  $("app").innerHTML = h;
}
function telaViagem() {
  document.body.classList.remove("no-login");
  let h = '<header><div class="topline"><span class="eyebrow" id="hDates"></span><span style="display:inline-flex;gap:6px">' +
    (S.viagens.length > 1 ? '<button class="mini" id="voltarBtn">' + I.back + "Viagens</button>" : "") +
    '<button class="mini" id="cfgBtn">' + I.gear + "Viagem</button></span></div>" +
    '<h1 id="hName"></h1><span class="status" id="hStatus"></span>' +
    '<div class="ridge" aria-hidden="true"><svg viewBox="0 0 400 24" preserveAspectRatio="none"><path fill="currentColor" opacity=".2" d="M0 24 L0 17 L30 10 L52 15 L80 3 L104 13 L130 7 L158 17 L186 5 L205 11 L232 1 L262 14 L290 8 L318 16 L346 6 L372 12 L400 7 L400 24 Z"/></svg></div></header>' +
    '<nav class="tabs" aria-label="Seções">' + VIEWS.map((v) => '<button data-view="' + v[0] + '">' + v[1] + "</button>").join("") + "</nav>" +
    '<div class="bar">' +
    '<select id="fam" aria-label="Família"></select><button class="link" id="toggleAll">Abrir todos</button>' +
    '<span style="display:inline-flex;gap:6px;flex-wrap:wrap"><button class="up" id="addBtn">' + I.plus + 'Adicionar</button><button class="up" id="topDoc" title="Guardar PDF ou foto no banco de documentos">' + I.pdf + 'Guardar documento</button><button class="up" id="printBtn">' + I.print + "Imprimir</button></span></div>" +
    '<main id="out"></main>';
  $("app").innerHTML = h;
  render();
}

/* ---------- itens ---------- */
function itemHTML(it, extra) {
  const key = it.id + (extra ? "|" + extra.k : "");
  const meta = [];
  if (extra && extra.label) meta.push(extra.label);
  if ((it.tipo === "passeio" || it.tipo === "rest") && extra && extra.k === "sug") meta.push(it.data ? "No roteiro: " + fdt(it.data) : "Ainda sem dia");
  else if (it.tipo === "passeio" || it.tipo === "rest") { const c = itemCidade(it); if (c && !(extra && extra.label)) meta.push(c); }
  meta.push(it.familia && it.familia !== "Geral" ? it.familia : "Grupo todo");
  if (it.sugeridoPor) meta.push("sugestão de " + nomeDe(it.sugeridoPor));
  const hora = extra ? extra.hora : it.hora || "";
  const det = [];
  if (it.tipo === "hosp") { det.push(["Check-in", fdt(it.data) + (it.hora ? " · " + it.hora : "")]); det.push(["Check-out", fdt(it.dataFim) + (it.horaFim ? " · " + it.horaFim : "")]); }
  else if (it.tipo === "carro") { det.push(["Retirada", fdt(it.data) + (it.hora ? " · " + it.hora : "")]); det.push(["Devolução", fdt(it.dataFim) + (it.horaFim ? " · " + it.horaFim : "")]); }
  else { let q = fdt(it.data) || "Sem data"; if (it.hora) q += " · " + it.hora + (it.horaFim ? " → " + it.horaFim : ""); det.push(["Quando", q]); }
  if (it.local) det.push(["Local", esc(it.local)]);
  if (it.codigo) det.push(["Código", '<span class="mono">' + esc(it.codigo) + "</span>"]);
  if (it.valor) det.push(["Valor", '<span class="mono">' + esc(money(it.valor, it.moeda)) + "</span>"]);
  const st = (it.status === "confirmado" ? '<span class="pill ok">Confirmado</span>' : '<span class="pill pend">A confirmar</span>') +
    (it.pago ? '<span class="pill ok">Pago</span>' : it.valor ? '<span class="pill pend">A pagar</span>' : "");
  det.push(["Situação", st]);
  let btns = mapaBtns(it) + '<button data-edit="' + esc(it.id) + '">Editar</button>';
  if (it.link) btns += '<a target="_blank" rel="noopener" href="' + esc(it.link) + '">Abrir reserva</a>';
  if (it.codigo) btns += '<button data-copy="' + esc(it.codigo.split(" ")[0]) + '">Copiar código</button>';
  const sug = it.tipo === "passeio" || it.tipo === "rest";
  const curt = Array.isArray(it.curtidas) ? it.curtidas : [], eu = curt.indexOf(email()) >= 0;
  const side = sug && extra && extra.k === "sug"
    ? '<button type="button" class="like' + (eu ? " on" : "") + '" data-like="' + esc(it.id) + '" aria-pressed="' + eu + '" title="' + esc(curt.map(nomeDe).join(", ") || "Quero ir") + '">' + I.heart + (curt.length || "") + "</button>"
    : '<span class="hora">' + esc(hora) + "</span>";
  return '<details class="it t-' + esc(it.tipo) + '" data-k="' + esc(key) + '"' + (S.open[key] ? " open" : "") + ">" +
    '<summary><span class="ico">' + (I[it.tipo] || I.nota) + '</span><span class="imain"><div class="ititle">' + esc(it.titulo) + '</div><div class="imeta">' + esc(meta.join(" · ")) + "</div></span>" + side + "</summary>" +
    '<div class="idet"><dl>' + det.map((r) => "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>").join("") + "</dl>" +
    (it.obs ? '<div class="obs">' + esc(it.obs) + "</div>" : "") + '<div class="btns">' + btns + "</div></div></details>";
}
const PERIODOS = [["cafe", "Café da manhã"], ["manha", "Manhã"], ["almoco", "Almoço"], ["tarde", "Tarde"], ["jantar", "Jantar"], ["noite", "Noite"]];
const PER_IDX = {}; PERIODOS.forEach((p, i) => { PER_IDX[p[0]] = i; });
function periodoHora(h) {
  if (!/^\d{2}:\d{2}$/.test(h || "")) return "";
  const H = +h.slice(0, 2);
  return H < 12 ? "manha" : H < 15 ? "almoco" : H < 19 ? "tarde" : H < 22 ? "jantar" : "noite";
}
// Período de um card: o escolhido; senão pelo horário; senão restaurante no almoço e o resto de manhã.
function periodoDe(it) {
  if (PER_IDX[it.periodo] != null) return it.periodo;
  return periodoHora(it.hora) || (it.tipo === "rest" ? "almoco" : "manha");
}
const periodoEv = (e) => (movivel(e.it) ? periodoDe(e.it) : periodoHora(e.hora) || "manha");
function eventosDoDia(day, lista) {
  const ev = [], dorme = [];
  lista.forEach((it) => {
    const a = it.data, b = it.dataFim || it.data;
    if (it.tipo === "hosp") {
      if (a === day) ev.push({ it, k: "in", hora: it.hora || "", label: "Check-in" });
      if (b === day && b !== a) ev.push({ it, k: "out", hora: it.horaFim || "", label: "Check-out" });
      if (a <= day && day < b) dorme.push(it);
    } else if (it.tipo === "carro") {
      if (a === day) ev.push({ it, k: "ret", hora: it.hora || "", label: "Retirada" });
      if (b === day && b !== a) ev.push({ it, k: "dev", hora: it.horaFim || "", label: "Devolução" });
    } else if (a === day) ev.push({ it, k: "x", hora: it.hora || "", label: it.tipo === "voo" ? it.local || "" : "" });
  });
  ev.sort((x, y) => (PER_IDX[periodoEv(x)] - PER_IDX[periodoEv(y)]) || (x.hora || "99").localeCompare(y.hora || "99") || (x.it.ordem || 0) - (y.it.ordem || 0));
  return { ev, dorme };
}
function vazio() { return '<div class="empty"><h3>Nada lançado ainda</h3>Use Adicionar, ou Enviar PDF com a confirmação de um voo ou hotel.</div>'; }
function renderTempo(lista) {
  const com = lista.filter((i) => i.data);
  const ds = [S.info && S.info.inicio].concat(com.map((i) => i.data)).filter(Boolean).sort();
  const de = [S.info && S.info.fim].concat(com.map((i) => i.dataFim || i.data)).filter(Boolean).sort();
  if (!ds.length) return vazio();
  const d = pd(ds[0]), fim = pd(de[de.length - 1]), hoje = iso(new Date());
  let h = "", n = 1, guard = 0;
  while (d <= fim && guard++ < 120) {
    const day = iso(d), r = eventosDoDia(day, lista);
    let cid = r.dorme.length ? cidade(r.dorme[0]) : "";
    if (!cid) for (let i = r.ev.length - 1; i >= 0; i--) { const c = cidade(r.ev[i].it); if (c) { cid = c; break; } }
    const tipos = {}; r.ev.forEach((e) => { tipos[e.it.tipo] = (tipos[e.it.tipo] || 0) + 1; });
    const dots = ORDEM.filter((t) => tipos[t]).map((t) => '<span class="dot t-' + t + '">' + tipos[t] + " " + (tipos[t] > 1 ? PLUR[t] : CURTO[t]) + "</span>").join("");
    const key = "d" + day;
    h += '<details class="day' + (day === hoje ? " today" : "") + '" data-k="' + key + '"' + (S.open[key] ? " open" : "") + "><summary>" +
      '<div class="dnum"><div class="d">' + d.getDate() + '</div><div class="w">' + WD[d.getDay()] + "</div></div>" +
      '<div class="dsum"><div class="city">Dia ' + n + (cid ? " · " + esc(cid) : "") + '</div><div class="icons">' + (dots || '<span class="imeta">Nada marcado</span>') + "</div></div>" + I.chev + "</summary>" +
      '<div class="dbody">' + (r.ev.length ? r.ev.map((e, i) => {
        const pe = periodoEv(e), ant = i ? periodoEv(r.ev[i - 1]) : "";
        return (pe !== ant ? '<div class="per-h">' + PERIODOS[PER_IDX[pe]][1] + "</div>" : "") + itemHTML(e.it, e);
      }).join("") : '<div class="none">Dia livre por enquanto.</div>') +
      r.dorme.map((it) => '<div class="sleep">' + I.bed + "Dorme em: " + esc(it.titulo) + (it.familia && it.familia !== "Geral" ? " (" + esc(it.familia) + ")" : "") + "</div>").join("") +
      '<div class="dia-acoes"><button class="link" style="margin:0" data-addday="' + day + '">+ adicionar neste dia</button><button class="link" style="margin:0" data-videodia="' + day + '">' + I.video + 'Copiar o dia para o vídeo</button></div></div></details>';
    d.setDate(d.getDate() + 1); n++;
  }
  return h;
}
function renderTudo(lista) {
  const ia = '<div class="sughead"><p class="hint">Reservas de voo, hospedagem e carro.</p><button class="link" id="upBtn">Preencher uma reserva a partir de um PDF (IA)</button></div>';
  if (!lista.length) return ia + vazio();
  return ia + ORDEM.filter((t) => lista.some((i) => i.tipo === t)).map((t) => {
    const g = lista.filter((i) => i.tipo === t).sort((a, b) => ((a.data || "9") + (a.hora || "")).localeCompare((b.data || "9") + (b.hora || "")));
    return '<div class="group"><h2>' + NOME[t] + "</h2><span>" + g.length + '</span></div><div class="list">' +
      g.map((it) => itemHTML(it, { k: "tudo", hora: it.data ? fdt(it.data) + (it.dataFim && it.dataFim !== it.data ? " → " + fdt(it.dataFim) : "") : "", label: "" })).join("") + "</div>";
  }).join("");
}
function renderSug(tipo, lista) {
  const its = lista.filter((i) => i.tipo === tipo);
  const nome = tipo === "rest" ? "restaurante" : "passeio";
  let h = '<div class="sughead"><p class="hint">Sugestões de todo mundo, separadas por cidade. Toque no coração nos que você quer ir e leve para um dia na aba Planejar.</p>' +
    '<button class="up" data-sugerir="' + tipo + '">' + I.plus + "Sugerir " + nome + "</button></div>";
  if (!its.length) return h + '<div class="empty"><h3>Nenhum ' + nome + ' sugerido ainda</h3>Toque em Sugerir ' + nome + ' e escolha a cidade.</div>';
  const cids = cidadesViagem().slice();
  its.forEach((i) => { const c = itemCidade(i); if (c && cids.indexOf(c) < 0) cids.push(c); });
  cids.push("");
  cids.forEach((c) => {
    const g = its.filter((i) => (itemCidade(i) || "") === c)
      .sort((a, b) => ((b.curtidas || []).length - (a.curtidas || []).length) || String(a.titulo).localeCompare(String(b.titulo)));
    if (!g.length) return;
    h += '<div class="group"><h2>' + esc(c || "Sem cidade") + "</h2><span>" + g.length + '</span></div><div class="list">' +
      g.map((it) => itemHTML(it, { k: "sug", hora: "", label: "" })).join("") + "</div>";
  });
  return h;
}
const movivel = (it) => it.tipo === "passeio" || it.tipo === "rest" || it.tipo === "nota";
function kcard(it) {
  const c = itemCidade(it);
  return '<div class="kcard t-' + esc(it.tipo) + '" data-id="' + esc(it.id) + '"><span class="ico">' + (I[it.tipo] || I.nota) + '</span><span class="imain"><div class="ititle">' + esc(it.titulo) +
    '</div><div class="imeta">' + esc([it.hora, c].filter(Boolean).join(" · ")) + "</div></span>" +
    '<button type="button" class="kedit" data-edit="' + esc(it.id) + '" aria-label="Editar">…</button></div>';
}
function renderPlan(lista) {
  const inf = S.info || {};
  if (!inf.inicio || !inf.fim) return '<div class="empty"><h3>Defina as datas da viagem</h3>Em ⚙ Viagem, preencha a ida e a volta para aparecerem as colunas dos dias.</div>';
  const cids = cidadesViagem().slice(), fc = S.planCidade || "";
  lista.forEach((i) => { const c = itemCidade(i); if (c && cids.indexOf(c) < 0) cids.push(c); });
  const ideias = lista.filter((i) => movivel(i) && !i.data && (!fc || itemCidade(i) === fc))
    .sort((a, b) => ((b.curtidas || []).length - (a.curtidas || []).length) || String(a.titulo).localeCompare(String(b.titulo)));
  let h = '<p class="hint plan-hint">Segure um card e arraste para um dia. Para tirar do roteiro, arraste de volta para Ideias.</p><div class="kanban">';
  h += '<section class="kcol ideias"><header><b>Ideias</b><select id="planCidade" aria-label="Cidade"><option value="">Todas as cidades</option>' +
    cids.map((c) => "<option" + (c === fc ? " selected" : "") + ">" + esc(c) + "</option>").join("") + "</select></header>" +
    '<div class="klist" data-day="">' + ideias.map(kcard).join("") + "</div>" +
    (ideias.length ? "" : '<p class="kvazio">Nada aqui. Sugira em Passeios ou Restaurantes.</p>') + "</section>";
  const d = pd(inf.inicio), fim = pd(inf.fim);
  let n = 1, guard = 0;
  while (d <= fim && guard++ < 120) {
    const day = iso(d), r = eventosDoDia(day, lista);
    let cid = r.dorme.length ? itemCidade(r.dorme[0]) : "";
    if (!cid) for (let i = r.ev.length - 1; i >= 0; i--) { const c = itemCidade(r.ev[i].it); if (c) { cid = c; break; } }
    const fixos = r.ev.filter((e) => !movivel(e.it));
    const moveis = lista.filter((i) => movivel(i) && i.data === day);
    // Cada dia em períodos; dentro de cada um, voos/check-ins (fixos) e cards (arrastáveis) em ordem de horário.
    let slots = "";
    PERIODOS.forEach(([pk, pn]) => {
      const linhas = fixos.filter((e) => periodoEv(e) === pk).map((e) => ({ hora: e.hora || "", ordem: 0, html: '<div class="kfixo t-' + esc(e.it.tipo) + '"><span class="ico">' + (I[e.it.tipo] || I.nota) + "</span><span>" + esc((e.hora ? e.hora + " " : "") + (e.label && e.it.tipo !== "voo" ? e.label + ": " : "") + e.it.titulo) + "</span></div>" }))
        .concat(moveis.filter((it) => periodoDe(it) === pk).map((it) => ({ hora: it.hora || "", ordem: it.ordem || 0, html: kcard(it) })))
        .sort((a, b) => (a.hora || "99").localeCompare(b.hora || "99") || a.ordem - b.ordem);
      const chave = day + "|" + pk;
      slots += '<div class="kslot"><div class="kslot-h"><span>' + pn + '</span><button type="button" class="knota" data-nota="' + chave + '">+ nota</button></div>' +
        '<div class="klist" data-day="' + day + '" data-periodo="' + pk + '">' + linhas.map((l) => l.html).join("") + "</div>" +
        (S.notaAberta === chave ? '<input class="nota-in" id="notaIn" data-chave="' + chave + '" placeholder="Ex.: Café da manhã na casa" maxlength="120">' : "") + "</div>";
    });
    h += '<section class="kcol"><header><b>Dia ' + n + " · " + WD[d.getDay()] + " " + d.getDate() + "</b><span>" + esc(cid) + "</span></header>" + slots +
      (r.dorme.length ? '<div class="sleep">' + I.bed + "Dorme em: " + esc(r.dorme.map((x) => x.titulo).join(" / ")) + "</div>" : "") + "</section>";
    d.setDate(d.getDate() + 1); n++;
  }
  return h + "</div>";
}
let sortableLib = null;
function carregarSortable() {
  if (sortableLib) return sortableLib;
  sortableLib = new Promise((ok, err) => {
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/Sortable.min.js";
    sc.onload = () => ok(window.Sortable); sc.onerror = () => { sortableLib = null; err(new Error("sortable")); };
    document.head.appendChild(sc);
  });
  return sortableLib;
}
function ligarPlan() {
  carregarSortable().then((Sortable) => {
    document.querySelectorAll(".klist").forEach((el) => {
      Sortable.create(el, {
        group: "plan", draggable: ".kcard", animation: 150, delay: 180, delayOnTouchOnly: true, forceFallback: true, fallbackTolerance: 4, filter: ".kedit", preventOnFilter: false,
        ghostClass: "kghost", chosenClass: "kchosen", scrollSensitivity: 90, scrollSpeed: 14, bubbleScroll: true,
        onStart: () => { S.arrastando = true; },
        onEnd: (ev) => { S.arrastando = false; moverCard(ev); }
      });
    });
  }).catch(() => toast("Não carregou o arrastar. Verifique a internet e recarregue."));
}
async function moverCard(ev) {
  const destino = ev.to, dia = destino.dataset.day || "", per = dia ? destino.dataset.periodo || "" : "";
  const ids = Array.from(destino.querySelectorAll(".kcard")).map((x) => x.dataset.id);
  const movido = ev.item.dataset.id;
  if (ev.from === ev.to && ev.oldIndex === ev.newIndex) return render();
  try {
    const batch = writeBatch(db);
    ids.forEach((id, i) => {
      const it = S.itens.find((x) => x.id === id); if (!it) return;
      const mud = { ordem: (i + 1) * 10, atualizadoPor: email(), atualizadoEm: serverTimestamp() };
      if (id === movido) {
        // Mudou de período: o horário antigo deixa de valer.
        if (!dia || per !== periodoDe(it) || it.data !== dia) { if (!dia || per !== periodoDe(it)) mud.hora = ""; }
        mud.data = dia; mud.periodo = per;
        if (it.dataFim && it.dataFim !== it.data) mud.dataFim = "";
      }
      batch.update(doc(itensRef(), id), mud);
      Object.assign(it, mud.hora === "" ? { hora: "" } : {}, { ordem: mud.ordem }, id === movido ? { data: dia, periodo: per } : {});
    });
    await batch.commit();
    toast(dia ? "Levado para " + fdt(dia) + " · " + PERIODOS[PER_IDX[per] || 0][1] : "Voltou para Ideias");
  } catch (e) { console.error(e); toast(erroTexto(e)); }
  render();
}
function header() {
  const inf = S.info || {};
  $("hName").textContent = inf.nome || "Viagem";
  $("hDates").textContent = inf.inicio ? fdt(inf.inicio) + " a " + fdtAno(inf.fim) : "Defina as datas em Viagem";
  const hoje = new Date(new Date().toDateString());
  let st = "";
  const dias = inf.inicio ? Math.ceil((pd(inf.inicio) - hoje) / 864e5) : null;
  if (dias != null && dias > 0) st = "Faltam <b>" + dias + " dias</b> · ";
  else if (dias != null && inf.fim && pd(inf.fim) >= hoje) st = "<b>Em viagem</b> · ";
  const c = {}; S.itens.forEach((i) => { c[i.tipo] = (c[i.tipo] || 0) + 1; });
  st += ORDEM.filter((t) => c[t]).map((t) => c[t] + " " + (c[t] > 1 ? PLUR[t] : CURTO[t])).join(" · ") || "nada lançado";
  $("hStatus").innerHTML = st;
  const sel = $("fam");
  const meu = minhaFamilia();
  if (S.fam && familias().indexOf(S.fam) < 0) S.fam = ""; // família renomeada: volta para "todos"
  if (document.activeElement !== sel) sel.innerHTML = '<option value="">Reservas de todos</option>' + familias().map((f) => '<option value="' + esc(f) + '"' + (f === S.fam ? " selected" : "") + ">" + esc(f) + (f === meu ? " (vocês)" : "") + "</option>").join("");
}
function render() {
  if (!$("out")) return;
  header();
  if (S.arrastando) return;
  if (S.notaAberta && document.activeElement && document.activeElement.id === "notaIn") return; // não apagar o que está sendo digitado
  if (!VIEWS.some((v) => v[0] === S.view)) S.view = "tempo";
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === S.view)));
  $("toggleAll").hidden = S.view === "plan" || S.view === "docs";
  const lista = S.itens.filter(okFam);
  const out = $("out");
  // Guarda a rolagem do quadro (para os lados e dentro de cada coluna) para não voltar ao primeiro dia ao redesenhar.
  const kbAntes = out.querySelector(".kanban");
  const rol = kbAntes ? { x: kbAntes.scrollLeft, cols: Array.from(kbAntes.querySelectorAll(".kcol")).map((c) => c.scrollTop), y: window.scrollY } : null;
  out.className = "v-" + S.view + (S.view === "plan" ? " plan-out" : "");
  out.innerHTML = S.view === "tempo" ? renderTempo(lista) : S.view === "passeios" ? renderSug("passeio", lista)
    : S.view === "rest" ? renderSug("rest", lista) : S.view === "plan" ? renderPlan(lista) : S.view === "docs" ? renderDocs()
    : renderTudo(lista.filter((i) => ["voo", "hosp", "carro"].indexOf(i.tipo) >= 0 || i.codigo));
  if (S.view === "plan") {
    const kb = out.querySelector(".kanban");
    if (kb && rol) {
      kb.scrollLeft = rol.x;
      kb.querySelectorAll(".kcol").forEach((c, i) => { if (rol.cols[i]) c.scrollTop = rol.cols[i]; });
      window.scrollTo(0, rol.y);
    }
    ligarPlan();
  }
  syncToggle();
}
function syncToggle() {
  const all = document.querySelectorAll(S.view === "tempo" ? ".day" : ".it");
  let fechado = false; all.forEach((e) => { if (!e.open) fechado = true; });
  if ($("toggleAll")) $("toggleAll").textContent = fechado ? "Abrir todos" : "Fechar todos";
}

/* ---------- dados ---------- */
function ouvirViagens() {
  if (unsubViagens) unsubViagens();
  S.carregou = false; S.erroLista = null;
  unsubViagens = onSnapshot(query(collection(db, "viagens"), where("membros", "array-contains", email())), (q) => {
    S.viagens = q.docs.map((d) => Object.assign({ id: d.id }, d.data()));
    S.carregou = true;
    const pedida = decodeURIComponent(location.hash.slice(1));
    if (S.vid && !S.viagens.some((v) => v.id === S.vid)) fecharViagem();
    if (!S.vid) {
      if (pedida && S.viagens.some((v) => v.id === pedida)) return abrirViagem(pedida);
      if (S.viagens.length === 1 && !S.saiuDaViagem) return abrirViagem(S.viagens[0].id);
      return telaLista();
    }
    S.info = S.viagens.find((v) => v.id === S.vid) || S.info;
    render();
  }, (e) => {
    console.error(e); S.carregou = true; S.erroLista = e; telaLista();
  });
}
function abrirViagem(id) {
  S.vid = id; S.info = S.viagens.find((v) => v.id === id) || null; S.itens = []; S.fam = ""; S.open = {};
  let salvo = null; try { salvo = localStorage.getItem("v-fam-" + id); } catch (e) {}
  S.fam = salvo !== null ? salvo : ""; // abre com as reservas de todos; a escolha de cada pessoa fica lembrada
  if (location.hash.slice(1) !== id) history.replaceState(null, "", "#" + encodeURIComponent(id));
  if (unsubItens) unsubItens();
  telaViagem();
  if (unsubDocs) unsubDocs(); S.docs = [];
  unsubDocs = onSnapshot(collection(db, "viagens", id, "docs"), (q) => {
    S.docs = q.docs.map((d) => Object.assign({}, d.data(), { id: d.id })).filter((d) => d.pronto);
    if (S.view === "docs") render();
  }, (e) => { console.error(e); S.docsErro = e; if (S.view === "docs") render(); });
  unsubItens = onSnapshot(collection(db, "viagens", id, "itens"), (q) => {
    S.itens = q.docs.map((d) => Object.assign({}, d.data(), { id: d.id })); render();
  }, (e) => { console.error(e); toast(erroTexto(e)); });
}
function fecharViagem() {
  if (unsubItens) unsubItens(); unsubItens = null; if (unsubDocs) unsubDocs(); unsubDocs = null; S.vid = null; S.info = null; S.itens = []; S.saiuDaViagem = true;
  history.replaceState(null, "", location.pathname); telaLista();
}
const itensRef = () => collection(db, "viagens", S.vid, "itens");
const limpaItem = (it) => { const o = {}; for (const k in it) if (k !== "id" && it[k] !== undefined) o[k] = it[k]; o.atualizadoPor = email(); o.atualizadoEm = serverTimestamp(); return o; };

/* ---------- formulário de item ---------- */
let ED = null;
const fld = (id, label, html, full) => '<label class="f' + (full ? " full" : "") + '" for="' + id + '">' + label + html + "</label>";
function drawEd() {
  const it = ED.it, t = it.tipo;
  const L = { voo: ["Partida", "Chegada"], hosp: ["Check-in", "Check-out"], carro: ["Retirada", "Devolução"] }[t] || ["Data", "Termina em"];
  let h = '<div class="overlay" data-close="1"><div class="sheet" role="dialog" aria-modal="true"><h2>' + (ED.novo ? "Adicionar" : "Editar") + '</h2><form id="edForm" class="fgrid">';
  h += fld("eTipo", "Tipo", '<select id="eTipo" name="tipo">' + ORDEM.map((k) => '<option value="' + k + '"' + (k === t ? " selected" : "") + ">" + TNOME[k] + "</option>").join("") + "</select>");
  h += fld("eFam", "De quem", '<select id="eFam" name="familia"><option value="Geral">Grupo todo</option>' + familias().map((f) => "<option" + (f === it.familia ? " selected" : "") + ">" + esc(f) + "</option>").join("") + "</select>");
  h += fld("eTit", "Nome", '<input id="eTit" name="titulo" required value="' + esc(it.titulo) + '">', 1);
  h += fld("eData", L[0], '<input type="date" id="eData" name="data" value="' + esc(it.data) + '">');
  if (t !== "voo" && t !== "hosp" && t !== "carro") h += fld("ePer", "Período do dia", '<select id="ePer" name="periodo"><option value="">Pelo horário</option>' + PERIODOS.map((pp) => '<option value="' + pp[0] + '"' + (it.periodo === pp[0] ? " selected" : "") + ">" + pp[1] + "</option>").join("") + "</select>", 1);
  h += fld("eHora", "Horário", '<input type="time" id="eHora" name="hora" value="' + esc(it.hora) + '">');
  h += fld("eFim", L[1], '<input type="date" id="eFim" name="dataFim" value="' + esc(it.dataFim) + '">');
  h += fld("eHoraFim", "Horário", '<input type="time" id="eHoraFim" name="horaFim" value="' + esc(it.horaFim) + '">');
  const cids = cidadesViagem(), cAtual = it.cidade || (ED.novo ? "" : cidade(it));
  const todasCid = cids.slice(); S.itens.forEach((x) => { const c = itemCidade(x); if (c && todasCid.indexOf(c) < 0) todasCid.push(c); });
  h += fld("eCid", "Cidade (escolha ou digite uma nova)", '<input id="eCid" name="cidade" list="listaCid" autocomplete="off" placeholder="Ex.: Frutillar" value="' + esc(cAtual) + '"><datalist id="listaCid">' +
    todasCid.map((c) => '<option value="' + esc(c) + '">').join("") + "</datalist>", 1);
  h += fld("eLocal", t === "voo" ? "Trecho (ex.: BSB → SCL)" : "Endereço · telefone", '<input id="eLocal" name="local" value="' + esc(it.local) + '">', 1);
  h += fld("eCod", "Código da reserva", '<input id="eCod" name="codigo" value="' + esc(it.codigo) + '">', 1);
  h += fld("eVal", "Valor", '<input type="number" step="0.01" inputmode="decimal" id="eVal" name="valor" value="' + esc(it.valor || "") + '">');
  h += fld("eMoeda", "Moeda", '<select id="eMoeda" name="moeda">' + ["BRL", "CLP", "USD"].map((m) => '<option value="' + m + '"' + ((it.moeda || "BRL") === m ? " selected" : "") + ">" + { BRL: "Real (R$)", CLP: "Peso chileno", USD: "Dólar (US$)" }[m] + "</option>").join("") + "</select>");
  h += '<label class="chk full" for="eConf"><input type="checkbox" id="eConf" name="conf"' + (it.status === "confirmado" ? " checked" : "") + "> Confirmado</label>";
  h += '<label class="chk full" for="ePago"><input type="checkbox" id="ePago" name="pago"' + (it.pago ? " checked" : "") + "> Já foi pago</label>";
  if (t !== "voo") h += fld("eMapa", "Link do Google Maps (opcional)", '<input type="url" id="eMapa" name="mapa" placeholder="Cole aqui o link de Compartilhar do Maps" value="' + esc(it.mapa) + '">', 1);
  h += fld("eLink", "Link da reserva", '<input type="url" id="eLink" name="link" placeholder="https://" value="' + esc(it.link) + '">', 1);
  h += fld("eObs", "Observações", '<textarea id="eObs" name="obs">' + esc(it.obs) + "</textarea>", 1);
  if (ED.del) h += '<div class="msg full">Excluir "' + esc(it.titulo || "este item") + '" para todo mundo?<div class="acts" style="margin-top:8px"><div class="r"><button type="button" class="btn ghost" id="eDelNao">Cancelar</button><button type="button" class="btn" id="eDelSim">Excluir</button></div></div></div>';
  if (ED.err) h += '<div class="msg full">' + esc(ED.err) + "</div>";
  h += '<div class="acts full">' + (ED.novo ? "" : '<button type="button" class="btn danger" id="eDel"' + (ED.busy ? " disabled" : "") + ">Excluir</button>") +
    '<div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button><button type="submit" class="btn"' + (ED.busy ? " disabled" : "") + ">" + (ED.busy ? "Salvando…" : "Salvar") + "</button></div></div></form></div></div>";
  $("sheetRoot").innerHTML = h;
}
function readEd() {
  const f = $("edForm"); if (!f) return; const it = ED.it;
  ["tipo", "familia", "titulo", "data", "hora", "dataFim", "horaFim", "local", "codigo", "moeda", "link", "obs", "cidade", "mapa", "periodo"].forEach((k) => { if (f.elements[k]) it[k] = f.elements[k].value.trim(); });
  it.valor = +f.elements.valor.value || 0; it.status = f.elements.conf.checked ? "confirmado" : "pendente"; it.pago = f.elements.pago.checked;
}
function abrirEd(id, dia, tipo) {
  const old = S.itens.find((x) => x.id === id);
  const it = old ? Object.assign({}, old) : { tipo: tipo || "passeio", sugeridoPor: email(), cidade: "", mapa: "", titulo: "", data: dia || "", hora: "", dataFim: "", horaFim: "", local: "", codigo: "", valor: 0, moeda: "CLP", status: "pendente", pago: false, link: "", obs: "", familia: "Geral" };
  ED = { it, novo: !old, busy: false, err: "", del: false }; drawEd();
}
function fecharSheet() { if (DOC && DOC.url) URL.revokeObjectURL(DOC.url); ED = null; UP = null; CFG = null; DOC = null; PR = null; $("sheetRoot").innerHTML = ""; }

/* ---------- envio de PDF (Gemini) ---------- */
let UP = null;
function drawUp() {
  const b = UP;
  let h = '<div class="overlay" data-close="1"><div class="sheet" role="dialog" aria-modal="true"><h2>Enviar confirmação</h2>';
  if (!b.props) {
    h += '<div class="pick"><b>Escolher PDF ou print</b>E-mail da companhia aérea, reserva do Booking ou Airbnb, voucher de passeio.<input type="file" id="upFile" multiple accept="application/pdf,image/jpeg,image/png,image/webp"' + (b.busy ? " disabled" : "") + "></div>";
    if (b.files.length) h += '<div class="files">' + b.files.map((f, i) => "<span>" + esc(f.name) + (b.busy ? "" : '<button type="button" data-rm="' + i + '">Tirar</button>') + "</span>").join("") + "</div>";
    h += '<label class="f" for="upNota">Algo a acrescentar? (opcional)<textarea id="upNota" placeholder="Ex.: essa reserva é só do Rodrigo e da Carol"' + (b.busy ? " disabled" : "") + ">" + esc(b.nota) + "</textarea></label>";
    h += '<label class="chk" for="upGuardar"><input type="checkbox" id="upGuardar"' + (b.guardar ? " checked" : "") + (b.busy ? " disabled" : "") + "> Guardar também o arquivo em Documentos (para abrir ou imprimir na viagem)</label>";
    if (b.err) h += '<div class="msg">' + esc(b.err) + (b.errTec ? '<div class="hint" style="margin-top:6px;overflow-wrap:anywhere">Detalhe técnico: ' + esc(b.errTec) + "</div>" : "") +
      (b.files.length ? '<div class="acts" style="margin-top:8px"><div class="r"><button type="button" class="btn ghost" id="upSoGuardar">Só guardar em Documentos</button></div></div>' : "") + "</div>";
    h += '<div class="acts"><span class="hint">' + (b.busy ? "Lendo a confirmação, pode levar até um minuto…" : "Nada entra na viagem antes de você conferir.") + '</span><div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button><button type="button" class="btn" id="upGo"' + (b.busy || !b.files.length ? " disabled" : "") + ">" + (b.busy ? "Lendo…" : "Ler confirmação") + "</button></div></div>";
  } else {
    const n = b.sel.filter(Boolean).length;
    h += '<p class="hint">Encontrei ' + b.props.length + " item(ns). Desmarque o que não quiser salvar.</p>";
    b.props.forEach((p, i) => {
      const it = p.it, meta = [];
      meta.push(it.dataFim && it.dataFim !== it.data ? fdt(it.data) + " → " + fdt(it.dataFim) : fdt(it.data) || "Sem data");
      if (it.hora) meta.push(it.hora); if (it.local) meta.push(it.local); if (it.codigo) meta.push("Cód. " + it.codigo); if (it.valor) meta.push(money(it.valor, it.moeda));
      meta.push(it.familia === "Geral" ? "Grupo todo" : it.familia);
      h += '<label class="prop t-' + esc(it.tipo) + (b.sel[i] ? "" : " off") + '" for="pp' + i + '"><input type="checkbox" id="pp' + i + '" data-pi="' + i + '"' + (b.sel[i] ? " checked" : "") + '><span class="ico">' + (I[it.tipo] || I.nota) + '</span><span class="imain">' +
        (p.substitui ? '<span class="tagupd">Atualiza: ' + esc(p.substitui.titulo) + "</span>" : '<span class="tagnew">Novo</span>') +
        '<div class="ititle">' + esc(it.titulo) + '</div><div class="imeta">' + esc(meta.join(" · ")) + "</div>" + (it.obs ? '<div class="imeta">' + esc(it.obs) + "</div>" : "") + "</span></label>";
    });
    if (b.err) h += '<div class="msg">' + esc(b.err) + "</div>";
    if (b.guardar) h += '<p class="hint">' + (b.busy && b.fase ? esc(b.fase) : "O arquivo também vai para Documentos.") + "</p>";
    h += '<div class="acts"><button type="button" class="btn ghost" id="upBack"' + (b.busy ? " disabled" : "") + '>Voltar</button><div class="r"><button type="button" class="btn" id="upSave"' + (n && !b.busy ? "" : " disabled") + ">" + (b.busy ? "Salvando…" : "Salvar " + n) + "</button></div></div>";
  }
  $("sheetRoot").innerHTML = h + "</div></div>";
}
const lerNota = () => { const t = $("upNota"); if (t && UP) UP.nota = t.value; };
const limpa = (v) => (typeof v === "string" ? v.trim() : "");
function paraBase64(file) {
  return new Promise((ok, err) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = err; r.readAsDataURL(file); });
}
async function organizar() {
  lerNota(); const b = UP; b.busy = true; b.err = ""; b.errTec = ""; drawUp();
  try {
    if (b.files.some((f) => f.size > 18 * 1024 * 1024)) throw { code: "grande" };
    const partes = [];
    for (const f of b.files) {
      const tipo = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "");
      if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(tipo)) throw { code: "tipo" };
      partes.push({ inlineData: { mimeType: tipo, data: await paraBase64(f) } });
    }
    const inf = S.info || {};
    const exist = S.itens.map((x) => JSON.stringify({ id: x.id, tipo: x.tipo, titulo: x.titulo, data: x.data, codigo: x.codigo || "", familia: x.familia || "" })).join("\n");
    const prompt = "Você organiza uma viagem em grupo (" + (inf.nome || "") + ", " + (inf.inicio || "") + " a " + (inf.fim || "") + "). Leia os arquivos anexos. Eles podem ser confirmações de reserva (voo, hotel, carro, passeio) ou listas de sugestões de passeios e restaurantes. Extraia cada reserva ou cada lugar sugerido como um item. Numa lista de sugestões, cada lugar é um item sem data (data vazia), com a cidade preenchida, tipo rest para restaurantes, cafés, mercados e compras, e tipo passeio para atrações e atividades; status confirmado = false.\n" +
      "Tipos: voo (cada trecho é um item), hosp (hospedagem), carro (aluguel), passeio, rest (restaurante), nota (outro).\n" +
      'Responda só com JSON: {"itens":[{"substitui":"id de um item existente que esta confirmação atualiza, ou vazio","tipo":"","titulo":"curto em português, ex.: LATAM LA8108 Brasília → Santiago","data":"AAAA-MM-DD","hora":"HH:MM","dataFim":"AAAA-MM-DD","horaFim":"HH:MM","local":"","codigo":"","valor":0,"moeda":"BRL|CLP|USD","confirmado":true,"pago":false,"link":"","obs":"","familia":"Geral","cidade":""}]}\n' +
      "Regras: data/hora = partida do voo, check-in, retirada do carro ou horário do passeio; dataFim/horaFim = chegada, check-out ou devolução. local = aeroportos (ex.: BSB → SCL) ou endereço · telefone. codigo = localizador ou nº da reserva, com o PIN se houver (ex.: 1234567 (PIN 1234)). valor = total na moeda original, número sem separador de milhar. obs = detalhes úteis e curtos: quartos, passageiros, forma de pagamento, política de cancelamento, quem reservou. familia = Geral se for do grupo todo; senão um destes: " + familias().join(", ") + ". cidade = uma destas, se der para saber: " + cidadesViagem().join(", ") + ". Use substitui quando o código de reserva ou o mesmo voo/hotel já existir na lista. Nunca invente horários, valores ou códigos: deixe vazio ou 0.\n" +
      "ITENS QUE JÁ EXISTEM:\n" + (exist || "(nenhum)") + "\n\n" + (b.nota.trim() ? "OBSERVAÇÃO DE QUEM ENVIOU: " + b.nota.trim() + "\n" : "");
    const res = await gerarGemini([prompt].concat(partes));
    let r; try { r = JSON.parse(res.response.text()); } catch (e) { throw { code: "json" }; }
    const arr = r && Array.isArray(r.itens) ? r.itens : [];
    const byId = {}; S.itens.forEach((x) => { byId[x.id] = x; });
    const fams = familias();
    const props = arr.filter((x) => x && ORDEM.indexOf(x.tipo) >= 0).map((x) => {
      const old = byId[limpa(x.substitui)] || null, it = old ? Object.assign({}, old) : {};
      const put = (k, v) => { if (v !== "" && v != null) it[k] = v; else if (!(k in it)) it[k] = ""; };
      it.tipo = x.tipo; put("titulo", limpa(x.titulo));
      ["data", "dataFim"].forEach((k) => { const v = limpa(x[k]); put(k, /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ""); });
      ["hora", "horaFim"].forEach((k) => { const v = limpa(x[k]); put(k, /^\d{2}:\d{2}$/.test(v) ? v : ""); });
      put("local", limpa(x.local)); put("codigo", limpa(x.codigo)); put("obs", limpa(x.obs));
      put("link", /^https?:\/\//.test(limpa(x.link)) ? limpa(x.link) : "");
      if (+x.valor > 0) { it.valor = +x.valor; it.moeda = ["BRL", "CLP", "USD"].indexOf(x.moeda) >= 0 ? x.moeda : "BRL"; }
      else if (!("valor" in it)) { it.valor = 0; it.moeda = "BRL"; }
      it.status = old ? old.status || "confirmado" : x.confirmado === false ? "pendente" : "confirmado";
      it.pago = !!(x.pago || (old && old.pago));
      const fam = limpa(x.familia); it.familia = fams.indexOf(fam) >= 0 ? fam : old ? old.familia : "Geral";
      const cx = limpa(x.cidade); if (cx) it.cidade = cx;
      if (!old) { it.id = novoId(it); it.sugeridoPor = email(); }
      return { it, substitui: old };
    });
    if (!UP) return;
    b.busy = false;
    if (!props.length) { b.err = "Não encontrei reservas nesse arquivo. Confira se é a confirmação completa."; drawUp(); return; }
    b.props = props; b.sel = props.map(() => true); drawUp();
  } catch (e) {
    console.error(e); if (!UP) return; b.busy = false;
    const c = (e && e.code) || "", m = String(e && e.message || "");
    b.err = c === "grande" ? "Arquivo grande demais. Envie só as páginas da confirmação."
      : c === "tipo" ? "Use PDF, JPG ou PNG."
      : c === "json" ? "A resposta veio incompleta. Tente com um arquivo por vez."
      : /quota|429|exhausted/i.test(m) ? "O limite gratuito do Gemini acabou por agora. Tente de novo mais tarde."
      : /app.?check|appcheck/i.test(m + c) ? "O Firebase recusou o pedido por causa do App Check (proteção extra do Gemini). É preciso desligar a exigência ou configurar a chave."
      : /api-not-enabled|not been used|has not been enabled|disabled/i.test(m) ? "A leitura de PDF ainda não foi ligada no Firebase (Firebase AI Logic)."
      : /not found|is not supported|404/i.test(m) ? "O modelo do Gemini configurado não foi encontrado."
      : "Não deu para ler agora. Tente de novo em instantes.";
    b.errTec = (c ? c + ": " : "") + m.slice(0, 300);
    drawUp();
  }
}
async function salvarUp() {
  const b = UP; b.busy = true; b.err = ""; drawUp();
  try {
    const batch = writeBatch(db); let n = 0;
    const escolhidos = b.props.filter((p, i) => b.sel[i]);
    escolhidos.forEach((p) => { batch.set(doc(itensRef(), p.it.id), limpaItem(p.it)); n++; });
    await batch.commit();
    let nd = 0;
    if (b.guardar) {
      const fs = escolhidos.map((p) => p.it.familia).filter((f) => f && f !== "Geral");
      const fam = fs.length && fs.every((f) => f === fs[0]) ? fs[0] : escolhidos.length && escolhidos.every((p) => p.it.familia === "Geral") ? "Geral" : minhaFamilia() || "Geral";
      for (const f of b.files) {
        b.fase = "Guardando " + f.name + " em Documentos…"; drawUp();
        await enviarArquivo(f, { nome: escolhidos.length === 1 ? escolhidos[0].it.titulo : f.name.replace(/\.[^.]+$/, ""), categoria: catDoc(escolhidos[0] && escolhidos[0].it.tipo), familia: fam });
        nd++;
      }
    }
    fecharSheet(); toast(n + " item(ns) salvos na viagem" + (nd ? " e " + nd + " arquivo(s) em Documentos" : ""));
  } catch (e) { console.error(e); if (!UP) return; b.busy = false; b.err = erroTexto(e); drawUp(); }
}

/* ---------- configurações da viagem / nova viagem ---------- */
let CFG = null;
function drawCfg() {
  const v = CFG.v, nova = CFG.nova;
  let h = '<div class="overlay" data-close="1"><div class="sheet" role="dialog" aria-modal="true"><h2>' + (nova ? "Nova viagem" : "Viagem") + '</h2><form id="cfgForm" class="fgrid">';
  h += fld("cNome", "Nome", '<input id="cNome" name="nome" required value="' + esc(v.nome) + '">', 1);
  h += fld("cIni", "Ida", '<input type="date" id="cIni" name="inicio" value="' + esc(v.inicio) + '">');
  h += fld("cFim", "Volta", '<input type="date" id="cFim" name="fim" value="' + esc(v.fim) + '">');
  h += fld("cFam", "Famílias ou casais (separados por vírgula)", '<input id="cFam" name="familias" placeholder="Ex.: Thiago e Luana, Rodrigo e Carol" value="' + esc(v.familias) + '">', 1);
  h += fld("cCid", "Cidades, na ordem do roteiro (separadas por vírgula)", '<input id="cCid" name="cidades" placeholder="Ex.: Santiago, Pucón, Puerto Varas" value="' + esc(v.cidades || (nova ? "" : cidadesViagem().join(", "))) + '">', 1);
  h += fld("cPais", "País (ajuda o mapa a achar os lugares)", '<input id="cPais" name="pais" placeholder="Ex.: Chile" value="' + esc(v.pais) + '">', 1);
  h += fld("cViaj", "Quem vai", '<input id="cViaj" name="viajantes" value="' + esc(v.viajantes) + '">', 1);
  const famsCfg = String(v.familias || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!CFG.pessoas) { const mf = v.membrosFamilia || {}; CFG.pessoas = (v.membros || [email()]).map((e) => ({ email: e, familia: mf[e] || "" })); }
  h += '<div class="sec full">Quem pode ver e editar</div><div class="pessoas full">' + CFG.pessoas.map((pp, i) =>
    '<div class="pessoa"><input type="email" name="pEmail" aria-label="E-mail Google" placeholder="email@gmail.com" value="' + esc(pp.email) + '"' + (pp.email === email() ? " readonly" : "") + ">" +
    '<select name="pFam" aria-label="Casal"><option value="">Casal…</option>' + famsCfg.map((f) => "<option" + (f === pp.familia ? " selected" : "") + ">" + esc(f) + "</option>").join("") + "</select>" +
    (pp.email === email() ? '<span class="pvoce">você</span>' : '<button type="button" class="prm" data-prm="' + i + '" aria-label="Tirar">×</button>') + "</div>").join("") + "</div>" +
    '<button type="button" class="up full" id="addPessoa" style="justify-self:start">' + I.plus + "Adicionar pessoa</button>" +
    '<p class="hint full">Use o e-mail da conta Google de cada um. Quem não estiver aqui não abre a viagem, nem com o link.</p>';
  if (!nova) {
    h += '<div class="sec full">Importar dados</div><div class="pick full"><b>Escolher arquivo .json</b>Arquivo de importação com itens da viagem (por exemplo, o que veio do Claude).<input type="file" id="cImp" accept="application/json,.json"></div>';
    if (CFG.imp) h += '<p class="hint full">' + esc(CFG.imp) + "</p>";
  }
  if (CFG.err) h += '<div class="msg full">' + esc(CFG.err) + "</div>";
  h += '<div class="acts full">' + (nova ? "" : '<button type="button" class="btn ghost" id="sairBtn2">Sair da conta</button>') +
    '<div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button><button type="submit" class="btn"' + (CFG.busy ? " disabled" : "") + ">" + (CFG.busy ? "Salvando…" : nova ? "Criar" : "Salvar") + "</button></div></div></form></div></div>";
  $("sheetRoot").innerHTML = h;
}
function readCfg() {
  const f = $("cfgForm"); const v = CFG.v;
  ["nome", "inicio", "fim", "familias", "viajantes", "cidades", "pais"].forEach((k) => { v[k] = f.elements[k].value.trim(); });
  const es = Array.from(f.querySelectorAll('[name="pEmail"]')), fs = Array.from(f.querySelectorAll('[name="pFam"]'));
  CFG.pessoas = es.map((el, i) => ({ email: el.value.trim().toLowerCase(), familia: fs[i] ? fs[i].value : "" }));
  const ok = CFG.pessoas.filter((pp) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pp.email));
  if (!ok.some((pp) => pp.email === email())) ok.unshift({ email: email(), familia: "" });
  const mf = {}; ok.forEach((pp) => { if (pp.familia) mf[pp.email] = pp.familia; });
  v.membros = Array.from(new Set(ok.map((pp) => pp.email)));
  v.membrosFamilia = mf;
}
async function salvarCfg() {
  readCfg(); const v = CFG.v;
  if (!v.nome) { CFG.err = "Dê um nome à viagem."; drawCfg(); return; }
  if (v.inicio && v.fim && v.fim < v.inicio) { CFG.err = "A volta está antes da ida."; drawCfg(); return; }
  CFG.busy = true; CFG.err = ""; drawCfg();
  const dados = { nome: v.nome, inicio: v.inicio, fim: v.fim, familias: v.familias, viajantes: v.viajantes, cidades: v.cidades || "", pais: v.pais || "", membros: v.membros, membrosFamilia: v.membrosFamilia || {} };
  try {
    if (CFG.nova) {
      const ref = await addDoc(collection(db, "viagens"), Object.assign(dados, { dono: email(), criadoEm: serverTimestamp() }));
      fecharSheet(); S.saiuDaViagem = false; toast("Viagem criada"); setTimeout(() => abrirViagem(ref.id), 300);
    } else { await updateDoc(doc(db, "viagens", S.vid), dados); fecharSheet(); toast("Viagem salva"); }
  } catch (e) { console.error(e); if (!CFG) return; CFG.busy = false; CFG.err = erroTexto(e); drawCfg(); }
}
async function importar(file) {
  try {
    const d = JSON.parse(await file.text());
    const itens = Array.isArray(d) ? d : d.itens || [];
    if (!itens.length) throw new Error("vazio");
    const info = d.info || {};
    if (CFG) {
      readCfg();
      ["nome", "inicio", "fim", "familias", "viajantes"].forEach((k) => { if (!CFG.v[k] && info[k]) CFG.v[k] = info[k]; });
    }
    // Item novo: grava inteiro. Item que já existe (mesmo id ou mesmo nome e tipo na mesma cidade):
    // só completa os campos que vieram preenchidos, sem mexer em corações, dia, horário e ordem do planejamento.
    const PRESERVA = ["curtidas", "data", "hora", "dataFim", "horaFim", "ordem", "sugeridoPor", "status", "pago", "familia", "moeda", "tipo", "divide"];
    const chave = (x) => normF(x.tipo) + "|" + normF(x.titulo) + "|" + normF(itemCidade(x));
    let novos = 0, atualizados = 0;
    for (let i = 0; i < itens.length; i += 400) {
      const batch = writeBatch(db);
      itens.slice(i, i + 400).forEach((x) => {
        const it = Object.assign({}, x);
        const chave2 = (x) => normF(x.tipo) + "|" + normF(x.titulo);
        // Procura pelo id; se não achar, pelo nome — mas nunca mexe na reserva de outra família.
        const mesmaFam = (y) => (y.familia || "Geral") === (it.familia || y.familia || "Geral");
        const mesmoNome = S.itens.filter((y) => chave2(y) === chave2(it) && mesmaFam(y));
        const existe = S.itens.find((y) => it.id && y.id === String(it.id))
          || S.itens.find((y) => chave(y) === chave(it) && mesmaFam(y)) || (mesmoNome.length === 1 ? mesmoNome[0] : null);
        const troca = Array.isArray(it._substituir) ? it._substituir : [];
        if (existe) {
          const mud = {};
          for (const k in it) {
            if (k === "id" || k.charAt(0) === "_" || (PRESERVA.indexOf(k) >= 0 && troca.indexOf(k) < 0)) continue;
            const v = it[k];
            if (v === "" || v == null || (Array.isArray(v) && !v.length) || (k === "valor" && !v)) continue;
            if (k === "obs" && troca.indexOf("obs") < 0 && existe.obs && existe.obs.indexOf(v) < 0 && v.indexOf(existe.obs) < 0) { mud.obs = existe.obs + "\n\n" + v; continue; }
            mud[k] = v;
          }
          mud.atualizadoPor = email(); mud.atualizadoEm = serverTimestamp();
          batch.set(doc(itensRef(), existe.id), mud, { merge: true }); atualizados++;
        } else {
          if (!it.id) it.id = novoId(it);
          Object.keys(it).forEach((k) => { if (k.charAt(0) === "_") delete it[k]; });
          batch.set(doc(itensRef(), String(it.id)), limpaItem(it)); novos++;
        }
      });
      await batch.commit();
    }
    const msg = (novos ? novos + " novo" + (novos > 1 ? "s" : "") : "") + (novos && atualizados ? " e " : "") + (atualizados ? atualizados + " atualizado" + (atualizados > 1 ? "s" : "") + " (sem perder corações e dias já planejados)" : "") + ".";
    if (CFG) { CFG.imp = "Importação feita: " + msg + " Toque em Salvar."; drawCfg(); } else toast("Importação feita: " + msg);
  } catch (e) {
    console.error(e);
    if (CFG) { CFG.imp = e && e.code ? erroTexto(e) : "Esse arquivo não parece um arquivo de importação válido."; drawCfg(); }
  }
}


/* ---------- documentos (guardados em partes no Firestore) ---------- */
const CATS_DOC = ["Seguro viagem", "Passaportes e documentos", "Reservas e vouchers", "Saúde", "Outros"];
const PARTE = 900 * 1024;
const LIMITE_DOC = 15 * 1024 * 1024;
const tamanho = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
const docsRef = () => collection(db, "viagens", S.vid, "docs");
function renderDocs() {
  let h = '<p class="hint">Banco de documentos da viagem: apólice do seguro, passaportes, vouchers, separados por família. Para guardar, use o botão Guardar documento lá em cima. Para imprimir, abra o documento e use Imprimir ou Compartilhar do celular. Só quem está na lista da viagem consegue abrir.</p>';
  if (S.docsErro && !S.docs.length) return h + '<div class="empty"><h3>Não consegui abrir os documentos</h3>' + esc(erroTexto(S.docsErro)) + " Se você acabou de ganhar esta aba, falta atualizar as regras do Firestore.</div>";
  const ds = S.docs.filter((d) => !S.fam || !d.familia || d.familia === "Geral" || d.familia === S.fam);
  if (!ds.length) return h + '<div class="empty"><h3>Nenhum documento guardado</h3>Toque em Guardar documento e escolha um PDF ou uma foto.</div>';
  const famDe = (d) => (d.familia && d.familia !== "Geral" ? d.familia : "Geral");
  const ordemCat = (c) => { const i = CATS_DOC.indexOf(c || "Outros"); return i < 0 ? 99 : i; };
  const grupos = ["Geral"].concat(familias()).concat(ds.map(famDe).filter((f) => f !== "Geral" && familias().indexOf(f) < 0));
  grupos.filter((f, i) => grupos.indexOf(f) === i).forEach((fam) => {
    const g = ds.filter((d) => famDe(d) === fam).sort((a, b) => ordemCat(a.categoria) - ordemCat(b.categoria) || String(a.nome).localeCompare(String(b.nome)));
    if (!g.length) return;
    h += '<div class="group"><h2>' + esc(fam === "Geral" ? "Grupo todo" : fam) + "</h2><span>" + g.length + '</span></div><div class="list">' + g.map((d) =>
      '<button type="button" class="doc" data-doc="' + esc(d.id) + '"><span class="ico">' + (/^image\//.test(d.mime) ? I.foto : I.nota) + '</span><span class="imain"><div class="ititle">' + esc(d.nome) +
      '</div><div class="imeta">' + esc([d.categoria || "Outros", tamanho(d.tamanho || 0), d.enviadoPor ? "por " + nomeDe(d.enviadoPor) : ""].filter(Boolean).join(" · ")) + "</div></span></button>").join("") + "</div>";
  });
  return h;
}
let DOC = null;
function drawDoc() {
  const d = DOC;
  let h = '<div class="overlay" data-close="1"><div class="sheet" role="dialog" aria-modal="true">';
  if (d.modo === "novo") {
    h += '<h2>Guardar documento</h2><form id="docForm" class="fgrid">';
    const fs = d.files || [], tot = fs.reduce((a, x) => a + x.size, 0);
    h += '<div class="pick full"><b>' + (fs.length === 1 ? esc(fs[0].name) : fs.length ? fs.length + " arquivos" : "Escolher PDFs ou fotos") + "</b>" +
      (fs.length ? tamanho(tot) + " · toque para trocar" : "Pode escolher vários de uma vez. Até 15 MB cada; fotos grandes são reduzidas.") +
      '<input type="file" id="docFile" multiple accept="application/pdf,image/*"' + (d.busy ? " disabled" : "") + "></div>";
    if (fs.length > 1) h += '<div class="files full">' + fs.map((x) => "<span>" + esc(x.name) + "</span>").join("") + "</div>";
    if (fs.length <= 1) h += fld("dNome", "Nome", '<input id="dNome" name="nome" required placeholder="Ex.: Apólice do seguro — Thiago e Luana" value="' + esc(d.nome) + '">', 1);
    else h += '<p class="hint full">Cada arquivo fica com o próprio nome; dá para renomear depois.</p>';
    h += fld("dCat", "Categoria", '<select id="dCat" name="categoria">' + CATS_DOC.map((c) => "<option" + (c === d.categoria ? " selected" : "") + ">" + c + "</option>").join("") + "</select>");
    h += fld("dFam", "De quem", '<select id="dFam" name="familia"><option value="Geral">Grupo todo</option>' + familias().map((f) => "<option" + (f === d.familia ? " selected" : "") + ">" + esc(f) + "</option>").join("") + "</select>");
    if (d.err) h += '<div class="msg full">' + esc(d.err) + "</div>";
    h += '<div class="acts full"><span class="hint">' + (d.busy ? esc(d.fase || "Enviando…") : "") + '</span><div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button><button type="submit" class="btn"' + (d.busy || !(d.files || []).length ? " disabled" : "") + ">" + (d.busy ? "Guardando…" : "Guardar") + "</button></div></div></form>";
  } else {
    const m = d.meta;
    h += "<h2>" + esc(m.nome) + '</h2><p class="hint">' + esc([m.categoria, m.familia && m.familia !== "Geral" ? m.familia : "Grupo todo", tamanho(m.tamanho || 0), m.enviadoPor ? "guardado por " + nomeDe(m.enviadoPor) : ""].filter(Boolean).join(" · ")) + "</p>";
    if (d.url) {
      if (/^image\//.test(m.mime)) h += '<img class="docprev" src="' + d.url + '" alt="">';
      h += '<div class="btns"><a class="map" href="' + d.url + '" target="_blank" rel="noopener">Abrir</a><a href="' + d.url + '" download="' + esc(m.arquivo || m.nome) + '">Baixar</a></div>';
      h += '<p class="hint">Depois de aberto uma vez, o documento fica guardado neste aparelho e abre mesmo sem internet.</p>';
    } else if (!d.err) h += '<p class="status">Carregando o arquivo…</p>';
    if (d.err) h += '<div class="msg">' + esc(d.err) + "</div>";
    if (d.del) h += '<div class="msg">Excluir este documento para todo mundo?<div class="acts" style="margin-top:8px"><div class="r"><button type="button" class="btn ghost" id="docDelNao">Cancelar</button><button type="button" class="btn" id="docDelSim">Excluir</button></div></div></div>';
    h += '<div class="acts"><button type="button" class="btn danger" id="docDel"' + (d.busy ? " disabled" : "") + '>Excluir</button><div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button></div></div>';
  }
  $("sheetRoot").innerHTML = h + "</div></div>";
}
async function reduzirFoto(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.size < 1.5 * 1048576) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch (e) { return file; }
}
const catDoc = (tipo) => (tipo === "voo" || tipo === "hosp" || tipo === "carro" || tipo === "passeio" ? "Reservas e vouchers" : "Outros");
async function enviarArquivo(file, meta, aoAvancar) {
  const arq = await reduzirFoto(file);
  if (arq.size > LIMITE_DOC) throw { code: "grande" };
  const bytes = new Uint8Array(await arq.arrayBuffer());
  const id = (slug(meta.nome) || "doc") + "-" + Date.now().toString(36).slice(-5);
  const n = Math.max(1, Math.ceil(bytes.length / PARTE));
  for (let i = 0; i < n; i++) {
    if (aoAvancar) aoAvancar(i, n);
    await setDoc(doc(db, "viagens", S.vid, "docs", id, "partes", "p" + String(i).padStart(3, "0")), { dados: Bytes.fromUint8Array(bytes.subarray(i * PARTE, (i + 1) * PARTE)) });
  }
  await setDoc(doc(docsRef(), id), { nome: meta.nome, categoria: meta.categoria, familia: meta.familia || "Geral", arquivo: arq.name, mime: arq.type || "application/octet-stream",
    tamanho: bytes.length, partes: n, pronto: true, enviadoPor: email(), criadoEm: serverTimestamp() });
}
const nomeArq = (n) => n.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
async function guardarDoc() {
  const f = $("docForm"), d = DOC;
  const fs = d.files || [];
  if (f.elements.nome) d.nome = f.elements.nome.value.trim();
  d.categoria = f.elements.categoria.value; d.familia = f.elements.familia.value;
  if (fs.length === 1 && !d.nome) { d.err = "Dê um nome ao documento."; return drawDoc(); }
  d.busy = true; d.err = ""; d.fase = "Preparando…"; drawDoc();
  try {
    for (let k = 0; k < fs.length; k++) {
      const nome = fs.length === 1 ? d.nome : nomeArq(fs[k].name);
      await enviarArquivo(fs[k], { nome, categoria: d.categoria, familia: d.familia }, (i, n) => {
        d.fase = (fs.length > 1 ? "Arquivo " + (k + 1) + " de " + fs.length + ": " : "") + "enviando" + (n > 1 ? " parte " + (i + 1) + " de " + n : "") + "…"; drawDoc();
      });
      d.feitos = k + 1;
    }
    fecharSheet(); toast(fs.length > 1 ? fs.length + " documentos guardados" : "Documento guardado");
  } catch (e) {
    console.error(e); if (!DOC) return; d.busy = false;
    if (d.feitos) { d.files = fs.slice(d.feitos); d.feitos = 0; }
    d.err = e && e.code === "grande" ? "Arquivo grande demais (máximo 15 MB). Envie só as páginas que importam." : erroTexto(e) + " Se for a primeira vez, confira se as regras novas do Firestore foram publicadas.";
    drawDoc();
  }
}
async function abrirDoc(id) {
  const meta = S.docs.find((x) => x.id === id); if (!meta) return;
  DOC = { modo: "ver", meta, url: "", err: "", busy: false, del: false }; drawDoc();
  try {
    const q = await getDocs(collection(db, "viagens", S.vid, "docs", id, "partes"));
    const partes = q.docs.slice().sort((a, b) => a.id.localeCompare(b.id)).map((x) => x.data().dados.toUint8Array());
    if (partes.length < (meta.partes || 1)) throw { code: "incompleto" };
    if (!DOC || DOC.meta.id !== id) return;
    DOC.url = URL.createObjectURL(new Blob(partes, { type: meta.mime || "application/octet-stream" }));
  } catch (e) { console.error(e); if (!DOC) return; DOC.err = e && e.code === "incompleto" ? "O arquivo está incompleto. Guarde de novo." : erroTexto(e).replace("salvar", "abrir"); }
  drawDoc();
}
async function excluirDoc() {
  const id = DOC.meta.id; DOC.busy = true; drawDoc();
  try {
    await deleteDoc(doc(docsRef(), id));
    const q = await getDocs(collection(db, "viagens", S.vid, "docs", id, "partes"));
    await Promise.all(q.docs.map((x) => deleteDoc(x.ref)));
    fecharSheet(); toast("Documento excluído");
  } catch (e) { console.error(e); if (!DOC) return; DOC.busy = false; DOC.del = false; DOC.err = erroTexto(e); drawDoc(); }
}



/* ---------- copiar o dia para o vídeo (skill do Claude) ---------- */
function textoVideoDia(day) {
  const lista = S.itens.filter(okFam), dias = diasDaViagem(), x = dias.find((d) => d.day === day) || {};
  const r = eventosDoDia(day, lista);
  const itens = r.ev.map((e) => ({ hora: e.hora || "", periodo: periodoEv(e), tipo: e.it.tipo, titulo: (e.label && e.it.tipo !== "voo" ? e.label + ": " : "") + (e.it.titulo || "") }))
    .filter((i) => i.titulo);
  const k = dias.findIndex((d) => d.day === day), cid = cidadeDoDia(day, lista);
  let de = "";
  for (let i = k - 1; i >= 0 && !de; i--) { const c = cidadeDoDia(dias[i].day, lista); if (c) de = c; }
  if (de === cid) de = "";
  const dados = { dia: x.n, total_dias: dias.length, data: day, cidade: cid, de, viagem: (S.info && S.info.nome) || "", itens, fim: dias.length && dias[dias.length - 1].day === day };
  return "Vídeo do dia " + x.n + " — junto com as fotos e vídeos deste dia:\n```json\n" + JSON.stringify(dados, null, 1) + "\n```";
}

/* ---------- imprimir o roteiro ---------- */
let PR = null;
function diasDaViagem() {
  const inf = S.info || {}, out = [];
  if (!inf.inicio || !inf.fim) return out;
  const d = pd(inf.inicio), fim = pd(inf.fim); let n = 1, g = 0;
  while (d <= fim && g++ < 120) { out.push({ day: iso(d), n, wd: WD[d.getDay()], dd: d.getDate(), mes: MES[d.getMonth()] }); d.setDate(d.getDate() + 1); n++; }
  return out;
}
function cidadeDoDia(day, lista) {
  const r = eventosDoDia(day, lista);
  let cid = r.dorme.length ? itemCidade(r.dorme[0]) : "";
  if (!cid) for (let i = r.ev.length - 1; i >= 0; i--) { const c = itemCidade(r.ev[i].it); if (c) { cid = c; break; } }
  return cid;
}
function drawPrint() {
  const lista = S.itens.filter(okFam), dias = diasDaViagem();
  let h = '<div class="overlay" data-close="1"><div class="sheet" role="dialog" aria-modal="true"><h2>Imprimir roteiro</h2>';
  if (!dias.length) h += '<p class="hint">Defina as datas da viagem em ⚙ Viagem.</p>';
  h += '<div class="pr-top"><span class="hint">Escolha os dias</span><span><button type="button" class="link" id="prTodos" style="margin:0">Todos</button> · <button type="button" class="link" id="prNenhum" style="margin:0">Nenhum</button></span></div><div class="pr-dias">';
  dias.forEach((x) => {
    h += '<label class="chk pr-dia" for="prd' + x.day + '"><input type="checkbox" id="prd' + x.day + '" data-prdia="' + x.day + '"' + (PR.dias[x.day] ? " checked" : "") + '> <span><b>Dia ' + x.n + "</b> · " + x.wd + " " + x.dd + " " + x.mes + '<small>' + esc(cidadeDoDia(x.day, lista)) + "</small></span></label>";
  });
  h += "</div>";
  h += '<div class="sec">O que entra</div>' +
    '<label class="chk" for="prObs"><input type="checkbox" id="prObs"' + (PR.obs ? " checked" : "") + "> Observações (horários de funcionamento, dicas)</label>" +
    '<label class="chk" for="prCod"><input type="checkbox" id="prCod"' + (PR.cod ? " checked" : "") + "> Endereços, telefones e códigos de reserva</label>" +
    '<label class="chk" for="prPag"><input type="checkbox" id="prPag"' + (PR.pag ? " checked" : "") + "> Um dia por página</label>" +
    '<p class="hint">' + (S.fam ? "Reservas de " + esc(S.fam) + " (troque no seletor de famílias se quiser outra)." : "Reservas de todos os casais.") + ' No celular, escolha "Salvar como PDF" na tela de impressão para guardar o arquivo.</p>';
  const n = Object.keys(PR.dias).filter((k) => PR.dias[k]).length;
  h += '<div class="acts"><span class="hint">' + n + " dia" + (n === 1 ? "" : "s") + '</span><div class="r"><button type="button" class="btn ghost" data-close="1">Fechar</button><button type="button" class="btn" id="prGo"' + (n ? "" : " disabled") + ">Imprimir</button></div></div></div></div>";
  $("sheetRoot").innerHTML = h;
}
function htmlImpressao() {
  const lista = S.itens.filter(okFam), inf = S.info || {};
  const dias = diasDaViagem().filter((x) => PR.dias[x.day]);
  const TIPO = { voo: "Voo", hosp: "Hospedagem", carro: "Carro", passeio: "Passeio", rest: "Restaurante", nota: "Nota" };
  let h = '<header class="pr-cab"><img src="logo.webp" alt=""><div><h1>' + esc(inf.nome || "Viagem") + "</h1><p>" +
    (inf.inicio ? fdt(inf.inicio) + " a " + fdtAno(inf.fim) : "") + (S.fam ? " · reservas de " + esc(S.fam) : "") + (inf.viajantes ? "<br>" + esc(inf.viajantes) : "") + "</p></div></header>";
  dias.forEach((x, i) => {
    const r = eventosDoDia(x.day, lista), cid = cidadeDoDia(x.day, lista);
    h += '<section class="pr-secao' + (PR.pag && i ? " quebra" : "") + '"><h2><span>Dia ' + x.n + "</span> " + x.wd + ", " + x.dd + " de " + x.mes + (cid ? " · " + esc(cid) : "") + "</h2>";
    if (!r.ev.length) h += '<p class="pr-vazio">Dia livre.</p>';
    let ant = "";
    r.ev.forEach((e) => {
      const it = e.it, pe = periodoEv(e);
      if (pe !== ant) { h += "<h3>" + PERIODOS[PER_IDX[pe]][1] + "</h3>"; ant = pe; }
      const rotulo = e.label && it.tipo !== "voo" ? e.label : TIPO[it.tipo] || "";
      const det = [];
      if (it.tipo === "voo" && it.local) det.push(it.local + (it.horaFim ? ", chega " + it.horaFim : ""));
      if (PR.cod) {
        if (it.local && it.tipo !== "voo") det.push(it.local);
        if (it.codigo) det.push("Código: " + it.codigo);
      }
      if (it.familia && it.familia !== "Geral") det.push(it.familia);
      h += '<div class="pr-it"><div class="pr-h">' + esc(e.hora || "") + '</div><div class="pr-c"><div class="pr-t"><small>' + esc(rotulo) + "</small> " + esc(it.titulo) + "</div>" +
        (det.length ? '<div class="pr-d">' + esc(det.join(" · ")) + "</div>" : "") +
        (PR.obs && it.obs ? '<div class="pr-o">' + esc(it.obs) + "</div>" : "") + "</div></div>";
    });
    if (r.dorme.length) h += '<p class="pr-dorme">Dorme em: ' + esc(r.dorme.map((d) => d.titulo).join(" / ")) + "</p>";
    h += "</section>";
  });
  h += '<footer class="pr-rod">Impresso em ' + new Date().toLocaleDateString("pt-BR") + " · " + esc(location.host + location.pathname) + "</footer>";
  return h;
}
function imprimir() {
  let root = $("printRoot");
  if (!root) { root = document.createElement("div"); root.id = "printRoot"; document.body.appendChild(root); }
  root.innerHTML = htmlImpressao();
  fecharSheet();
  const img = root.querySelector("img");
  const vai = () => { document.body.classList.add("imprimindo"); setTimeout(() => window.print(), 50); };
  if (img && !img.complete) { img.onload = vai; img.onerror = vai; } else vai();
}
window.addEventListener("afterprint", () => document.body.classList.remove("imprimindo"));

/* ---------- eventos ---------- */
document.addEventListener("toggle", (e) => { const k = e.target.dataset && e.target.dataset.k; if (k) { S.open[k] = e.target.open; syncToggle(); } }, true);
document.addEventListener("click", async (e) => {
  const t = e.target, c = (sel) => t.closest && t.closest(sel);
  if (c("#loginBtn")) {
    const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: "select_account" });
    try { await signInWithPopup(auth, prov); }
    catch (err) {
      const code = err.code || "";
      if (/cancelled-popup/.test(code)) return;
      telaLogin(/popup-closed/.test(code) ? "O login não terminou. Se você escolheu a sua conta e mesmo assim voltou para cá, este navegador está bloqueando o login do Google. Abra o link no Chrome (no celular) e entre por lá."
        : /popup-blocked/.test(code) ? "O navegador bloqueou a janela de login do Google. Toque de novo em Entrar com Google; se continuar, permita pop-ups para este site ou abra o link no Chrome."
        : /operation-not-supported|web-storage-unsupported/.test(code) ? "Este navegador não deixa fazer o login. Abra o link no Chrome ou no Safari (se abriu pelo WhatsApp ou Instagram, use \"Abrir no navegador\")."
        : /unauthorized-domain/.test(code) ? "Este endereço ainda não foi autorizado no Firebase."
        : /network/.test(code) ? "Sem conexão com a internet. Tente de novo."
        : "Não deu para entrar. Tente de novo.", code);
    }
    return;
  }
  if (c("#loginRedir")) { try { sessionStorage.setItem("tentouRedir", "1"); } catch (x) {} return signInWithRedirect(auth, new GoogleAuthProvider()); }
  if (c("#sairBtn") || c("#sairBtn2")) { fecharSheet(); return signOut(auth); }
  const ab = c("[data-abrir]"); if (ab) return abrirViagem(ab.dataset.abrir);
  if (c("#voltarBtn")) return fecharViagem();
  if (c("#novaViagem")) { CFG = { nova: true, v: { nome: "", inicio: "", fim: "", familias: "", viajantes: "", membros: [email()] }, busy: false, err: "" }; return drawCfg(); }
  if (c("#cfgBtn")) { CFG = { nova: false, v: Object.assign({}, S.info), busy: false, err: "" }; return drawCfg(); }
  if (CFG && c("#addPessoa")) { readCfg(); CFG.pessoas.push({ email: "", familia: "" }); drawCfg(); const ins = document.querySelectorAll('[name="pEmail"]'); if (ins.length) ins[ins.length - 1].focus(); return; }
  const prm = c("[data-prm]"); if (CFG && prm) { readCfg(); CFG.pessoas.splice(+prm.dataset.prm, 1); return drawCfg(); }
  const vw = c("[data-view]");
  if (vw) { S.view = vw.dataset.view; try { localStorage.setItem("v-view", S.view); } catch (x) {} window.scrollTo(0, 0); return render(); }
  const nb = c("[data-nota]");
  if (nb) { S.notaAberta = nb.dataset.nota; render(); const inp = $("notaIn"); if (inp) inp.focus(); return; }
  const sg = c("[data-sugerir]"); if (sg) return abrirEd(null, "", sg.dataset.sugerir);
  const lk = c("[data-like]");
  if (lk) {
    e.preventDefault();
    const it = S.itens.find((x) => x.id === lk.dataset.like); if (!it) return;
    const tem = (it.curtidas || []).indexOf(email()) >= 0;
    try { await updateDoc(doc(itensRef(), it.id), { curtidas: tem ? arrayRemove(email()) : arrayUnion(email()) }); } catch (x) { toast(erroTexto(x)); }
    return;
  }
  if (c("#toggleAll")) {
    const all = document.querySelectorAll(S.view === "tempo" ? ".day" : ".it"), abrir = $("toggleAll").textContent === "Abrir todos";
    all.forEach((el) => { el.open = abrir; S.open[el.dataset.k] = abrir; }); return syncToggle();
  }
  const cp = c("[data-copy]");
  if (cp) { const v = cp.dataset.copy; try { await navigator.clipboard.writeText(v); toast("Código copiado"); } catch (x) { toast(v); } return; }
  const ed = c("[data-edit]"); if (ed) return abrirEd(ed.dataset.edit);
  const ad = c("[data-addday]"); if (ad) return abrirEd(null, ad.dataset.addday);
  if (c("#addBtn")) return abrirEd(null);
  const vd = c("[data-videodia]");
  if (vd) {
    const txt = textoVideoDia(vd.dataset.videodia);
    try { await navigator.clipboard.writeText(txt); toast("Copiado! Cole no Claude junto com as fotos e vídeos"); }
    catch (x) { CFG = null; $("sheetRoot").innerHTML = '<div class="overlay" data-close="1"><div class="sheet"><h2>Copie este texto</h2><textarea id="vdTxt" style="min-height:240px">' + esc(txt) + '</textarea><div class="acts"><div class="r"><button type="button" class="btn" data-close="1">Fechar</button></div></div></div></div>'; const ta = $("vdTxt"); ta.focus(); ta.select(); }
    return;
  }
  if (c("#printBtn")) {
    let salvo = null; try { salvo = JSON.parse(localStorage.getItem("v-print") || "null"); } catch (x) {}
    PR = Object.assign({ obs: true, cod: true, pag: false }, salvo || {}, { dias: {} });
    diasDaViagem().forEach((x) => { PR.dias[x.day] = true; });
    return drawPrint();
  }
  if (PR && c("#prTodos")) { diasDaViagem().forEach((x) => { PR.dias[x.day] = true; }); return drawPrint(); }
  if (PR && c("#prNenhum")) { PR.dias = {}; return drawPrint(); }
  if (PR && c("#prGo")) { try { localStorage.setItem("v-print", JSON.stringify({ obs: PR.obs, cod: PR.cod, pag: PR.pag })); } catch (x) {} return imprimir(); }
  if (c("#topDoc")) { S.view = "docs"; try { localStorage.setItem("v-view", "docs"); } catch (x) {} render(); }
  if (c("#docNovo") || c("#topDoc")) { DOC = { modo: "novo", files: [], nome: "", categoria: CATS_DOC[0], familia: minhaFamilia() || "Geral", busy: false, err: "" }; return drawDoc(); }
  const dd = c("[data-doc]"); if (dd) return abrirDoc(dd.dataset.doc);
  if (DOC && t.id === "docDel") { DOC.del = true; return drawDoc(); }
  if (DOC && t.id === "docDelNao") { DOC.del = false; return drawDoc(); }
  if (DOC && t.id === "docDelSim") return excluirDoc();
  if (c("#upBtn")) { UP = { files: [], nota: "", busy: false, err: "", props: null, sel: [], guardar: false }; return drawUp(); }

  if (t.dataset && t.dataset.close && (t.classList.contains("overlay") ? e.target === t : true)) {
    if ((ED && ED.busy) || (UP && UP.busy) || (CFG && CFG.busy) || (DOC && DOC.busy)) return; return fecharSheet();
  }
  if (ED) {
    if (t.id === "eDel") { readEd(); ED.del = true; return drawEd(); }
    if (t.id === "eDelNao") { readEd(); ED.del = false; return drawEd(); }
    if (t.id === "eDelSim") {
      ED.busy = true; drawEd();
      try { await deleteDoc(doc(itensRef(), ED.it.id)); fecharSheet(); toast("Item excluído"); }
      catch (x) { ED.busy = false; ED.del = false; ED.err = erroTexto(x); drawEd(); }
    }
  }
  if (UP) {
    if (t.dataset && t.dataset.rm != null) { lerNota(); UP.files.splice(+t.dataset.rm, 1); return drawUp(); }
    if (t.id === "upGo") return organizar();
    if (t.id === "upBack") { UP.props = null; UP.err = ""; return drawUp(); }
    if (t.id === "upSave") return salvarUp();
    if (t.id === "upGuardar") { UP.guardar = t.checked; return; }
    if (t.id === "upSoGuardar") {
      const f = UP.files[0], nome = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      DOC = { modo: "novo", files: [f], nome, categoria: /seguro|ap[oó]lice|assist/i.test(f.name) ? "Seguro viagem" : "Reservas e vouchers", familia: minhaFamilia() || "Geral", busy: false, err: "" };
      UP = null; return drawDoc();
    }
  }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (PR && t.dataset && t.dataset.prdia) { PR.dias[t.dataset.prdia] = t.checked; return drawPrint(); }
  if (PR && t.id === "prObs") { PR.obs = t.checked; return; }
  if (PR && t.id === "prCod") { PR.cod = t.checked; return; }
  if (PR && t.id === "prPag") { PR.pag = t.checked; return; }
  if (t.id === "planCidade") { S.planCidade = t.value; return render(); }
  if (t.id === "fam") { S.fam = t.value; try { localStorage.setItem("v-fam-" + S.vid, S.fam); } catch (x) {} t.blur(); return render(); }
  if (ED && t.id === "eTipo") { readEd(); return drawEd(); }
  if (DOC && t.id === "docFile" && t.files && t.files[0]) {
    const f = $("docForm"); DOC.categoria = f.elements.categoria.value; DOC.familia = f.elements.familia.value;
    const f2 = $("docForm"); if (f2.elements.nome) DOC.nome = f2.elements.nome.value.trim();
    DOC.files = Array.from(t.files).slice(0, 20); DOC.err = "";
    if (!DOC.nome && DOC.files.length === 1) DOC.nome = nomeArq(DOC.files[0].name);
    if (DOC.files.every((x) => /seguro|ap[oó]lice|assist/i.test(x.name))) DOC.categoria = "Seguro viagem";
    return drawDoc();
  }
  if (UP && t.id === "upFile") { lerNota(); UP.files = UP.files.concat(Array.from(t.files || [])).slice(0, 6); UP.err = ""; return drawUp(); }
  if (UP && t.dataset && t.dataset.pi != null) { UP.sel[+t.dataset.pi] = t.checked; return drawUp(); }
 if (CFG && t.id === "cFam") { readCfg(); return drawCfg(); }
  if (CFG && t.id === "cImp" && t.files && t.files[0]) { CFG.imp = "Importando…"; const f = t.files[0]; readCfg(); drawCfg(); return importar(f); }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (CFG && e.target.id === "cfgForm") return salvarCfg();
  if (DOC && e.target.id === "docForm") return guardarDoc();
  if (!ED || e.target.id !== "edForm") return;
  readEd(); const it = ED.it;
  if (!it.titulo) { ED.err = "Dê um nome ao item."; return drawEd(); }
  if (it.data && it.dataFim && it.dataFim < it.data) { ED.err = "A data final está antes da inicial."; return drawEd(); }
  if (!it.id) it.id = novoId(it);
  ED.busy = true; ED.err = ""; drawEd();
  try { await setDoc(doc(itensRef(), it.id), limpaItem(it)); const novo = ED.novo; fecharSheet(); toast(novo ? "Item adicionado" : "Alterações salvas"); }
  catch (x) { console.error(x); if (!ED) return; ED.busy = false; ED.err = erroTexto(x); drawEd(); }
});
document.addEventListener("keydown", (e) => {
  if (e.target && e.target.id === "notaIn") {
    if (e.key === "Enter") { e.preventDefault(); salvarNota(e.target); }
    if (e.key === "Escape") { S.notaAberta = ""; render(); }
    return;
  }
  if (e.key === "Escape" && $("sheetRoot").innerHTML) fecharSheet();
});
document.addEventListener("focusout", (e) => { if (e.target && e.target.id === "notaIn") setTimeout(() => salvarNota(e.target), 0); });
let salvandoNota = false;
async function salvarNota(inp) {
  if (salvandoNota || !inp || inp.dataset.feito) return;
  inp.dataset.feito = "1";
  const txt = inp.value.trim(), [dia, per] = String(inp.dataset.chave || "").split("|");
  S.notaAberta = "";
  if (!txt || !dia) return render();
  salvandoNota = true;
  const it = { tipo: "nota", titulo: txt, data: dia, periodo: per, hora: "", familia: "Geral", cidade: "", ordem: 999, sugeridoPor: email() };
  it.id = novoId(it);
  try { await setDoc(doc(itensRef(), it.id), limpaItem(it)); toast("Nota adicionada"); } catch (x) { toast(erroTexto(x)); }
  salvandoNota = false; render();
}
window.addEventListener("hashchange", () => { const id = decodeURIComponent(location.hash.slice(1)); if (id && id !== S.vid && S.viagens.some((v) => v.id === id)) abrirViagem(id); });

/* ---------- início ---------- */
let avisoRedir = "";
getRedirectResult(auth).then(() => {
  let tentou = false; try { tentou = sessionStorage.getItem("tentouRedir") === "1"; sessionStorage.removeItem("tentouRedir"); } catch (x) {}
  if (tentou && !auth.currentUser) { avisoRedir = "O login voltou sem terminar. Isso acontece em alguns navegadores: use o botão Entrar com Google (abre uma janela) ou abra o link no Chrome."; if (!S.user) telaLogin(avisoRedir); }
}).catch((e) => { avisoRedir = "O login pelo Google não terminou."; if (!S.user) telaLogin(avisoRedir, e && e.code); });
onAuthStateChanged(auth, (u) => {
  S.user = u;
  if (unsubViagens) { unsubViagens(); unsubViagens = null; }
  if (unsubItens) { unsubItens(); unsubItens = null; }
  if (unsubDocs) { unsubDocs(); unsubDocs = null; }
  S.vid = null; S.viagens = []; S.itens = [];
  if (!u) return telaLogin(avisoRedir);
  telaLista(); ouvirViagens();
});
