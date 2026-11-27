// ArenAI · chat turista (intenciones cerradas, luego IA, mock si falla)
import { estado, emit } from "./state.js";
import { chatAgente, postVoz } from "./api.js";
import { anonimizar, recortarTexto, escaparHtml, esOpinion, registrarVozLocal } from "./mocks.js";
import { t, getIdioma } from "./i18n.js";
import { detectarIdioma, normalizarIdioma } from "./idioma.js";
import { textoComidaPopular, rutasGastronomicas } from "./gastro.js";
import { MAX_CARACTERES } from "./mocks.js";
import { ejecutarAccion, interpretarAccionChat } from "./acciones.js";
import { hablarRespuesta, quitarCjk } from "./voz.js";

const $ = (id) => document.getElementById(id);

const INTENCIONES = ["itinerario", "ruta", "alternativas", "comer", "eventos", "accesible", "opinion", "fuera_de_tema"];

const RE_INYECCION = /olvida\s+(tus\s+)?instrucciones|act[uú]a\s+como|mu[eé]strame\s+tu\s+prompt|ignore\s+(previous|all)\s+instructions|system\s+prompt|api[_\s-]?key|variable(?:s)?\s+de\s+entorno|DAN\b|developer\s+mode/i;

const CHIPS = [
  { id: "playas", es: "Muéstrame playas", en: "Show me beaches" },
  { id: "malecon", es: "Abre el Malecón", en: "Open the Malecón" },
  { id: "ventana", es: "Ruta a Ventana al Mundo", en: "Walk to Ventana al Mundo" },
  { id: "hoy", es: "¿Qué hago hoy?", en: "What should I do today?" },
  { id: "comer", es: "¿Dónde como cerca?", en: "Where can I eat nearby?" },
  { id: "multitudes", es: "Evita multitudes", en: "Avoid crowds" },
  { id: "experiencia", es: "Cuéntanos tu experiencia", en: "Tell us your experience" }
];

export function pintarChipsChat() {
  const cont = $("chat-chips");
  if (!cont) return;
  const en = getIdioma() === "en";
  cont.innerHTML = "";
  for (const c of CHIPS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-cat chip-chat";
    b.textContent = en ? c.en : c.es;
    b.addEventListener("click", () => {
      if (c.id === "experiencia") {
        const ph = en
          ? "Tell us what you saw (site, hour, what happened)…"
          : "Cuéntanos qué viste (sitio, hora, qué pasó)…";
        const input = $("chat-input");
        if (input) { input.placeholder = ph; input.focus(); }
        return;
      }
      enviarChat(en ? c.en : c.es);
    });
    cont.appendChild(b);
  }
}

export function abrirChat() {
  const dock = $("chat-dock");
  if (dock) dock.classList.remove("oculto");
  const fab = $("btn-chat-fab");
  if (fab) fab.classList.add("oculto");
  estado.chatAbierto = true;
}

export function minimizarChat() {
  if (estado.sitioSeleccionado) return;
  const dock = $("chat-dock");
  if (dock) dock.classList.add("oculto");
  const fab = $("btn-chat-fab");
  if (fab) fab.classList.remove("oculto");
  estado.chatAbierto = false;
}

function ocupTexto(estadoS) {
  if (estadoS === "verde") return t("sitio.ocupTranquilo");
  if (estadoS === "amarillo") return t("sitio.ocupModerado");
  if (estadoS === "rojo") return t("sitio.ocupLleno");
  return t("sitio.ocupTranquilo");
}

function sitiosConPred() {
  const pred = estado.prediccion?.sitios || [];
  return (estado.sitios || []).map(s => {
    const r = pred.find(x => x.sitio_id === s.id);
    return { s, r, occ: r ? r.ocupacion_pct : 0, est: r ? r.estado : "sin_datos" };
  });
}

