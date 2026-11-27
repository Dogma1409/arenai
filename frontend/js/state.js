// ArenAI · estado global simple (Fase 1)
// Un solo objeto con listeners. Sin frameworks.

const oyentes = new Map();

export const estado = {
  // navegacion
  vista: "mapa",                 // mapa | alcaldia | agente
  idioma: "es",                  // UI: es | en
  idiomaMic: "es-CO",            // SpeechRecognition (selector junto al mic)
  modoAccesible: false,

  // tiempo y escenario
  hora: 15,
  fecha: "2026-12-05",
  escenario: "mundial",          // normal | mundial | partido
  reproduciendo: false,

  // filtros
  categorias: new Set(),        // vacio = todas
  filtroEventos: false,         // chip Eventos: solo sitios con evento activo
  soloAccesibles: false,
  sitioSeleccionado: null,
  sitioHover: null,

  // capas
  capas: {
    informal: false,
    reciclaje: false,
    transmetro: false,
    parqueaderos: false,
    seguridad: false,
    satelite: false,
    eventos: true,
    cierres: true,
    vistaSemaforo: true,
    vocesMapa: false
  },
  chatAbierto: true,
  vozSilenciada: false,
  modoPresentacion: false,
  guiaItin: { paso: 0 },
  vocesSeed: [],
  filtroHoraVoces: "todas",

  // eventos (Fase 2)
  eventos: [],
  cierres: { type: "FeatureCollection", features: [] },
  metricasModelo: null,

  // datos cacheados
  sitios: [],
  prediccion: null,              // { hora, fecha, escenario, simulado, sitios[] }
  serie: null,                   // serie del sitio seleccionado
  alertas: [],
  alertasAtendidas: new Set(),

  // rutas / itinerario
  rutaActiva: null,
  itinerario: null,
  rutaEnMapa: null,
  rutaGastroId: null,
  paradasItinerario: [],
  partidaItinerario: null,
  itinerarioActivo: false,
  eligiendoPartida: false,
  origenUsuario: null,
  origenPedido: false,

  // chat
  mensajes: [],
  ultimoNL: null
};

export function on(evento, fn) {
  if (!oyentes.has(evento)) oyentes.set(evento, new Set());
  oyentes.get(evento).add(fn);
  return () => oyentes.get(evento).delete(fn);
}

export function emit(evento, carga) {
  const set = oyentes.get(evento);
  if (set) for (const fn of set) fn(carga);
  const todos = oyentes.get("*");
  if (todos) for (const fn of todos) fn(evento, carga);
}

// Cambia un valor del estado y notifica
export function set(parche, evento = "cambio") {
  Object.assign(estado, parche);
  emit(evento, parche);
}

export function alternarCategoria(cat) {
  if (estado.categorias.has(cat)) estado.categorias.delete(cat);
  else estado.categorias.add(cat);
  emit("filtros");
}

export function limpiarCategorias() {
  estado.categorias.clear();
  emit("filtros");
}

export function alternarCapa(nombre) {
  estado.capas[nombre] = !estado.capas[nombre];
  emit("capas");
}

export function vistaVisible(v) {
  return estado.vista === v;
}
