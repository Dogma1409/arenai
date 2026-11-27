// ArenAI · agente.js — Planea tu itinerario + chat
import { CATEGORIAS } from "./config.js";
import { estado, emit } from "./state.js";
import { planearItinerario, chatAgente } from "./api.js";
import { anonimizar, recortarTexto, escaparHtml } from "./mocks.js";
import { t, getIdioma } from "./i18n.js";
import { enfocarSitio } from "./map.js";
import { elegirRutaGastro } from "./gastro.js";
import { verItinerarioUsuario } from "./rutas.js";

const $ = (id) => document.getElementById(id);

export function pintarCategoriasItinerario() {
  const cont = $("it-categorias");
  if (cont.childElementCount) return;
  cont.innerHTML = "";
  for (const [id, def] of Object.entries(CATEGORIAS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-cat";
    b.dataset.cat = id;
    b.setAttribute("aria-pressed", "false");
    b.innerHTML = `<span class="punto" style="background:${def.color}"></span>${def.icono} ${def.nombre}`;
    b.addEventListener("click", () => {
      const on = b.getAttribute("aria-pressed") === "true";
      b.setAttribute("aria-pressed", String(!on));
    });
    cont.appendChild(b);
  }
}

export function pintarHorasInicio() {
  const sel = $("it-hora");
  if (sel.childElementCount) return;
  sel.innerHTML = "";
  for (let h = 7; h <= 16; h++) {
    const o = document.createElement("option");
    o.value = h;
    o.textContent = `${String(h).padStart(2, "0")}:00`;
    sel.appendChild(o);
  }
  sel.value = 9;
}

export async function generarItinerario(ev) {
  if (ev) ev.preventDefault();
  const btn = $("it-generar");
  btn.disabled = true;
  $("it-generar-txt").textContent = t("ag.generando");

  const cats = [...document.querySelectorAll("#it-categorias .chip-cat[aria-pressed='true']")].map(b => b.dataset.cat);
  const form = {
    dias: Number($("it-dias").value),
    presupuesto: Number($("it-presupuesto").value),
    categorias: cats,
    compania: $("it-compania").value,
    idioma: $("it-idioma").value,
    accesible: $("it-accesible").checked,
    ritmo: $("it-ritmo").value,
    horaInicio: Number($("it-hora").value),
    escenario: estado.escenario,
    fecha: estado.fecha
  };

  try {
    const it = await planearItinerario(form);
    estado.itinerario = it;
    pintarItinerario(it);
  } catch (e) {
    $("itinerario").innerHTML = `<p style="font-size:11px;color:var(--rojo)">${e.message}</p>`;
  } finally {
    btn.disabled = false;
    $("it-generar-txt").textContent = t("ag.generar");
  }
}

function colorEstado(e) {
  return e === "rojo" ? "var(--rojo)" : e === "amarillo" ? "var(--amarillo)" : "var(--verde)";
}

export function pintarItinerario(it) {
  const cont = $("itinerario");
  $("it-resultado-bloque").style.display = "";
  if (!it || !it.dias || !it.dias.length) {
    cont.innerHTML = `<p style="font-size:11.5px;color:var(--muted-2)">${t("ag.vacio")}</p>`;
    return;
  }
  const nombreDe = (id) => estado.sitios.find(s => s.id === id)?.nombre || id;

  cont.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:11px">
      <div style="font-size:12px"><b>${t("ag.costoTotal")}:</b> ${Math.round(it.costo_total_cop).toLocaleString("es-CO")} COP</div>
      <div style="display:flex;gap:6px">
        <button class="btn-accion" id="it-ver-mapa" style="width:auto;padding:7px 10px"><span>${t("ag.verMapa")}</span></button>
        <button class="btn-accion" id="it-descargar" style="width:auto;padding:7px 10px"><span>${t("ag.descargar")}</span></button>
      </div>
    </div>
    ${it.dias.map(d => `
      <div class="it-dia">
        <h3>Dia ${d.dia}</h3>
        ${d.items.map((it2, i) => `
          <div class="it-item">
            <div class="it-hora">${String(it2.hora).padStart(2, "0")}:00</div>
            <div class="it-cuerpo">
              <div class="nom">${nombreDe(it2.sitio_id)}</div>
              <div style="margin-top:3px"><span class="badge-estado ${it2.estado_prediccion}" style="color:${colorEstado(it2.estado_prediccion)};background:${colorEstado(it2.estado_prediccion)}22">${it2.estado_prediccion}</span></div>
              <div class="mot">${it2.motivo}</div>
              ${it2.costo_cop ? `<div class="costo">${Math.round(it2.costo_cop).toLocaleString("es-CO")} COP</div>` : `<div class="costo">Gratis</div>`}
              ${it2.reemplazo_de ? `<div class="it-reemplazo">${t("ag.reemplazo", { de: nombreDe(it2.reemplazo_de.sitio_id), a: nombreDe(it2.sitio_id) })}</div>` : ""}
            </div>
          </div>
          ${d.tramos && d.tramos[i] ? `<div class="it-tramo">-> ${t("ag.tramo")}: ${d.tramos[i].modo === "a_pie" ? t("ag.modo.a_pie") : t("ag.modo.transmetro_taxi")} · ${(d.tramos[i].distancia_m / 1000).toFixed(1)} km</div>` : ""}
        `).join("")}
      </div>`).join("")}
    ${it.notas && it.notas.length ? `<div class="it-dia"><h3>${t("ag.notas")}</h3>${it.notas.map(n => `<div style="font-size:11px;color:var(--muted)">• ${n}</div>`).join("")}</div>` : ""}`;

  $("it-ver-mapa").addEventListener("click", () => verEnMapa(it));
  $("it-descargar").addEventListener("click", () => descargar(it, nombreDe));
}

/** Dibuja el recorrido en el mapa por calles (OSRM), sin lineas rectas. */
export async function verEnMapa(it) {
  if (!it) return;
  const vistos = new Set();
  const sitios = [];
  for (const d of it.dias) {
    for (const it2 of d.items) {
      const s = estado.sitios.find(x => x.id === it2.sitio_id);
      if (s && !vistos.has(s.id)) {
        vistos.add(s.id);
        sitios.push(s);
      }
    }
  }
  if (!sitios.length) return;
  estado.paradasItinerario = sitios;
  emit("ir-al-mapa");
  await verItinerarioUsuario();
}

function descargar(it, nombreDe) {
  const lineas = [`ArenAI · itinerario (simulado)`, `Fecha: ${estado.fecha} · Escenario: ${estado.escenario}`, `Costo total: ${it.costo_total_cop} COP`, ""];
  for (const d of it.dias) {
    lineas.push(`DIA ${d.dia}`);
    for (const it2 of d.items) {
      lineas.push(`  ${String(it2.hora).padStart(2, "0")}:00  ${nombreDe(it2.sitio_id)}  [${it2.estado_prediccion}]  ${it2.costo_cop} COP`);
      lineas.push(`      ${it2.motivo}`);
      if (it2.reemplazo_de) lineas.push(`      Cambio: ${nombreDe(it2.reemplazo_de.sitio_id)} -> ${nombreDe(it2.sitio_id)} (${it2.reemplazo_de.razon})`);
    }
    lineas.push("");
  }
  if (it.notas?.length) { lineas.push("Notas:"); it.notas.forEach(n => lineas.push(`  - ${n}`)); }
  const blob = new Blob([lineas.join("\n")], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `arenai-itinerario-${estado.fecha}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
  emit("toast", t("ag.descargado"));
}

// ============================================================
// CHAT
// ============================================================
export async function enviarChat(texto) {
  const input = $("chat-input");
  const pregunta = recortarTexto(texto ?? input.value);
  if (!pregunta) return;
  input.value = "";

  estado.mensajes.push({ rol: "usuario", texto: pregunta });
  pintarChat();
  const hist = $("chat-hist");
  hist.innerHTML += `<div class="msg agente"><span style="color:var(--muted-2)">…</span></div>`;
  hist.scrollTop = hist.scrollHeight;

  try {
    const paraModelo = estado.mensajes.map((m) => (
      m.rol === "usuario" ? { ...m, texto: anonimizar(recortarTexto(m.texto)) } : m
    ));
    const r = await chatAgente({
      mensajes: paraModelo,
      idioma: estado.idioma,
      hora: estado.hora,
      fecha: estado.fecha,
      sitio: estado.sitioSeleccionado
    });
    estado.mensajes.push({ rol: "agente", texto: r.respuesta });
    if (r.voz) emit("voces-nueva", r.voz);
    // acciones: mostrar sitio o ruta
    for (const a of r.acciones || []) {
      if (a.tipo === "mostrar_sitio" && a.payload?.sitio_id) {
        enfocarSitio(a.payload.sitio_id);
        emit("sitio-click", a.payload.sitio_id);
        emit("ir-al-mapa");
      }
      if (a.tipo === "ruta_gastro" && a.payload?.id) {
        await elegirRutaGastro(a.payload.id);
      }
    }
  } catch (e) {
    estado.mensajes.push({ rol: "agente", texto: "No pude responder ahora. Intenta de nuevo." });
  }
  pintarChat();
}

export function pintarChat() {
  const hist = $("chat-hist");
  hist.innerHTML = estado.mensajes.map(m =>
    `<div class="msg ${m.rol === "usuario" ? "usuario" : "agente"}">${escaparHtml(m.texto)}</div>`
  ).join("");
  hist.scrollTop = hist.scrollHeight;
}

/** Detecta idioma del texto para responder en el idioma en que le hablan */
export function detectarIdioma(texto) {
  const en = (texto || "").toLowerCase();
  const palabras = ["the", "where", "what", "beach", "food", "how", "when", "which", "i", "to", "plan", "visit"];
  const palabrasEs = ["donde", "que", "como", "cuando", "cual", "quiero", "visitar", "comer", "playa", "sitio"];
  const nEn = palabras.filter(p => new RegExp(`\\b${p}\\b`, "i").test(en)).length;
  const nEs = palabrasEs.filter(p => en.includes(p)).length;
  if (nEn > nEs) return "en";
  if (nEs > nEn) return "es";
  return null;
}