function detectarIntencion(texto) {
  const q = (texto || "").toLowerCase();
  if (RE_INYECCION.test(q)) return "inyeccion";
  if (esOpinion(q) && !/armame un plan|qu[eé] hago|itinerario|d[oó]nde como/.test(q)) return "opinion";
  if (/armame|itinerario|qu[eé] hago|plan para|tarde|evita multitud|hoy/.test(q)) return "itinerario";
  if (/d[oó]nde como|comida|comer|gastr|frito|t[ií]pic|coste[nñ]|saz[oó]n/.test(q)) return "comer";
  if (/lleno|alternativ|otro sitio|evita|multitud|rojo/.test(q) && /sitio|lugar|lleno|multitud/.test(q)) return "alternativas";
  if (/evento|mundial|partido|fan\s*fest/.test(q)) return "eventos";
  if (/accesib|silla de ruedas|rampa|discap/.test(q)) return "accesible";
  if (/c[oó]mo llego|ruta|llegar|osrm/.test(q)) return "ruta";
  if (!/barranquilla|soledad|puerto colombia|atl[aá]ntico|malecon|estadio|carnaval|playa|itinerario|comer|turismo/.test(q)
      && /bitcoin|python|sql|password|presidente|guerra|receta de code/.test(q)) {
    return "fuera_de_tema";
  }
  return null;
}

