// ArenAI · api.js — UNICA puerta de datos
// Decide mock o backend por funcion. Si el backend falla, cae al mock y
// avisa con el evento 'arenai:offline'. Las fases 2-5 solo cambian esto.

import { USE_MOCKS, API_BASE, MOCK_OVERRIDES } from "./config.js";
import { mocks } from "./mocks.js";

const offlineListeners = new Set();
export function onOffline(fn) { offlineListeners.add(fn); return () => offlineListeners.delete(fn); }
function avisarOffline() {
  for (const fn of offlineListeners) { try { fn(); } catch (e) { console.warn(e); } }
}

// ¿esta funcion en modo mock?
function esMock(nombre) {
  if (USE_MOCKS) return true;
  if (Object.prototype.hasOwnProperty.call(MOCK_OVERRIDES, nombre)) return MOCK_OVERRIDES[nombre];
  return false;
}

// Llama al backend y cae al mock si falla
async function conBackend(nombre, ruta, opciones) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(`${API_BASE}${ruta}`, { ...opciones, signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn(`[arenai] ${nombre} sin backend (${err.message}); uso mock.`);
    avisarOffline();
    return mocks[nombre](...(opciones && opciones.__args ? opciones.__args : []));
  }
}

const qs = (obj) => new URLSearchParams(
  Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "")
).toString();

/** getSitios({categorias, accesible}) -> {sitios:[Sitio]} */
export async function getSitios(filtros = {}) {
  if (esMock("getSitios")) return mocks.getSitios(filtros);
  return conBackend("getSitios", `/sitios?${qs({
    categorias: Array.isArray(filtros.categorias) ? filtros.categorias.join(",") : filtros.categorias,
    accesible: filtros.accesible ? "true" : ""
  })}`);
}

/** getPrediccion({hora, fecha, escenario}) -> {hora,fecha,escenario,simulado,sitios:[...]} */
export async function getPrediccion(params = {}) {
  if (esMock("getPrediccion")) return mocks.getPrediccion(params);
  return conBackend("getPrediccion", `/prediccion?${qs(params)}`);
}

/** getSerie({sitioId, fecha, escenario}) -> {sitio_id, puntos:[24]} */
export async function getSerie(params = {}) {
  if (esMock("getSerie")) return mocks.getSerie(params);
  return conBackend("getSerie", `/prediccion/serie?${qs({
    sitio_id: params.sitioId, fecha: params.fecha, escenario: params.escenario
  })}`);
}

/** getKpis({hora, escenario}) -> {visitantes_estimados, sitios_rojo, ...} */
export async function getKpis(params = {}) {
  if (esMock("getKpis")) return mocks.getKpis(params);
  return conBackend("getKpis", `/kpis?${qs(params)}`);
}

/** getAlertas({hora, escenario}) -> {alertas:[...]} */
export async function getAlertas(params = {}) {
  if (esMock("getAlertas")) return mocks.getAlertas(params);
  return conBackend("getAlertas", `/alertas?${qs(params)}`);
}

/** atenderAlerta(id) -> {id, estado:"atendida"} */
export async function atenderAlerta(id) {
  if (esMock("atenderAlerta")) return mocks.atenderAlerta(id);
  return conBackend("atenderAlerta", `/alertas/${encodeURIComponent(id)}`, { method: "PATCH" });
}

/** preguntarNL(texto) -> {pregunta,respuesta,sql,filas,fuente} */
export async function preguntarNL(texto) {
  if (esMock("preguntarNL")) return mocks.preguntarNL(texto);
  return conBackend("preguntarNL", "/nl", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texto })
  });
}

/** planearItinerario(form) -> itinerario completo */
export async function planearItinerario(form) {
  if (esMock("planearItinerario")) return mocks.planearItinerario(form);
  return conBackend("planearItinerario", "/agente/itinerario", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form)
  });
}

/** chatAgente({mensajes, idioma}) -> {respuesta,idioma,acciones} */
export async function chatAgente(params = {}) {
  if (esMock("chatAgente")) return mocks.chatAgente(params);
  return conBackend("chatAgente", "/agente/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params)
  });
}

/** getRuta({origenId, destinoId}) -> ruta a pie */
export async function getRuta(params = {}) {
  if (esMock("getRuta")) return mocks.getRuta(params);
  return conBackend("getRuta", `/rutas?${qs({ origen: params.origenId, destino: params.destinoId })}`);
}

/** getNegocios(sitioId) -> {negocios:[Negocio]} */
export async function getNegocios(sitioId) {
  if (esMock("getNegocios")) return mocks.getNegocios(sitioId);
  return conBackend("getNegocios", `/sitios/${encodeURIComponent(sitioId)}/negocios`);
}

/** getReciclaje() -> {puntos:[PuntoReciclaje]} */
export async function getReciclaje() {
  if (esMock("getReciclaje")) return mocks.getReciclaje();
  return conBackend("getReciclaje", "/reciclaje");
}

/** transcribir(blob) -> {texto, idioma} */
export async function transcribir(blob) {
  if (esMock("transcribir")) return mocks.transcribir(blob);
  const fd = new FormData();
  fd.append("audio", blob, "audio.webm");
  return conBackend("transcribir", "/voz/transcribir", { method: "POST", body: fd });
}
