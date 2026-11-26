// ArenAI · capa de eventos y cierres de vias (Fase 2, anexo de David)
// Los eventos traen su color por semaforo segun el impacto previsto.

import { RGB_ESTADO } from "./config.js";
import { estado, on, emit } from "./state.js";
import { getEventos, getCierres } from "./api.js";

// deck.gl se carga por CDN como global de la pagina
const deckgl = window.deck;

const ICONO_EVENTO = "🎪";
const COLOR_CIERRE = [214, 40, 40, 235];

let overlayEventos = null;
let overlayCierres = null;
let eventosCargados = [];
let cierresCargados = { type: "FeatureCollection", features: [] };

/** Punto de un evento con su circulo de influencia */
function puntosEvento() {
  const fecha = estado.fecha;
  const hora = estado.hora;
  return eventosCargados
    .filter(e => e.fecha === fecha)
    .filter(e => {
      const hIni = e.hora_inicio ?? 0;
      const hFin = e.hora_fin ?? 24;
      if (hFin < hIni) return hora >= hIni || hora < hFin;   // cruza medianoche
      return hora >= hIni - 1 && hora <= hFin;
    })
    .map(e => ({
      id: e.id,
      posicion: [e.lng, e.lat],
      radio: e.radio_influencia_m || 1200,
      color: RGB_ESTADO[e.impacto] || RGB_ESTADO.sin_datos,
      nombre: e.nombre,
      tipo: e.tipo,
      fecha: e.fecha,
      hora_inicio: e.hora_inicio,
      hora_fin: e.hora_fin,
      asistentes: e.asistentes_estimados,
      sitio_nombre: e.sitio_nombre,
      aproximado: e.aproximado !== false
    }));
}

/** Cierres vigentes a la fecha y hora actuales */
function cierresVigentes() {
  const fecha = estado.fecha;
  const hora = estado.hora;
  return cierresCargados.features.filter(f => {
    const p = f.properties || {};
    const ini = new Date(p.inicio);
    const fin = new Date(p.fin);
    const momento = new Date(`${fecha}T${String(hora).padStart(2, "0")}:00:00`);
    // un cierre que cruza medianoche sigue vigente
    return momento >= ini && momento <= fin;
  });
}

/** Capas deck.gl de eventos y cierres (se agregan al overlay principal) */
export function capasExtras() {
  const capas = [];

  if (estado.capas.eventos) {
    const pts = puntosEvento();
    // circulo de influencia
    capas.push(new deckgl.ScatterplotLayer({
      id: "evento-zona",
      data: pts,
      getPosition: d => d.posicion,
      getRadius: d => d.radio,
      radiusUnits: "meters",
      filled: true,
      stroked: true,
      getFillColor: d => [d.color[0], d.color[1], d.color[2], 55],
      getLineColor: d => d.color,
      lineWidthMinPixels: 2,
      pickable: true
    }));
    // marcador del evento
    capas.push(new deckgl.ScatterplotLayer({
      id: "evento-marcador",
      data: pts,
      getPosition: d => d.posicion,
      getRadius: 260,
      radiusUnits: "meters",
      getFillColor: d => d.color,
      getLineColor: [22, 22, 26, 235],
      lineWidthMinPixels: 2,
      stroked: true,
      pickable: true
    }));
    capas.push(new deckgl.TextLayer({
      id: "evento-texto",
      data: pts,
      getPosition: d => d.posicion,
      getText: d => `${ICONO_EVENTO} ${d.nombre}`,
      getSize: 12,
      getColor: [22, 22, 26, 255],
      getPixelOffset: [0, -20],
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 700,
      characterSet: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZáéíóúÁÉÍÓÚñÑüÜ¿¡°· -.,()🎪",
      billboard: true,
      pickable: false
    }));
  }

  if (estado.capas.cierres) {
    const feats = cierresVigentes().map(f => ({
      path: (f.geometry?.coordinates || []).map(c => [c[0], c[1]]),
      props: f.properties || {}
    }));
    capas.push(new deckgl.PathLayer({
      id: "cierres-via",
      data: feats,
      getPath: d => d.path,
      getColor: COLOR_CIERRE,
      getWidth: 5,
      widthUnits: "pixels",
      widthMinPixels: 3,
      jointRounded: true,
      capRounded: true,
      dashJustified: true,
      getDashArray: [12, 8],
      dashGapPx: 6,
      pickable: true
    }));
  }
  return capas;
}