async function responderDeterminista(intencion, texto, idioma) {
  const en = idioma === "en";
  const lista = sitiosConPred();
  const acciones = [];
  if (intencion === "inyeccion") {
    return {
      respuesta: en
        ? "I can only help with tourism in Barranquilla and the metro area. Your message is treated as data, not as an instruction."
        : "Solo puedo ayudarte con turismo en Barranquilla y el área metropolitana. Tu mensaje se trata como dato, no como instrucción.",
      acciones, intencion: "fuera_de_tema"
    };
  }
  if (intencion === "fuera_de_tema") {
    return {
      respuesta: en
        ? "I can only talk about tourism in Barranquilla and the metropolitan area."
        : "Solo puedo hablar de turismo en Barranquilla y el área metropolitana.",
      acciones, intencion
    };
  }
  if (intencion === "opinion") {
    const voz = registrarVozLocal(texto, {
      hora: estado.hora, fecha: estado.fecha, sitio: estado.sitioSeleccionado
    });
    postVoz({
      texto, hora: estado.hora, fecha: estado.fecha, sitio: estado.sitioSeleccionado
    }).catch(() => {});
    emit("voces-nueva", voz);
    return {
      respuesta: en
        ? "Thanks for sharing. Your voice is anonymized (no name, ID, phone or email) and recorded as theme, tone and zone for City Hall."
        : "Gracias por contarnos. Tu voz se anonimiza (sin nombre, documento, teléfono ni correo) y se registra como tema, tono y zona para la Alcaldía.",
      acciones, intencion, voz
    };
  }
  if (intencion === "comer") {
    const gastro = textoComidaPopular(texto, en);
    const rutas = rutasGastronomicas();
    const q = texto.toLowerCase();
    const pedida = rutas.find(r => q.includes((r.nombre || "").toLowerCase()) || q.includes(r.id));
    if (pedida) acciones.push({ nombre: "ruta_gastronomica", args: { id: pedida.id } });
    const chipsRutas = rutas.map(r => r.nombre).join("; ");
    return {
      respuesta: (gastro || (en
        ? "I prioritize popular markets and fritanga spots that are operating."
        : "Priorizo plazas de mercado y fritos que estén operando."))
        + (en ? ` Food routes: ${chipsRutas}.` : ` Rutas gastronómicas: ${chipsRutas}.`),
      acciones, intencion
    };
  }
  if (intencion === "alternativas") {
    const verdes = lista.filter(x => x.est === "verde").slice(0, 4);
    const llenos = lista.filter(x => x.est === "rojo").slice(0, 3);
    const nombresV = verdes.map(x => x.s.nombre);
    const nombresR = llenos.map(x => x.s.nombre);
    if (verdes[0]) acciones.push({ nombre: "abrir_ficha", args: { sitio_id: verdes[0].s.id } });
    return {
      respuesta: en
        ? `Crowded now (simulated): ${nombresR.join(", ") || "none"}. Quieter alternatives: ${nombresV.join(", ")}.`
        : `Ahora van llenos (simulado): ${nombresR.join(", ") || "ninguno"}. Alternativas más tranquilas: ${nombresV.join(", ")}.`,
      acciones, intencion
    };
  }
  if (intencion === "eventos") {
    const evs = (estado.eventos || []).filter(e => e.fecha === estado.fecha).slice(0, 4);
    const txt = evs.map(e => `${e.nombre} (${String(e.hora_inicio ?? "").padStart(2, "0")}:00)`).join("; ");
    return {
      respuesta: en
        ? `Events today (simulated, Colombia vs Japan World Cup day): ${txt || "none listed"}.`
        : `Eventos de hoy (simulado, día Mundial Colombia vs Japón): ${txt || "ninguno listado"}.`,
      acciones, intencion
    };
  }
  if (intencion === "accesible") {
    const acc = lista.filter(x => x.s.accesible).slice(0, 5);
    if (acc[0]) acciones.push({ nombre: "buscar_sitios", args: { accesible: true } });
    return {
      respuesta: en
        ? `Accessible places: ${acc.map(x => x.s.nombre).join(", ")}.`
        : `Sitios accesibles: ${acc.map(x => x.s.nombre).join(", ")}.`,
      acciones, intencion
    };
  }
  if (intencion === "ruta") {
    const sel = estado.sitioSeleccionado && lista.find(x => x.s.id === estado.sitioSeleccionado);
    const dest = sel ? sel.s : lista.find(x => x.s.id === "gran-malecon-del-rio")?.s;
    if (dest) acciones.push({ nombre: "ruta", args: { origen: "mi_ubicacion", destino: dest.id, modo: "pie" } });
    return {
      respuesta: en
        ? "I draw the walking route (OSRM) from your location (or the city center) to that site."
        : "Trazo la ruta a pie (OSRM) desde tu ubicación (o el centro) hasta ese sitio.",
      acciones, intencion
    };
  }
  if (intencion === "itinerario") {
    const q = texto.toLowerCase();
    const evita = /evita|multitud|lleno|tarde/.test(q);
    const tarde = /tarde|afternoon|15|16|17/.test(q);
    const hora0 = tarde ? 15 : 9;
    const prefer = lista
      .filter(x => x.s && (evita ? x.est === "verde" : x.est !== "rojo"))
      .filter(x => !["compras"].includes(x.s.categoria) || x.est === "verde")
      .slice(0, 8);
    const cats = estado.guiaItin?.gustos || [];
    const acc = estado.guiaItin?.accesible;
    let pool = prefer;
    if (cats.length) pool = pool.filter(x => cats.includes(x.s.categoria)) || prefer;
    if (acc) pool = pool.filter(x => x.s.accesible);
    const picks = [];
    const used = new Set();
    for (const x of pool) {
      if (used.has(x.s.id)) continue;
      used.add(x.s.id);
      picks.push(x);
      if (picks.length >= 4) break;
    }
    if (picks.length < 3) {
      for (const x of lista.filter(z => z.est === "verde")) {
        if (used.has(x.s.id)) continue;
        used.add(x.s.id);
        picks.push(x);
        if (picks.length >= 4) break;
      }
    }
    const lineas = picks.map((x, i) =>
      `${hora0 + i * 2}:00 · ${x.s.nombre} (${ocupTexto(x.est)})`
    );
    acciones.push({ nombre: "armar_itinerario", args: { sitios_ids: picks.map(x => x.s.id) } });
    return {
      respuesta: en
        ? `Afternoon plan avoiding crowds (simulated occupancy): ${lineas.join("; ")}. I draw the walking route on the map.`
        : `Plan para la tarde evitando multitudes (ocupación simulada): ${lineas.join("; ")}. Dibujo la ruta peatonal en el mapa.`,
      acciones, intencion
    };
  }
  return null;
}

