// ArenAI · map.js — MapLibre GL JS + deck.gl (Fase 1)
// Mapa 3D con columnas de ocupacion, capas opcionales y rutas.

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

// ---------- helpers ----------
function colorHexCat(cat) {
  const c = CATEGORIAS[cat];
  return c ? c.color : "#1D6FA3";
}
function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 235];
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

/** Une prediccion con los sitios visibles para las capas */
function filasOcupacion() {
  if (!prediccionActual) return [];
  const visibles = new Set(sitiosVisibles().map(s => s.id));
  return prediccionActual.sitios
    .filter(r => visibles.has(r.sitio_id))
    .map(r => {
      const s = datosSitios.find(x => x.id === r.sitio_id);
      return {
        id: r.sitio_id,
        posicion: [s.lng, s.lat],
        elevacion: Math.max(30, r.ocupacion_pct * 520),
        color: RGB_ESTADO[r.estado] || RGB_ESTADO.sin_datos,
        estado: r.estado,
        nombre: s.nombre,
        categoria: s.categoria,
        visitantes: r.visitantes,
        ocupacion_pct: r.ocupacion_pct,
        capacidad: r.capacidad
      };
    });
}

// ---------- capa satelital (foto real solo en los sitios turisticos) ----------
// Cada sitio turistico recibe un recorte de la imagen satelital de Esri
// (~150 m alrededor, ~400 m para los dos de mayor escala). El recorte se dibuja
// DEBAJO de los edificios 3D y de las columnas del semaforo.
const TILE_ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

// sitios grandes: necesitan mas radio para que la foto no se vea como un sticker
const SITIOS_EXTENDIDOS = new Set(["gran-malecon", "estadio-metropolitano"]);
const RADIO_SATELITE_M = 150;
const RADIO_SATELITE_GRANDE_M = 400;

// metros por grado de latitud (aproximado, suficiente para un recorte)
const METROS_POR_GRADO_LAT = 111320;

// capa satelital de un sitio: el extent del TileLayer es la caja que cubre.
// deck.gl exige el extent plano [minX, minY, maxX, maxY] (no [[..],[..]]):
// con el formato anidado @math.gl/web-mercator revienta con "assertion failed".
function extentSitio(sitio) {
  // lectura defensiva: el sitio puede venir con lat/lng o con latitud/longitud
  const lat = Number(sitio.lat ?? sitio.latitud);
  const lng = Number(sitio.lng ?? sitio.longitud ?? sitio.lon);
  const radio = SITIOS_EXTENDIDOS.has(sitio.id) ? RADIO_SATELITE_GRANDE_M : RADIO_SATELITE_M;
  const dLat = radio / METROS_POR_GRADO_LAT;
  const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 1e-6);
  const dLng = radio / (METROS_POR_GRADO_LAT * cosLat);
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
}

function capasSatelite(filas) {
  if (!estado.capas.satelite) return [];
  const visibles = new Set(filas.map(f => f.id));
  const capas = [];
  for (const s of datosSitios) {
    if (!visibles.has(s.id)) continue;
    capas.push(new deckgl.TileLayer({
      id: `satelite-${s.id}`,
      data: TILE_ESRI,
      extent: extentSitio(s),
      minZoom: 14,
      maxZoom: 19,
      tileSize: 256,
      // el recorte se pinta con su propia textura, sin oscurecer el mapa base
      renderSubLayers: props => {
        const { west, south, east, north } = props.tile.bbox || {};
        return new deckgl.BitmapLayer({
          id: `${props.id}-bitmap`,
          data: null,
          image: props.data,
          bounds: [west, south, east, north],
          opacity: 0.92
        });
      }
    }));
  }
  return capas;
}

