// ArenAI · map.js — MapLibre GL JS + deck.gl (Fase 1)
// Iconos flotantes por sitio con aro de semaforo. Satelite Esri a viewport completo.

import { MAPA, RGB_ESTADO, CATEGORIAS } from "./config.js";
import { estado, on, emit } from "./state.js";
import { getSitios, getReciclaje } from "./api.js";
import { capasExtras, detalleEvento, detalleCierre } from "./eventos.js";

const maplibregl = window.maplibregl;
const deckgl = window.deck;

export let mapa = null;
export let overlay = null;

let datosCapas = { negocios: [], reciclaje: [], transmetro: [], parqueaderos: [], zonas: [] };
let datosSitios = [];
let prediccionActual = null;
let alternativaIds = new Set();
let hoverId = null;
let mapaIconos = {};
let pinesEmoji = {};

const TILE_ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SRC_SAT = "esri-world-imagery";
const LYR_SAT = "esri-world-imagery";

const ICON_PX = 48;
const ARO_M = 32;
const AREA_SEL_M = 110;

let tiempo0 = performance.now();
let tiempoAnim = 0;
let animFrame = null;
let ultimoTick = performance.now();
let framesLentos = 0;
let soloZoomAlto = false;

// ---------- helpers ----------
function colorHexCat(cat) {
  const c = CATEGORIAS[cat];
  return c ? c.color : "#1D6FA3";
}
function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 235];
}

function faseSitio(id) {
  let h = 0;
  const s = String(id || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return (h % 6283) / 1000;
}

function zFlotante(id) {
  return 78 + 16 * Math.sin(Math.PI * tiempoAnim + faseSitio(id));
}

function colorSemaforo(estadoSitio, pulso) {
  const base = RGB_ESTADO[estadoSitio] || RGB_ESTADO.sin_datos;
  const c = [base[0], base[1], base[2], base[3]];
  if (estadoSitio === "rojo" && pulso) {
    const p = 0.5 + 0.5 * Math.sin(Math.PI * tiempoAnim);
    c[3] = Math.round(160 + 90 * p);
  }
  return c;
}

function pinEmojiUrl(emoji) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#16161A";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(64, 56, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(28, 90);
  ctx.lineTo(64, 152);
  ctx.lineTo(100, 90);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.font = "56px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(emoji || "📍", 64, 58);
  return c.toDataURL("image/png");
}

const iconosListos = {};

function cargarUnaImagen(url) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => resolve({ url, width: im.naturalWidth || 128, height: im.naturalHeight || 128, anchorY: im.naturalHeight || 128 });
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

async function precargarIconos() {
  const entradas = Object.entries(mapaIconos || {});
  await Promise.all(entradas.map(async ([id, archivo]) => {
    const icono = await cargarUnaImagen(`./assets/iconos/${archivo}`);
    if (icono) iconosListos[id] = icono;
  }));
}

function iconoDe(id, categoria) {
  if (iconosListos[id]) return iconosListos[id];
  const archivo = mapaIconos[id];
  if (archivo) {
    return { url: `./assets/iconos/${archivo}`, width: 128, height: 64, anchorY: 64 };
  }
  if (!pinesEmoji[categoria]) {
    const emoji = (CATEGORIAS[categoria] && CATEGORIAS[categoria].icono) || "📍";
    pinesEmoji[categoria] = { url: pinEmojiUrl(emoji), width: 128, height: 160, anchorY: 160 };
  }
  return pinesEmoji[categoria];
}

/** Sitios visibles aplicando filtros de categoria y accesibilidad */
export function sitiosVisibles() {
  if (estado.categorias.has("__ninguna__")) return [];
  return datosSitios.filter(s => {
    if (estado.categorias.size && !estado.categorias.has(s.categoria)) return false;
    if (estado.soloAccesibles && !s.accesible) return false;
    return true;
  });
}

function sitioEsProx(s) {
  const capa = String(s.capa || "").toLowerCase();
  const est = String(s.estado || "").toLowerCase();
  return capa === "proximamente" || est === "apertura_gradual" || est === "en_obra" || est === "planeado";
}