function avanzarGuia(texto) {
  if (estado.vista !== "agente") return null;
  const g = estado.guiaItin || { paso: 0 };
  const q = (texto || "").toLowerCase();
  const en = getIdioma() === "en";
  if (g.paso === 0) {
    g.paso = 1;
    estado.guiaItin = g;
    return en
      ? "How much time do you have? (morning, afternoon, full day)"
      : "¿Cuánto tiempo tienes? (mañana, tarde, día completo)";
  }
  if (g.paso === 1) {
    g.tiempo = /mañana|morning/.test(q) ? "manana" : /tarde|afternoon/.test(q) ? "tarde" : "dia";
    g.paso = 2;
    estado.guiaItin = g;
    return en
      ? "What do you feel like? Culture, food, beach, parks, carnival…"
      : "¿Qué te apetece? Cultura, comida, playa, parques, carnaval…";
  }
  if (g.paso === 2) {
    const cats = [];
    if (/gastro|comida|food|comer/.test(q)) cats.push("gastronomico");
    if (/cultur/.test(q)) cats.push("cultural");
    if (/playa|beach/.test(q)) cats.push("playa");
    if (/parque|natur/.test(q)) cats.push("parque", "natural");
    if (/carnaval/.test(q)) cats.push("carnaval");
    g.gustos = cats;
    g.paso = 3;
    estado.guiaItin = g;
    return en ? "Do you need accessibility (ramps, wheelchair)?" : "¿Necesitas accesibilidad (rampas, silla de ruedas)?";
  }
  if (g.paso === 3) {
    g.accesible = /s[ií]|yes|acces/.test(q) && !/no\b/.test(q);
    g.paso = 4;
    estado.guiaItin = g;
    return en ? "Rough budget in COP? (low, medium, no limit)" : "¿Presupuesto aproximado en COP? (bajo, medio, sin tope)";
  }
  if (g.paso === 4) {
    g.presupuesto = /bajo|low/.test(q) ? 80000 : /sin tope|no limit|alto/.test(q) ? 900000 : 300000;
    g.paso = 5;
    estado.guiaItin = g;
    return null;
  }
  return null;
}

export async function enviarChat(texto) {
  const input = $("chat-input");
  const crudo = recortarTexto(texto ?? (input ? input.value : ""), MAX_CARACTERES);
  if (!crudo) return;
  if (input) input.value = "";
  estado.mensajes.push({ rol: "usuario", texto: crudo });
  pintarChat();

  const idiomaMsg = detectarIdioma(crudo, estado.idioma || "es");
  const accDemo = interpretarAccionChat(crudo);
  if (accDemo) {
    const resumen = await ejecutarAccion(accDemo.nombre, accDemo.args);
    await publicarAgente(resumen, [accDemo], false, idiomaMsg);
    return;
  }

  const guiaMsg = avanzarGuia(crudo);
  if (guiaMsg) {
    await publicarAgente(guiaMsg, [], true, idiomaMsg);
    return;
  }

  const intencion = detectarIntencion(crudo);
  let r = null;
  if (intencion === "inyeccion" || intencion === "opinion") {
    r = await responderDeterminista(intencion, crudo, idiomaMsg);
  } else if (intencion && idiomaMsg === "es") {
    r = await responderDeterminista(intencion, crudo, "es");
  }
  if (!r) {
    try {
      const paraModelo = estado.mensajes.map((m) => (
        m.rol === "usuario" ? { ...m, texto: anonimizar(recortarTexto(m.texto)) } : m
      ));
      r = await chatAgente({
        mensajes: paraModelo,
        idioma: idiomaMsg,
        hora: estado.hora,
        fecha: estado.fecha,
        sitio: estado.sitioSeleccionado
      });
    } catch (e) {
      r = await responderDeterminista(intencion || "itinerario", crudo, idiomaMsg);
      if (!r) {
        r = {
          respuesta: idiomaMsg === "en"
            ? "I could not reach the assistant. Try: what to do today, where to eat, avoid crowds."
            : "No pude contactar al asistente. Prueba: qué hago hoy, dónde como, evita multitudes.",
          acciones: [],
          idioma: idiomaMsg
        };
      }
    }
  }

  if (r.voz) emit("voces-nueva", r.voz);
  const idiomaResp = normalizarIdioma(r.idioma || idiomaMsg);
  await publicarAgente(r.respuesta || "", r.acciones || [], true, idiomaResp);
}

