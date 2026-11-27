// ArenAI · estado global simple (Fase 1)
// Un solo objeto con listeners. Sin frameworks.

const oyentes = new Map();

export const estado = {
  // navegacion
  vista: "mapa",                 // mapa | alcaldia | agente
  idioma: "es",                  // es | en
  modoAccesible: false,

  // tiempo y escenario
  hora: 18,
  fecha: "2026-11-26",
  escenario: "boca",             // normal | boca | partido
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
    satelite: false,       // Esri World Imagery a viewport completo (apagado por defecto)
    eventos: true,        // encendida por defecto (anexo de David)
    cierres: true         // encendida por defecto (anexo de David)
  },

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