function agruparFilas(filas, zoom) {
  if (zoom >= 13.6 || filas.length < 12) {
    return { puntos: filas, clusters: [] };
  }
  const cell = zoom >= 12.8 ? 0.012 : 0.022;
  const grupos = new Map();
  for (const f of filas) {
    const k = `${Math.round(f.posicion[1] / cell)}_${Math.round(f.posicion[0] / cell)}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(f);
  }
  const puntos = [];
  const clusters = [];
  for (const g of grupos.values()) {
    if (g.length === 1) { puntos.push(g[0]); continue; }
    const lng = g.reduce((s, x) => s + x.posicion[0], 0) / g.length;
    const lat = g.reduce((s, x) => s + x.posicion[1], 0) / g.length;
    clusters.push({
      id: `cluster-${g[0].id}`,
      posicion: [lng, lat],
      n: g.length,
      ids: g.map(x => x.id),
      color: [214, 40, 40, 230]
    });
  }
  return { puntos, clusters };
}

function sitiosParaFilas() {
  if (!estado.itinerarioActivo) return sitiosVisibles();
  const porId = new Map((datosSitios || []).map(s => [s.id, s]));
  const lista = [];
  const vistos = new Set();
  for (const p of estado.paradasItinerario || []) {
    if (!p?.id || vistos.has(p.id)) continue;
    vistos.add(p.id);
    lista.push(porId.get(p.id) || p);
  }
  const part = estado.partidaItinerario;
  if (part?.sitioId && !vistos.has(part.sitioId)) {
    const s = porId.get(part.sitioId);
    if (s) lista.push(s);
  }
  return lista.filter(s => s && s.lat != null && s.lng != null);
}

function filaPartidaGps() {
  const p = estado.partidaItinerario;
  if (!estado.itinerarioActivo || !p || p.tipo !== "gps") return null;
  if (p.lat == null || p.lng == null) return null;
  return {
    id: "__partida-gps__",
    posicion: [p.lng, p.lat],
    z: zFlotante("partida-gps"),
    color: RGB_ESTADO.sin_datos,
    estado: "sin_datos",
    nombre: "Partida",
    categoria: "partida",
    visitantes: 0,
    ocupacion_pct: 0,
    capacidad: 0,
    icono: iconoDe(null, "partida")
  };
}

/** Une prediccion con los sitios visibles para las capas */
function filasOcupacion() {
  const predMap = new Map();
  if (prediccionActual && Array.isArray(prediccionActual.sitios)) {
    for (const r of prediccionActual.sitios) predMap.set(r.sitio_id, r);
  }
  const filas = sitiosParaFilas().map(s => {
    const r = predMap.get(s.id);
    const ocupacion_pct = r ? r.ocupacion_pct : 0;
    const est = r ? (r.estado || "sin_datos") : "sin_datos";
    return {
      id: s.id,
      posicion: [s.lng, s.lat],
      z: zFlotante(s.id),
      color: RGB_ESTADO[est] || RGB_ESTADO.sin_datos,
      estado: est,
      nombre: s.nombre,
      categoria: s.categoria,
      visitantes: r ? r.visitantes : 0,
      ocupacion_pct,
      capacidad: r ? r.capacidad : s.capacidad,
      icono: iconoDe(s.id, s.categoria)
    };
  });
  const gps = filaPartidaGps();
  if (gps) filas.push(gps);
  return filas;
}

function asegurarCapaSatelite() {
  if (!mapa || !mapa.isStyleLoaded()) return;
  if (!mapa.getSource(SRC_SAT)) {
    mapa.addSource(SRC_SAT, {
      type: "raster",
      tiles: [TILE_ESRI],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 19,
      attribution: "Imagery © Esri"
    });
  }
  if (!mapa.getLayer(LYR_SAT)) {
    mapa.addLayer({
      id: LYR_SAT,
      type: "raster",
      source: SRC_SAT,
      minzoom: 0,
      maxzoom: 24,
      layout: { visibility: estado.capas.satelite ? "visible" : "none" },
      paint: { "raster-opacity": 1 }
    });
  } else {
    mapa.setLayoutProperty(LYR_SAT, "visibility", estado.capas.satelite ? "visible" : "none");
  }
  try { mapa.moveLayer(LYR_SAT); } catch (e) {}
}

// ---------- capas deck.gl ----------
function capasDeck() {
  const todas = filasOcupacion();
  const zoom = mapa ? mapa.getZoom() : 13;
  const agrupado = estado.itinerarioActivo
    ? { puntos: todas, clusters: [] }
    : agruparFilas(todas, zoom);
  const filas = agrupado.puntos;
  const clusters = agrupado.clusters;
  const visibles = new Set(todas.map(f => f.id));
  const numerosItin = estado.itinerarioActivo
    ? (estado.paradasItinerario || []).map((p, i) => {
        const f = filas.find(x => x.id === p.id);
        const lng = f ? f.posicion[0] : p.lng;
        const lat = f ? f.posicion[1] : p.lat;
        if (lng == null || lat == null) return null;
        return {
          id: `itin-n-${p.id}`,
          posicion: [lng, lat],
          z: f ? f.z : 78,
          n: String(i + 1)
        };
      }).filter(Boolean)
    : [];
  const pulso = !soloZoomAlto || zoom >= 13;
  const semaforoOn = estado.vista !== "alcaldia" || estado.capas.vistaSemaforo !== false;

  const ruta = estado.rutaEnMapa;
  let datosRuta = [];
  if (ruta && Array.isArray(ruta.paths) && ruta.paths.length) {
    datosRuta = ruta.paths;
  } else if (ruta && ruta.geometria) {
    const colorRuta = ruta.avisoSeguridad ? [244, 196, 48, 250] : [29, 111, 163, 250];
    datosRuta = [{ path: ruta.geometria.map(p => [p[0], p[1]]), color: colorRuta }];
  }

  const arcos = [];
  if (alternativaIds.size) {
    const origen = filas.find(f => f.id === "gran-malecon-del-rio" || f.id === "gran-malecon");
    if (origen) {
      for (const alt of alternativaIds) {
        const destino = filas.find(f => f.id === alt);
        if (!destino) continue;
        arcos.push({
          origen: origen.posicion,
          destino: destino.posicion,
          color: [42, 157, 75, 215],
          id: `arco-${alt}`
        });
      }
    }
  }

  const capaSeguridad = [];
  const capaVoces = (estado.vista === "alcaldia" && estado.capas.vocesMapa && estado.vocesAgg)
    ? (estado.vocesAgg.por_zona || []).map(z => {
        const sitio = datosSitios.find(s => s.nombre === z.zona || s.id === z.zona);
        if (!sitio) return null;
        const t = z.tema_dominante;
        const color = t === "transporte" ? [201, 132, 18, 90]
          : t === "seguridad" ? [214, 40, 40, 90]
          : t === "comida" ? [139, 69, 19, 90]
          : [29, 111, 163, 80];
        return { posicion: [sitio.lng, sitio.lat], n: z.n, color, zona: z.zona };
      }).filter(Boolean)
    : [];

  const seleccionado = filas.filter(f => f.id === estado.sitioSeleccionado);

  const capas = [
    new deckgl.ScatterplotLayer({
      id: "voces-zonas",
      data: capaVoces,
      getPosition: d => d.posicion,
      getRadius: 90,
      radiusUnits: "meters",
      stroked: true,
      filled: true,
      getFillColor: d => d.color,
      getLineColor: [139, 69, 19, 180],
      lineWidthMinPixels: 1,
      pickable: false
    }),
    new deckgl.ScatterplotLayer({
      id: "clusters",
      data: clusters,
      getPosition: d => d.posicion,
      getRadius: 22,
      radiusUnits: "pixels",
      filled: true,
      stroked: true,
      getFillColor: [214, 40, 40, 220],
      getLineColor: [255, 255, 255, 255],
      lineWidthMinPixels: 2,
      pickable: true
    }),
    new deckgl.TextLayer({
      id: "clusters-n",
      data: clusters,
      getPosition: d => d.posicion,
      getText: d => String(d.n),
      getSize: 14,
      getColor: [255, 255, 255, 255],
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 700,
      billboard: true,
      pickable: true
    }),
    new deckgl.ScatterplotLayer({
      id: "area-seleccionado",
      data: seleccionado,
      getPosition: d => d.posicion,
      getRadius: AREA_SEL_M,
      radiusUnits: "meters",
      filled: true,
      stroked: false,
      getFillColor: d => {
        const c = RGB_ESTADO[d.estado] || RGB_ESTADO.sin_datos;
        return [c[0], c[1], c[2], Math.round(255 * 0.15)];
      },
      pickable: false
    }),
    new deckgl.ScatterplotLayer({
      id: "aros-sitios",
      data: semaforoOn ? filas : [],
      getPosition: d => d.posicion,
      getRadius: d => {
        if (d.estado !== "rojo" || !pulso) return ARO_M;
        const p = 0.5 + 0.5 * Math.sin(Math.PI * tiempoAnim);
        return ARO_M * (1 + 0.38 * p);
      },
      radiusUnits: "meters",
      filled: true,
      stroked: true,
      getFillColor: [0, 0, 0, 0],
      getLineColor: d => colorSemaforo(d.estado, pulso),
      getLineWidth: 3.5,
      lineWidthUnits: "pixels",
      lineWidthMinPixels: 2,
      pickable: true,
      updateTriggers: { getRadius: [tiempoAnim, pulso], getLineColor: [tiempoAnim, pulso] }
    }),
    new deckgl.TextLayer({
      id: "flechas-sitios",
      data: filas,
      parameters: { depthTest: false },
      getPosition: d => [d.posicion[0], d.posicion[1], Math.max(10, d.z * 0.28)],
      getText: () => "\u25BC",
      getSize: d => (hoverId === d.id ? 16 : 14),
      getColor: d => colorSemaforo(d.estado, false),
      billboard: true,
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 700,
      characterSet: "\u25BC",
      pickable: true,
      getPixelOffset: [0, 6],
      updateTriggers: { getPosition: tiempoAnim, getSize: hoverId, getColor: [estado.hora, estado.escenario] }
    }),
    new deckgl.IconLayer({
      id: "iconos-sitios",
      data: filas,
      pickable: true,
      billboard: true,
      parameters: { depthTest: false },
      getIcon: d => d.icono,
      getPosition: d => [d.posicion[0], d.posicion[1], d.z],
      getSize: d => (hoverId === d.id ? ICON_PX * 1.2 : ICON_PX),
      getColor: d => d.estado === "proximamente" ? [155, 155, 155, 255] : [255, 255, 255, 255],
      sizeUnits: "pixels",
      sizeMinPixels: 28,
      sizeMaxPixels: 72,
      updateTriggers: { getPosition: tiempoAnim, getSize: hoverId, getColor: [estado.hora, estado.escenario] }
    }),
    new deckgl.TextLayer({
      id: "itin-numeros",
      data: numerosItin,
      parameters: { depthTest: false },
      getPosition: d => [d.posicion[0], d.posicion[1], d.z],
      getText: d => d.n,
      getSize: 15,
      getColor: [255, 255, 255, 255],
      getPixelOffset: [0, 22],
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 700,
      characterSet: "0123456789",
      billboard: true,
      background: true,
      getBackgroundColor: [29, 111, 163, 235],
      backgroundPadding: [6, 3, 6, 3],
      pickable: false,
      updateTriggers: { getPosition: tiempoAnim, getText: numerosItin.map(d => d.n).join(",") }
    }),
    new deckgl.TextLayer({
      id: "nombres",
      data: filas,
      parameters: { depthTest: false },
      getPosition: d => [d.posicion[0], d.posicion[1], d.z],
      getText: d => d.nombre,
      getSize: 12,
      getColor: [22, 22, 26, 255],
      getPixelOffset: [0, -42],
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 600,
      characterSet: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZáéíóúÁÉÍÓÚñÑüÜ¿¡°- .,'\"()&/·",
      billboard: true,
      background: true,
      getBackgroundColor: [255, 255, 255, 200],
      backgroundPadding: [5, 3, 5, 3],
      visible: zoom >= 14,
      pickable: false,
      updateTriggers: { getPosition: tiempoAnim, visible: zoom }
    }),
    new deckgl.PathLayer({
      id: "rutas",
      data: datosRuta,
      getPath: d => d.path,
      getColor: d => d.color || [29, 111, 163, 250],
      getWidth: 5,
      widthUnits: "pixels",
      widthMinPixels: 3,
      jointRounded: true,
      capRounded: true,
      pickable: false
    }),
    new deckgl.ArcLayer({
      id: "desvios",
      data: arcos,
      getSourcePosition: d => d.origen,
      getTargetPosition: d => d.destino,
      getHeight: 260,
      getWidth: 3,
      widthUnits: "pixels",
      getSourceColor: [214, 40, 40, 230],
      getTargetColor: [42, 157, 75, 230],
      greatCircle: false,
      numSegments: 48
    })
  ];

  if (estado.capas.informal) {
    capas.push(new deckgl.ScatterplotLayer({
      id: "informal",
      data: datosCapas.negocios.filter(n => visibles.has(n.sitio_id)),
      getPosition: d => [d.lng, d.lat],
      getRadius: 7,
      radiusUnits: "pixels",
      getFillColor: [233, 216, 166, 235],
      getLineColor: [255, 255, 255, 240],
      lineWidthMinPixels: 1,
      stroked: true,
      pickable: true
    }));
  }
  if (estado.capas.reciclaje) {
    capas.push(new deckgl.ScatterplotLayer({
      id: "reciclaje",
      data: datosCapas.reciclaje,
      getPosition: d => [d.lng, d.lat],
      getRadius: 7,
      radiusUnits: "pixels",
      getFillColor: [42, 157, 75, 230],
      getLineColor: [255, 255, 255, 255],
      lineWidthMinPixels: 2.5,
      stroked: true,
      pickable: true
    }));
  }
  if (estado.capas.transmetro) {
    capas.push(new deckgl.ScatterplotLayer({
      id: "transmetro",
      data: datosCapas.transmetro,
      getPosition: d => [d.lng, d.lat],
      getRadius: 7,
      radiusUnits: "pixels",
      getFillColor: [214, 40, 40, 235],
      getLineColor: [255, 255, 255, 220],
      lineWidthMinPixels: 1.5,
      stroked: true,
      pickable: true
    }));
  }
  if (estado.capas.parqueaderos) {
    capas.push(new deckgl.ScatterplotLayer({
      id: "parqueaderos",
      data: datosCapas.parqueaderos,
      getPosition: d => [d.lng, d.lat],
      getRadius: 8,
      radiusUnits: "pixels",
      getFillColor: [29, 111, 163, 230],
      getLineColor: [90, 80, 55, 190],
      lineWidthMinPixels: 1.5,
      stroked: true,
      pickable: true
    }));
  }
  capas.push(...capasExtras());
  return capas;
}

export function refrescarCapas() {
  if (!overlay) return;
  overlay.setProps({ layers: capasDeck() });
  asegurarCapaSatelite();
}

function tickAnimacion(now) {
  animFrame = requestAnimationFrame(tickAnimacion);
  const dt = now - ultimoTick;
  ultimoTick = now;
  if (dt > 42) framesLentos++;
  else framesLentos = Math.max(0, framesLentos - 1);
  if (framesLentos > 12) soloZoomAlto = true;

  const zoom = mapa ? mapa.getZoom() : 12;
  const animar = !soloZoomAlto || zoom >= 13;
  if (!animar || !overlay) return;
  tiempoAnim = (now - tiempo0) / 1000;
  overlay.setProps({ layers: capasDeck() });
}

// ---------- carga de datos ----------
export async function cargarDatosMapa() {
  const res = await getSitios();
  datosSitios = res.sitios;

  const [negocios, reciclaje, iconos] = await Promise.all([
    fetch("./data/negocios.json").then(r => r.json()),
    getReciclaje(),
    fetch("./assets/iconos/mapa_iconos.json").then(r => r.json()).catch(() => ({}))
  ]);
  mapaIconos = iconos || {};
  await precargarIconos();
  const transp = await fetch("./data/transporte.json").then(r => r.json());
  const zonas = await fetch("./data/zonas_seguridad.json").then(r => r.json());

  datosCapas = {
    negocios,
    reciclaje: reciclaje.puntos,
    transmetro: transp.transmetro,
    parqueaderos: transp.parqueaderos,
    zonas
  };
}

/** Guarda la prediccion vigente y repinta */
export function aplicarPrediccion(pred) {
  prediccionActual = pred;
  refrescarCapas();
}

// ---------- mapa ----------
export function iniciarMapa() {
  const cont = document.getElementById("mapa");
  const v = MAPA.barranquilla;

  const crear = (estilo) => {
    mapa = new maplibregl.Map({
      container: cont,
      style: estilo,
      center: v.centro,
      zoom: v.zoom,
      pitch: v.pitch,
      bearing: v.bearing,
      attributionControl: { compact: true },
      maxPitch: 75
    });
    mapa.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    mapa.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-right");
    mapa.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: [
        "Imagery © Esri",
        "Rutas © OpenStreetMap contributors / OSRM (routing.openstreetmap.de)"
      ]
    }), "bottom-left");
    mapa.on("error", (e) => {
      if (e && e.error && /style|tile|json/i.test(String(e.error.message || ""))) return;
      console.warn("[mapa]", e.error || e);
    });
  };

  crear(MAPA.estiloPrimario);

  let estiloCargado = false;
  mapa.on("style.load", () => { estiloCargado = true; });
  setTimeout(() => {
    if (!estiloCargado) {
      console.warn("[mapa] OpenFreeMap no respondio; uso plan B (demotiles + raster OSM).");
      try {
        mapa.setStyle(rasterOSM());
        mapa.once("style.load", agregarEdificios3D);
      } catch (e) { console.warn("[mapa] plan B fallo", e); }
    }
  }, 12000);

  let iniciado = false;
  const iniciar = () => {
    if (iniciado || !mapa) return;
    if (!mapa.isStyleLoaded()) return;
    iniciado = true;
        try { asegurarCapaSatelite(); } catch (e) { console.warn("[mapa] satelite:", e.message); }
    try {
      overlay = new deckgl.MapboxOverlay({ interleaved: true, layers: capasDeck() });
      mapa.addControl(overlay);
      overlay.setProps({ layers: capasDeck() });
      conectarInteraccion();
    } catch (e) {
      console.warn("[mapa] deck.gl no pudo iniciar:", e.message);
      overlay = new deckgl.MapboxOverlay({ interleaved: false, layers: capasDeck() });
      mapa.addControl(overlay);
    }
    if (!animFrame) animFrame = requestAnimationFrame(tickAnimacion);
    window.__mapa = mapa;
    window.__deck = overlay;
    emit("mapa-listo");
  };

  mapa.on("style.load", () => {
    try { asegurarCapaSatelite(); } catch (e) { console.warn("[mapa] satelite:", e.message); }
    iniciar();
  });
  mapa.on("load", iniciar);
  setTimeout(iniciar, 2500);
  mapa.on("idle", iniciar);

  mapa.on("zoomend", () => {
    if (overlay) overlay.setProps({ layers: capasDeck() });
  });
}

function rasterOSM() {
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "© OpenStreetMap"
      }
    },
    layers: [{ id: "osm", type: "raster", source: "osm" }]
  };
}

/** Edificios 3D desde la fuente vectorial del estilo (OpenFreeMap positron) */
function agregarEdificios3D() {
  try {
    if (mapa.getLayer("edificios3d")) return;
    const style = mapa.getStyle();
    if (!style || !style.sources) return;

    let sourceId = null, sourceLayer = null;
    for (const l of style.layers || []) {
      const sl = l["source-layer"];
      if (l.source && /build/i.test(sl || "")) {
        sourceId = l.source;
        sourceLayer = sl;
        break;
      }
    }
    if (!sourceId || !sourceLayer) {
      console.warn("[mapa] el estilo no trae capa building; se omiten edificios 3D.");
      return;
    }

    mapa.addLayer({
      id: "edificios3d",
      source: sourceId,
      "source-layer": sourceLayer,
      type: "fill-extrusion",
      minzoom: 13,
      paint: {
        "fill-extrusion-color": "#CFC7B0",
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], ["get", "height"], 6],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
        "fill-extrusion-opacity": 0.72
      }
    });
    console.info("[mapa] edificios 3D activados desde", sourceId, "/", sourceLayer);
  } catch (e) {
    console.warn("[mapa] no se pudieron agregar edificios 3D:", e.message);
  }
}

const LAYER_SITIOS = ["iconos-sitios", "aros-sitios", "flechas-sitios", "clusters", "clusters-n"];

// ---------- interaccion ----------
function conectarInteraccion() {
  let popup = null;

  overlay && (overlay._pickingRadius = 8);

  mapa.on("mousemove", (e) => {
    if (!overlay) return;
    const info = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 8, layerIds: LAYER_SITIOS });
    if (info && info.object && info.object.id) {
      const d = info.object;
      hoverId = d.id;
      mapa.getCanvas().style.cursor = "pointer";
      const cat = CATEGORIAS[d.categoria];
      const html = `<div style="font-weight:700;font-size:12px;margin-bottom:3px;color:#16161A">${d.nombre}</div>
        <div style="font-size:11px;color:#8A6A00">${cat ? (estado.idioma === "en" ? cat.en : cat.nombre) : d.categoria}</div>
        <div style="font-size:11px;margin-top:4px;color:#16161A">Ocupacion <b>${Math.round(d.ocupacion_pct * 100)} %</b> · ${Math.round(d.visitantes)} visitantes</div>
        <div style="font-size:10px;color:${d.estado === "rojo" ? "#D62828" : d.estado === "amarillo" ? "#9A7200" : "#1F7A3A"};font-weight:700;text-transform:uppercase;margin-top:2px">${d.estado}</div>`;
      if (popup) popup.remove();
      popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 18 })
        .setLngLat(e.lngLat).setHTML(html).addTo(mapa);
    } else {
      hoverId = null;
      mapa.getCanvas().style.cursor = "";
      if (popup) { popup.remove(); popup = null; }
    }
  });

  mapa.on("click", (e) => {
    if (!overlay) return;
    const info = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 10, layerIds: LAYER_SITIOS });
    if (info && info.object && info.object.ids) {
      mapa.flyTo({ center: info.object.posicion, zoom: Math.max(mapa.getZoom(), 14.2), duration: 700 });
      return;
    }
    if (info && info.object && info.object.id && !String(info.object.id).startsWith("cluster-")) {
      emit("sitio-click", info.object.id);
      return;
    }
    const info2 = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 8 });
    if (info2 && info2.object) {
      const o = info2.object;
      if (o.props && o.props.nombre_via) emit("cierre-click", o.props);
      else if (o.nombre && o.asistentes !== undefined) emit("evento-click", o);
      else if (o.nombre && o.rubro) emit("negocio-click", o);
      else if (o.materiales) emit("reciclaje-click", o);
      else if (o.cupos !== undefined) emit("parqueadero-click", o);
      else if (o.nombre && o.id && String(o.id).startsWith("tm-")) emit("transmetro-click", o);
    }
  });
}