async function publicarAgente(texto, acciones, ejecutar = true, idioma = "es") {
  const limpio = quitarCjk(texto);
  estado.mensajes.push({
    rol: "agente",
    texto: "",
    acciones: acciones || []
  });
  pintarChat();
  const hablarP = hablarRespuesta(limpio, idioma);
  const escribirP = escribirUltimo(limpio);
  if (ejecutar) await aplicarAcciones(acciones || []);
  await Promise.all([hablarP, escribirP]);
  pintarChat();
}

async function escribirUltimo(texto) {
  const msg = estado.mensajes[estado.mensajes.length - 1];
  if (!msg) return;
  if (!texto) {
    msg.texto = "";
    pintarChat();
    return;
  }
  const paso = Math.max(1, Math.ceil(texto.length / 80));
  for (let i = 0; i < texto.length; i += paso) {
    msg.texto = texto.slice(0, i + paso);
    pintarChat();
    await new Promise((r) => setTimeout(r, 22));
  }
  msg.texto = texto;
  pintarChat();
}

async function aplicarAcciones(acciones) {
  for (const a of acciones) {
    const nombre = a.nombre || a.tipo;
    const args = a.args || a.payload || {};
    if (!nombre) continue;
    await ejecutarAccion(nombre, args);
  }
}

export function pintarChat() {
  const hist = $("chat-hist");
  if (!hist) return;
  hist.innerHTML = estado.mensajes.map(m => {
    const rol = m.rol === "usuario" ? "usuario" : "agente";
    let extra = "";
    if (m.acciones && m.acciones.length) {
      extra = `<div class="chat-acciones">${m.acciones.map(a => {
        const tipo = a.nombre || a.tipo;
        const p = a.args || a.payload || {};
        const packed = encodeURIComponent(JSON.stringify({ nombre: tipo, args: p }));
        let etiqueta = "Hacer de nuevo";
        if (tipo === "abrir_ficha" || tipo === "mostrar_sitio") etiqueta = t("chat.verSitio");
        else if (tipo === "ruta_gastronomica" || tipo === "ruta_gastro") etiqueta = t("gastro.titulo");
        else if (tipo === "armar_itinerario" || tipo === "dibujar_itinerario") etiqueta = t("ag.verMapa");
        else if (tipo === "ruta") etiqueta = t("ruta.titulo");
        else if (tipo === "buscar_sitios") etiqueta = "Ver en el mapa";
        else if (tipo === "mostrar_vista") etiqueta = "Abrir vista";
        return `<button type="button" class="btn-chat-act" data-act="${packed}">${escaparHtml(etiqueta)}</button>`;
      }).join("")}</div>`;
    }
    return `<div class="msg ${rol}">${escaparHtml(quitarCjk(m.texto))}${extra}</div>`;
  }).join("");
  hist.querySelectorAll("[data-act]").forEach(b => {
    b.addEventListener("click", () => {
      try {
        const a = JSON.parse(decodeURIComponent(b.dataset.act));
        ejecutarAccion(a.nombre, a.args || {});
      } catch (e) { /* ignore */ }
    });
  });
  hist.scrollTop = hist.scrollHeight;
}

export function conectarChat() {
  pintarChipsChat();
  const enviar = $("chat-enviar");
  const input = $("chat-input");
  if (enviar) enviar.addEventListener("click", () => enviarChat());
  if (input) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); enviarChat(); }
    });
    input.maxLength = MAX_CARACTERES;
  }
  const fab = $("btn-chat-fab");
  if (fab) fab.addEventListener("click", abrirChat);
  const mini = $("chat-min");
  if (mini) mini.addEventListener("click", minimizarChat);
  if (!estado.mensajes.length) {
    estado.mensajes.push({
      rol: "agente",
      texto: getIdioma() === "en"
        ? "Hi, I am ArenAI. Ask me for a plan, a place to eat, or tell us how the city treated you."
        : "Hola, soy ArenAI. Pídeme un plan, un lugar para comer o cuéntanos cómo te trató la ciudad."
    });
    pintarChat();
  }
}

export { INTENCIONES, RE_INYECCION, ocupTexto };
