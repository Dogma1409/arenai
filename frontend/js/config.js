// ArenAI · config (Fase 2 · prediccion real desde el backend)
// USE_MOCKS=false solo activa el backend para las funciones listadas en
// MOCK_OVERRIDES. El resto sigue en mock. Si el backend no responde,
// api.js cae al mock y avisa "modo sin conexion · datos simulados".

export const USE_MOCKS = true;

// Local: siempre :8000. Produccion (*.onrender.com): arenai-api.
// window.ARENAI_API_URL solo aplica fuera de localhost (no pisa el dev).
const API_LOCAL = "http://localhost:8000";
const API_PROD = "https://arenai-api.onrender.com";

function _hostnameLocal() {
  if (typeof window === "undefined" || !window.location) return true;
  const h = window.location.hostname;
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h === "";
}

function _apiOrigen() {
  if (_hostnameLocal()) {
    const h = (typeof window !== "undefined" && window.location && window.location.hostname) || "localhost";
    if (h === "127.0.0.1" || h === "::1" || h === "[::1]") return "http://127.0.0.1:8000";
    return API_LOCAL;
  }
  const override = (typeof window !== "undefined" && window.ARENAI_API_URL)
    ? String(window.ARENAI_API_URL).replace(/\/$/, "")
    : "";
  if (override) return override;
  return API_PROD;
}

export const API_BASE = `${_apiOrigen()}/api`;
// Primer request tras ocio del pooler de Postgres puede irse a ~45 s
export const API_TIMEOUT_MS = 60000;

// Overrides por funcion: { getPrediccion: false } cuando exista el endpoint real.
// false = usar backend · true = usar mock
export const MOCK_OVERRIDES = {
  getSitios: false,
  getPrediccion: false,
  getSerie: false,
  getEventos: false,
  getCierres: false,
  getMetricasModelo: false,
  getKpis: false,
  getAlertas: false,
  atenderAlerta: false,
  preguntarNL: false,
  postVoz: false,
  getVocesAgregado: false,
  chatAgente: false,
  generarVoz: false
};

// Semaforo de ocupacion (umbrales del kit de identidad)
export const UMBRAL_VERDE = 0.60;   // < 60 %  verde
export const UMBRAL_ROJO = 0.85;    // 60-85 % amarillo · > 85 % rojo

export const COLORES = {
  rojo: "#D62828",
  amarillo: "#F4C430",
  verde: "#2A9D4B",
  azul: "#1D6FA3",
  arena: "#E9D8A6",
  fondo: "#FBF8F1",
  texto: "#16161A"
};

// RGBA de los estados para deck.gl
export const RGB_ESTADO = {
  verde: [42, 157, 75, 235],
  amarillo: [244, 196, 48, 235],
  rojo: [214, 40, 40, 240],
  sin_datos: [29, 111, 163, 200],
  proximamente: [140, 140, 140, 230]
};

export const CATEGORIAS = {
  gastronomico: { nombre: "Gastronomico", en: "Food",       color: "#8B4513", icono: "🍽️" },
  playa:        { nombre: "Playa",        en: "Beach",      color: "#1D6FA3", icono: "🏖️" },
  natural:      { nombre: "Natural",      en: "Nature",     color: "#2A9D4B", icono: "🌿" },
  parque:       { nombre: "Parque",       en: "Park",       color: "#6BBF59", icono: "🌳" },
  cultural:     { nombre: "Cultural",     en: "Culture",    color: "#9B5DE5", icono: "🏛️" },
  carnaval:     { nombre: "Carnaval",     en: "Carnival",   color: "#D62828", icono: "🎭" },
  deportivo:    { nombre: "Deportivo",    en: "Sports",     color: "#00B4D8", icono: "⚽" },
  artesanal:    { nombre: "Artesanal",    en: "Crafts",     color: "#E9D8A6", icono: "🧶" },
  compras:      { nombre: "Compras",      en: "Shopping",   color: "#F77F00", icono: "🛍️" }
};

// Mapa — estilo claro (identidad ArenAI: fondo #FBF8F1)
export const MAPA = {
  barranquilla: { centro: [-74.7960, 10.9870], zoom: 13.15, pitch: 38, bearing: -12 },
  puertoColombia: { centro: [-74.9580, 10.9920], zoom: 13.6, pitch: 35, bearing: -10 },
  estiloPrimario: "https://tiles.openfreemap.org/styles/positron",
  estiloRespaldo: "https://tiles.openfreemap.org/styles/liberty"
};

// Escenarios disponibles en el conmutador de la barra inferior
export const ESCENARIOS = {
  normal: { id: "normal", eventoId: null, etiqueta: "Dia normal" },
  partido:{ id: "partido",eventoId: "ev-partido", etiqueta: "Partido Junior" },
  mundial:{ id: "mundial",eventoId: "ev-colombia-japon", etiqueta: "Mundial Colombia vs Japon" }
};

export const FECHA_MUNDIAL = "2026-12-05";
export const FECHA_EVENTO_BOCA = "2026-12-05";

// Categorias afines: si una categoria se satura, se ofrece la mas parecida
export const AFINIDAD_CATEGORIA = {
  playa:       ["playa", "natural"],
  natural:     ["natural", "playa", "cultural"],
  cultural:    ["cultural", "natural", "artesanal"],
  gastronomico:["gastronomico", "compras", "carnaval"],
  carnaval:    ["carnaval", "cultural", "gastronomico"],
  deportivo:   ["deportivo", "cultural"],
  artesanal:   ["artesanal", "cultural", "compras"],
  compras:     ["compras", "gastronomico", "cultural"]
};

// Ritmos del planificador de itinerario
export const RITMOS = { tranquilo: 2, normal: 3, intenso: 4 };

export const ETIQUETA_SIMULADO = "datos simulados";
export const ETIQUETA_SEGURIDAD = "aproximado · fuentes públicas";