// ---------- vistas ----------
export function irAVista(clave) {
  if (!mapa) return;
  const v = MAPA[clave];
  if (!v) return;
  mapa.flyTo({ center: v.centro, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing, duration: 1600 });
}

export function enfocarSitio(id) {
  if (!mapa) return;
  const s = datosSitios.find(x => x.id === id);
  if (!s) return;
  mapa.flyTo({ center: [s.lng, s.lat], zoom: Math.max(mapa.getZoom(), 15), duration: 1200 });
}

/** Ajusta el mapa a los trazos de ruta (itinerario o gastro) sin tapar clics. */
export function ajustarARuta(paths) {
  if (!mapa || !Array.isArray(paths) || !paths.length) return;
  const b = new maplibregl.LngLatBounds();
  let n = 0;
  for (const p of paths) {
    const coords = p && p.path;
    if (!Array.isArray(coords)) continue;
    for (const c of coords) {
      if (!c || c.length < 2) continue;
      b.extend([c[0], c[1]]);
      n++;
    }
  }
  if (!n) return;
  mapa.fitBounds(b, { padding: 72, duration: 1100, maxZoom: 15 });
}

/** Marca los 3 sitios alternativos en verde del escenario Boca */
export function setAlternativas(ids) {
  alternativaIds = new Set(ids || []);
  refrescarCapas();
}

export function getDatosSitios() { return datosSitios; }
export function getDatosCapas() { return datosCapas; }