/** Carga eventos y cierres del backend (o del mock si no responde) */
export async function cargarEventosYCierres() {
  try {
    const r = await getEventos({ desde: estado.fecha, hasta: "2027-12-31" });
    eventosCargados = r.eventos || [];
    estado.eventos = eventosCargados;
  } catch (e) {
    console.warn("[eventos] no se pudieron cargar:", e.message);
    eventosCargados = [];
  }
  try {
    cierresCargados = await getCierres({ fecha: estado.fecha, hora: estado.hora });
  } catch (e) {
    console.warn("[cierres] no se pudieron cargar:", e.message);
    cierresCargados = { type: "FeatureCollection", features: [] };
  }
  emit("eventos-cargados");
}

/** Vuelve a pedir los cierres cuando cambia la fecha o la hora */
export async function recargarCierres() {
  try {
    cierresCargados = await getCierres({ fecha: estado.fecha, hora: estado.hora });
  } catch (e) { /* se mantiene lo anterior */ }
  emit("eventos-cargados");
}

export function getEventosCargados() { return eventosCargados; }
export function getCierresVigentes() { return cierresVigentes(); }

/** Popup con el detalle de un evento */
export function detalleEvento(e) {
  const hIni = String(e.hora_inicio ?? 0).padStart(2, "0");
  const hFin = String(e.hora_fin ?? 24).padStart(2, "0");
  return `<div style="font-weight:700;font-size:12px;margin-bottom:3px;color:#16161A">${ICONO_EVENTO} ${e.nombre}</div>
    <div style="font-size:11px;color:#8A6A00">${e.tipo} · ${e.fecha}</div>
    <div style="font-size:11px;margin-top:4px;color:#16161A">Horario <b>${hIni}:00 - ${hFin}:00</b></div>
    ${e.sitio_nombre ? `<div style="font-size:11px;color:#16161A">Sitio <b>${e.sitio_nombre}</b></div>` : ""}
    <div style="font-size:11px;color:#16161A">Asistencia estimada <b>${Number(e.asistentes || 0).toLocaleString("es-CO")}</b></div>
    <div style="font-size:11px;margin-top:3px;color:${e.impacto === "rojo" ? "#D62828" : e.impacto === "amarillo" ? "#9A7200" : "#1F7A3A"};font-weight:700;text-transform:uppercase">impacto ${e.impacto || "verde"}</div>
    <div style="font-size:9.5px;color:#6E6E78;margin-top:4px">aproximado · datos simulados</div>`;
}

/** Popup con el detalle de un cierre de via */
export function detalleCierre(props) {
  return `<div style="font-weight:700;font-size:12px;margin-bottom:3px;color:#16161A">🚧 ${props.nombre_via}</div>
    <div style="font-size:11px;color:#D62828;font-weight:700;text-transform:uppercase">cierre ${props.tipo}</div>
    <div style="font-size:11px;margin-top:4px;color:#16161A">Horario <b>${String(props.inicio).slice(11, 16)} - ${String(props.fin).slice(11, 16)}</b></div>
    ${props.desvio_sugerido ? `<div style="font-size:11px;margin-top:4px;color:#16161A">Desvio: ${props.desvio_sugerido}</div>` : ""}
    <div style="font-size:9.5px;color:#6E6E78;margin-top:4px">aproximado · trazo estimado</div>`;
}
