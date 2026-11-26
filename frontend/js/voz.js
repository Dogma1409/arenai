// ArenAI · voz.js — Web Speech API (dictado + lectura)
// Todo del navegador: sin claves, sin instalar nada. Si no hay soporte, no rompe.

import { estado, emit } from "./state.js";
import { transcribir } from "./api.js";
import { t, getIdioma } from "./i18n.js";

const Reconocimiento = window.SpeechRecognition || window.webkitSpeechRecognition;

export function haySoporteVoz() {
  return !!Reconocimiento;
}

let reconocimiento = null;
let leyendo = false;

export function iniciarVoz() {
  const btn = document.getElementById("btn-voz");
  if (!btn) return;

  if (!haySoporteVoz()) {
    btn.disabled = true;
    btn.title = t("btn.vozNoSoportado");
    btn.setAttribute("aria-label", t("btn.vozNoSoportado"));
    btn.addEventListener("click", () => emit("toast", t("btn.vozNoSoportado")));
    return;
  }

  btn.addEventListener("click", () => {
    if (reconocimiento) { detenerVoz(); return; }
    empezarVoz(btn);
  });
}

function empezarVoz(btn) {
  const lang = getIdioma() === "en" ? "en-US" : "es-CO";
  try {
    reconocimiento = new Reconocimiento();
    reconocimiento.lang = lang;
    reconocimiento.continuous = false;
    reconocimiento.interimResults = false;
    reconocimiento.maxAlternatives = 1;

    btn.setAttribute("aria-pressed", "true");
    btn.title = t("voz.escuchando");
    btn.textContent = "🔴";
    emit("toast", t("voz.habla"));

    reconocimiento.onresult = async (ev) => {
      const texto = ev.results[0][0].transcript;
      btn.textContent = "🎤";
      // el texto puede ir al chat del agente o a la caja NL
      const destino = estado.vista === "agente" ? "chat" : "nl";
      if (destino === "chat") {
        emit("voz-texto", { texto, destino });
      } else {
        const input = document.getElementById("nl-input");
        if (input) { input.value = texto; emit("nl-preguntar"); }
      }
      // si el backend no esta, transcribir() devuelve el mock
      try {
        const r = await transcribir(new Blob());
        if (r?.texto && r.texto !== texto) {
          // el backend tiene transcripcion propia: la usamos
          emit("voz-backend", r);
        }
      } catch (e) { /* el mock local ya cubrio */ }
    };

    reconocimiento.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        emit("toast", t("voz.sinPermiso"));
      }
      detenerVoz();
    };

    reconocimiento.onend = () => {
      btn.setAttribute("aria-pressed", "false");
      btn.textContent = "🎤";
      btn.title = t("btn.voz");
      reconocimiento = null;
    };

    reconocimiento.start();
  } catch (e) {
    emit("toast", t("voz.sinPermiso"));
    detenerVoz();
  }
}

export function detenerVoz() {
  if (reconocimiento) {
    try { reconocimiento.stop(); } catch (e) { /* ignora */ }
    reconocimiento = null;
  }
  const btn = document.getElementById("btn-voz");
  if (btn) {
    btn.setAttribute("aria-pressed", "false");
    btn.textContent = "🎤";
    btn.title = t("btn.voz");
  }
}

/** Lee en voz alta la respuesta del agente o de la caja NL */
export function leer(texto) {
  if (!("speechSynthesis" in window) || leyendo) return;
  if (!texto) return;
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = getIdioma() === "en" ? "en-US" : "es-CO";
  u.rate = 1.02;
  u.pitch = 1;
  leyendo = true;
  u.onend = () => { leyendo = false; };
  u.onerror = () => { leyendo = false; };
  window.speechSynthesis.speak(u);
}