// ---------- capas deck.gl ----------
function capasDeck() {
  const filas = filasOcupacion();
  const visibles = new Set(filas.map(f => f.id));

  // ruta activa (itinerario o ruta a pie)
  const ruta = estado.rutaEnMapa;
  const datosRuta = ruta && ruta.geometria
    ? [{ path: ruta.geometria.map(p => [p[0], p[1]]) }]
    : [];

  // arcos de desvio del escenario Boca
  const arcos = [];
  if (alternativaIds.size) {
    const origen = filas.find(f => f.id === "gran-malecon");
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

  const capaSeguridad = estado.capas.seguridad
    ? datosCapas.zonas.map(z => ({
        posicion: [z.centro[0], z.centro[1]],
        radio: z.radio_m,
        color: z.puntaje >= 4 ? [214, 40, 40, 55] : z.puntaje <= 2 ? [42, 157, 75, 45] : [244, 196, 48, 48],
        z
      }))
    : [];

  const capas = [
    // la foto satelital va primero: queda DEBAJO de los edificios 3D y de las
    // columnas del semaforo, y el resto del mapa sigue en estilo maqueta
    ...capasSatelite(filas),
    new deckgl.ScatterplotLayer({
      id: "seguridad",
      data: capaSeguridad,
      getPosition: d => d.posicion,
      getRadius: d => d.radio,
      radiusUnits: "meters",
      stroked: true,
      filled: true,
      getFillColor: d => d.color,
      getLineColor: [90, 80, 55, 150],
      lineWidthMinPixels: 1,
      pickable: true
    }),
    new deckgl.ScatterplotLayer({
      id: "base-sitios",
      data: filas,
      getPosition: d => d.posicion,
      getRadius: 170,
      radiusUnits: "meters",
      getFillColor: d => hexToRgb(colorHexCat(d.categoria)),
      getLineColor: [255, 255, 255, 240],
      lineWidthMinPixels: 1.5,
      stroked: true
    }),
    new deckgl.ColumnLayer({
      id: "ocupacion",
      data: filas,
      getPosition: d => d.posicion,
      getElevation: d => d.elevacion,
      elevationScale: 1,
      radius: 85,
      radiusUnits: "meters",
      getFillColor: d => d.color,
      pickable: true,
      autoHighlight: true,
      highlightColor: [244, 196, 48, 255],
      transitions: { getElevation: 600, getFillColor: 600 },
      updateTriggers: { getElevation: [estado.hora, estado.escenario], getFillColor: [estado.hora, estado.escenario] }
    }),
    new deckgl.TextLayer({
      id: "nombres",
      data: filas,
      getPosition: d => d.posicion,
      getText: d => d.nombre,
      getSize: 12,
      getColor: [22, 22, 26, 255],
      getPixelOffset: [0, -14],
      fontFamily: "Montserrat, sans-serif",
      fontWeight: 600,
      // el atlas por defecto no trae tildes; las incluimos explicitas
      characterSet: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZáéíóúÁÉÍÓÚñÑüÜ¿¡°- .,'\"()&/·",
      billboard: true,
      visible: mapa ? mapa.getZoom() >= 13 : true,
      pickable: false
    }),
    new deckgl.PathLayer({
      id: "rutas",
      data: datosRuta,
      getPath: d => d.path,
      getColor: [29, 111, 163, 250],
      getWidth: 5,
      widthUnits: "pixels",
      widthMinPixels: 3,
      jointRounded: true,
      capRounded: true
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

  // capas opcionales
  if (estado.capas.informal) {
    capas.push(new deckgl.ScatterplotLayer({
      id: "informal",
      data: datosCapas.negocios.filter(n => visibles.has(n.sitio_id)),
      getPosition: d => [d.lng, d.lat],
      getRadius: 42,
      radiusUnits: "meters",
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
      getRadius: 58,
      radiusUnits: "meters",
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
      getRadius: 52,
      radiusUnits: "meters",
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
      getRadius: 66,
      radiusUnits: "meters",
      getFillColor: [29, 111, 163, 230],
      getLineColor: [90, 80, 55, 190],
      lineWidthMinPixels: 1.5,
      stroked: true,
      pickable: true
    }));
  }
  // capas de eventos y cierres de vias (Fase 2)
  capas.push(...capasExtras());
  return capas;
}

export function refrescarCapas() {
  if (!overlay) return;
  overlay.setProps({ layers: capasDeck() });
  if (mapa && mapa.getLayer("nombres")) {
    mapa.setLayoutProperty("nombres", "visibility", mapa.getZoom() >= 13 ? "visible" : "none");
  }
}

// ---------- carga de datos ----------
export async function cargarDatosMapa() {
  const res = await getSitios();
  datosSitios = res.sitios;

  const [negocios, reciclaje] = await Promise.all([
    fetch("./data/negocios.json").then(r => r.json()),
    getReciclaje()
  ]);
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
    // atribucion: imagen satelital de Esri (capa opcional) y rutas OSRM
    mapa.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: [
        "Imagery © Esri",
        "Rutas © OpenStreetMap contributors / OSRM (routing.openstreetmap.de)"
      ]
    }), "bottom-left");
    mapa.on("error", (e) => {
      // los errores de tesela individual no deben romper la app
      if (e && e.error && /style|tile|json/i.test(String(e.error.message || ""))) return;
      console.warn("[mapa]", e.error || e);
    });
  };

  crear(MAPA.estiloPrimario);

  // Plan B: si el estilo primario no carga, usamos demotiles + raster OSM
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

  // El evento 'load' puede no dispararse si alguna fuente del estilo falla;
  // inicializamos sobre 'style.load' (que si llega) y con un respaldo por tiempo.
  let iniciado = false;
  const iniciar = () => {
    if (iniciado || !mapa) return;
    if (!mapa.isStyleLoaded()) return;
    iniciado = true;
    try { agregarEdificios3D(); } catch (e) { console.warn("[mapa] edificios 3D:", e.message); }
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
    window.__mapa = mapa;      // depuracion y pruebas automatizadas
    window.__deck = overlay;
    emit("mapa-listo");
  };

  mapa.on("style.load", iniciar);
  mapa.on("load", iniciar);
  setTimeout(iniciar, 2500);   // respaldo si los eventos no llegan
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

    // buscamos una capa vectorial de tipo building para copiar su source/source-layer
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

// ---------- interaccion ----------
function conectarInteraccion() {
  let popup = null;

  overlay && (overlay._pickingRadius = 6);

  mapa.on("mousemove", (e) => {
    if (!overlay) return;
    const info = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 6, layerIds: ["ocupacion", "base-sitios"] });
    if (info) {
      const d = info.object;
      hoverId = d.id;
      mapa.getCanvas().style.cursor = "pointer";
      const cat = CATEGORIAS[d.categoria];
      const html = `<div style="font-weight:700;font-size:12px;margin-bottom:3px;color:#16161A">${d.nombre}</div>
        <div style="font-size:11px;color:#8A6A00">${cat ? (estado.idioma === "en" ? cat.en : cat.nombre) : d.categoria}</div>
        <div style="font-size:11px;margin-top:4px;color:#16161A">Ocupacion <b>${Math.round(d.ocupacion_pct * 100)} %</b> · ${Math.round(d.visitantes)} visitantes</div>
        <div style="font-size:10px;color:${d.estado === "rojo" ? "#D62828" : d.estado === "amarillo" ? "#9A7200" : "#1F7A3A"};font-weight:700;text-transform:uppercase;margin-top:2px">${d.estado}</div>`;
      if (popup) popup.remove();
      popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12 })
        .setLngLat(e.lngLat).setHTML(html).addTo(mapa);
    } else {
      hoverId = null;
      mapa.getCanvas().style.cursor = "";
      if (popup) { popup.remove(); popup = null; }
    }
  });

  mapa.on("click", (e) => {
    if (!overlay) return;
    const info = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 8, layerIds: ["ocupacion", "base-sitios"] });
    if (info && info.object && info.object.id) {
      emit("sitio-click", info.object.id);
      return;
    }
    // capas secundarias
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
  mapa.flyTo({ center: [s.lng, s.lat], zoom: Math.max(mapa.getZoom(), 14), duration: 1200 });
}

/** Marca los 3 sitios alternativos en verde del escenario Boca */
export function setAlternativas(ids) {
  alternativaIds = new Set(ids || []);
  refrescarCapas();
}

export function getDatosSitios() { return datosSitios; }
export function getDatosCapas() { return datosCapas; }
