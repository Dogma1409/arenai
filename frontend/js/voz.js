// ArenAI · voz.js — microfono (Web Speech) + lectura (MiniMax T2A o navegador)
import { estado, emit } from "./state.js";
import { generarVoz } from "./api.js";
import { t } from "./i18n.js";
import { bcp47, normalizarIdioma } from "./idioma.js";

const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;
const TTS_MS = 6000;

export function haySoporteVoz() {
  return !!Reconocimiento;
}

let reconocimiento = null;
let leyendo = false;
let audioActual = null;
let acumulado = "";
let quieroEscuchar = false;

/** Quita chino/japones/coreano que a veces llega mezclado en el texto. */
export function quitarCjk(texto) {
  return String(texto || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, " ")
    .replace(/[\u1100-\u11FF\u2E80-\u2FD5\u3000-\u303F\u3040-\u30FF\u3130-\u318F\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]+/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function iniciarVoz() {
  const btn = document.getElementById("btn-voz");
  const sel = document.getElementById("sel-mic-lang");
  if (sel) {
    sel.value = estado.idiomaMic || "es-CO";
    sel.addEventListener("change", () => {
      estado.idiomaMic = sel.value || "es-CO";
    });
  }
  const sil = document.getElementById("btn-silenciar");
  if (sil) {
    sil.addEventListener("click", () => {
      estado.vozSilenciada = !estado.vozSilenciada;
      sil.setAttribute("aria-pressed", String(estado.vozSilenciada));
      sil.title = estado.vozSilenciada ? t("voz.activarSonido") : t("voz.silenciar");
      sil.textContent = estado.vozSilenciada ? t("voz.sonidoOff") : t("voz.sonidoOn");
      if (estado.vozSilenciada) pararHabla();
    });
    sil.textContent = t("voz.sonidoOn");
  }
  if (!btn) return;

  if (!haySoporteVoz()) {
    btn.disabled = true;
    btn.title = t("btn.vozNoSoportado");
    btn.setAttribute("aria-label", t("btn.vozNoSoportado"));
    btn.addEventListener("click", () => emit("toast", t("btn.vozNoSoportado")));
    return;
  }

  btn.addEventListener("click", () => {
    if (reconocimiento) { detenerVoz(true); return; }
    empezarVoz(btn);
  });
}

function pintarVivo(texto) {
  const el = document.getElementById("chat-vivo");
  if (!el) return;
  if (!texto) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = texto;
}

function empezarVoz(btn) {
  const lang = estado.idiomaMic || "es-CO";
  acumulado = "";
  quieroEscuchar = true;
  try {
    reconocimiento = new Reconocimiento();
    reconocimiento.lang = lang;
    reconocimiento.continuous = true;
    reconocimiento.interimResults = true;
    reconocimiento.maxAlternatives = 1;

    btn.setAttribute("aria-pressed", "true");
    btn.classList.add("escuchando");
    btn.title = t("voz.escuchando");
    emit("toast", t("voz.habla"));
    pintarVivo(t("voz.escuchando"));

    reconocimiento.onresult = (ev) => {
      let inter = "";
      let finales = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t0 = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finales += t0;
        else inter += t0;
      }
      if (finales) acumulado = `${acumulado} ${finales}`.trim();
      const vivo = `${acumulado} ${inter}`.trim();
      pintarVivo(vivo);
    };

    reconocimiento.onerror = (ev) => {
      // STT es local (Web Speech); no depende de la API. no-speech/aborted
      // no deben apagar el micro: onend reintenta si sigue quieroEscuchar.
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        emit("toast", t("voz.sinPermiso"));
        detenerVoz(false);
        return;
      }
      if (ev.error === "aborted" || ev.error === "no-speech" || ev.error === "network") {
        return;
      }
      detenerVoz(false);
    };

    reconocimiento.onend = () => {
      if (quieroEscuchar && reconocimiento) {
        try { reconocimiento.start(); return; } catch (e) { /* fin */ }
      }
      if (quieroEscuchar) detenerVoz(true);
    };

    reconocimiento.start();
  } catch (e) {
    emit("toast", t("voz.sinPermiso"));
    detenerVoz(false);
  }
}

/** enviar=true manda el texto al chat al soltar el microfono. */
export function detenerVoz(enviar) {
  quieroEscuchar = false;
  const rec = reconocimiento;
  reconocimiento = null;
  if (rec) {
    try { rec.onend = null; rec.stop(); } catch (e) { /* ignora */ }
  }
  const btn = document.getElementById("btn-voz");
  if (btn) {
    btn.setAttribute("aria-pressed", "false");
    btn.classList.remove("escuchando");
    btn.title = t("btn.voz");
  }
  const dicho = acumulado.trim();
  acumulado = "";
  pintarVivo("");
  if (enviar && dicho) emit("voz-texto", { texto: dicho, destino: "chat" });
}

export function pararHabla() {
  if (audioActual) {
    try { audioActual.pause(); audioActual.removeAttribute("src"); } catch (e) { /* ignora */ }
    audioActual = null;
  }
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch (e) { /* ignora */ }
  }
  leyendo = false;
}

/** Lee en voz alta: MiniMax T2A (backend) o speechSynthesis a los 6 s / si falla. */
export async function hablarRespuesta(texto, idioma = "es") {
  const limpio = quitarCjk(texto);
  if (!limpio || estado.vozSilenciada) return;
  pararHabla();
  const code = normalizarIdioma(idioma);
  const blob = await generarVoz(limpio, code, TTS_MS);
  if (blob && !estado.vozSilenciada) {
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    audioActual = a;
    try {
      await a.play();
      await new Promise((resolve) => {
        a.onended = resolve;
        a.onerror = resolve;
      });
    } catch (e) {
      leer(limpio, code);
    } finally {
      URL.revokeObjectURL(url);
      if (audioActual === a) audioActual = null;
    }
    return;
  }
  leer(limpio, code);
}

export function leer(texto, idioma = "es") {
  if (!("speechSynthesis" in window) || estado.vozSilenciada) return;
  const limpio = quitarCjk(texto);
  if (!limpio) return;
  try { window.speechSynthesis.cancel(); } catch (e) { /* ignora */ }
  const u = new SpeechSynthesisUtterance(limpio);
  const lang = bcp47(idioma);
  u.lang = lang;
  try {
    const pref = normalizarIdioma(idioma);
    const v = (window.speechSynthesis.getVoices() || []).find(
      (x) => (x.lang || "").toLowerCase().startsWith(pref)
    );
    if (v) u.voice = v;
  } catch (e) { /* ignora */ }
  u.rate = 1.02;
  u.pitch = 1;
  leyendo = true;
  u.onend = () => { leyendo = false; };
  u.onerror = () => { leyendo = false; };
  window.speechSynthesis.speak(u);
}
