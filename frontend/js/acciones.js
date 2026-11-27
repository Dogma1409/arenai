// ArenAI · registro de acciones que el chat puede ejecutar (parte 1)
import { CATEGORIAS, MAPA } from "./config.js";
import { estado, emit } from "./state.js";
import { irAVista, enfocarSitio, refrescarCapas, ajustarARuta } from "./map.js";
import {
  pintarFicha, pintarListaSitios, pintarChipsCategorias,
  aplicarFiltrosDesdeAgente, sitioAbiertoAhora
} from "./panel.js";
import {
  tramarRuta, tramarRutaDesdeCoords, verItinerarioUsuario,
  nuevoItinerario, pedirGeolocalizacion, enAreaMetropolitana
} from "./rutas.js";
import { elegirRutaGastro, rutasGastronomicas } from "./gastro.js";

const ALIAS_TIPO = {
  playa: "playa", playas: "playa", beach: "playa",
  gastronomico: "gastronomico", gastro: "gastronomico", comida: "gastronomico",
  food: "gastronomico", comer: "gastronomico",
  cultural: "cultural", cultura: "cultural", museo: "cultural",
  natural: "natural", naturaleza: "natural",
  parque: "parque", parques: "parque",
  carnaval: "carnaval",
  deportivo: "deportivo", deporte: "deportivo", estadio: "deportivo",
  artesanal: "artesanal", artesania: "artesanal",
  compras: "compras", shopping: "compras"
};

const MODO_OSRM = { pie: "foot", bus: "car", taxi: "car", foot: "foot", car: "car" };

function hallarSitio(idONombre) {
  if (!idONombre) return null;
  const q = String(idONombre).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const sitios = estado.sitios || [];
  return sitios.find(s => s.id === idONombre)
    || sitios.find(s => String(s.id).toLowerCase() === q)
    || sitios.find(s => String(s.nombre || "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").includes(q));
}

function tipoCanon(tipo) {
  if (!tipo) return null;
  const k = String(tipo).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  return ALIAS_TIPO[k] || (CATEGORIAS[k] ? k : null);
}

function irAMapa() {
  emit("cambiar-vista", "mapa");
}

async function coordsOrigen(origen) {
  if (origen === "mi_ubicacion") {
    if (estado.origenUsuario?.lat != null) {
      return { lat: estado.origenUsuario.lat, lng: estado.origenUsuario.lng, etiqueta: "tu ubicación" };
    }
    const gps = await Promise.race([
      pedirGeolocalizacion(),
      new Promise((resolve) => setTimeout(() => resolve(null), 1200))
    ]);
    if (gps && enAreaMetropolitana(gps)) {
      estado.origenUsuario = gps;
      return { ...gps, etiqueta: "tu ubicación" };
    }
    const c = MAPA.barranquilla.centro;
    return { lat: c[1], lng: c[0], etiqueta: "el centro de Barranquilla" };
  }
  const s = hallarSitio(origen);
  if (!s) return null;
  return { lat: s.lat, lng: s.lng, etiqueta: s.nombre, id: s.id };
}

async function mostrar_vista(args = {}) {
  const raw = String(args.vista || "").toLowerCase();
  const vista = raw === "itinerario" ? "agente" : raw;
  if (!["mapa", "agente", "alcaldia"].includes(vista)) {
    return "No reconozco esa vista. Usa mapa, itinerario o alcaldía.";
  }
  emit("cambiar-vista", vista);
  if (vista === "mapa") return "Estás en el mapa.";
  if (vista === "agente") return "Abro el plan de itinerario.";
  return "Abro el centro de inteligencia de la Alcaldía.";
}

async function buscar_sitios(args = {}) {
  irAMapa();
  const tipo = tipoCanon(args.tipo);
  const texto = args.texto != null ? String(args.texto) : "";
  const accesible = args.accesible === true || args.accesible === "true";
  const abierto = args.abierto_ahora === true || args.abierto_ahora === "true";
  aplicarFiltrosDesdeAgente({
    tipo: tipo || undefined,
    texto,
    accesible: args.accesible != null ? accesible : undefined
  });
  let lista = estado.sitios || [];
  if (tipo) lista = lista.filter(s => s.categoria === tipo);
  if (accesible) lista = lista.filter(s => s.accesible);
  if (texto) {
    const nq = texto.toLowerCase();
    lista = lista.filter(s => `${s.nombre} ${s.id} ${s.categoria}`.toLowerCase().includes(nq));
  }
  if (abierto) {
    lista = lista.filter(s => sitioAbiertoAhora(s.horario, estado.hora, estado.fecha) !== false);
  }
  const top = lista.slice(0, 5);
  const nombres = top.map(s => s.nombre);
  if (!nombres.length) return "No encontré sitios con esos filtros.";
  return `Encontré ${nombres.length} sitio${nombres.length === 1 ? "" : "s"}: ${nombres.join(", ")}.`;
}

async function abrir_ficha(args = {}) {
  const s = hallarSitio(args.sitio_id || args.sitio);
  if (!s) return "No encontré ese sitio para abrir la ficha.";
  irAMapa();
  estado.sitioSeleccionado = s.id;
  emit("sitio-click", s.id);
  enfocarSitio(s.id);
  await pintarFicha(s.id);
  pintarListaSitios();
  return `Abrí la ficha de ${s.nombre}.`;
}

async function ir_a(args = {}) {
  irAMapa();
  const z = String(args.zona || "").toLowerCase().replace(/\s+/g, "_");
  if (z.includes("puerto")) {
    irAVista("puertoColombia");
    return "Voy a la vista de Puerto Colombia.";
  }
  irAVista("barranquilla");
  return "Voy a la vista de Barranquilla.";
}

async function ruta(args = {}) {
  const dest = hallarSitio(args.destino);
  if (!dest) return "Necesito un destino válido (sitio_id) para trazar la ruta.";
  const modoUi = String(args.modo || "pie").toLowerCase();
  const modoOsrm = MODO_OSRM[modoUi] || "foot";
  const etiquetaModo = modoUi === "bus" ? "en bus" : modoUi === "taxi" ? "en taxi" : "a pie";
  irAMapa();
  const orig = await coordsOrigen(args.origen || "mi_ubicacion");
  if (!orig) return "No pude resolver el origen de la ruta.";

  let dibujo;
  if (orig.id) {
    dibujo = await tramarRuta(orig.id, dest.id, modoOsrm);
    estado.rutaEnMapa = dibujo;
    estado.rutaActiva = dibujo;
    refrescarCapas();
    if (dibujo?.paths?.length) ajustarARuta(dibujo.paths);
    else enfocarSitio(dest.id);
  } else {
    dibujo = await tramarRutaDesdeCoords(
      { lat: orig.lat, lng: orig.lng },
      { lat: dest.lat, lng: dest.lng },
      modoOsrm
    );
  }
  const km = dibujo?.distancia_m != null ? (dibujo.distancia_m / 1000).toFixed(1) : "?";
  const min = dibujo?.tiempo_min != null ? Math.round(dibujo.tiempo_min) : "?";
  const real = dibujo?.ruta_real ? "por calles (OSRM)" : "aproximada";
  return `Ruta ${etiquetaModo} ${real} desde ${orig.etiqueta} hasta ${dest.nombre}: ${km} km, ~${min} min.`;
}

async function armar_itinerario(args = {}) {
  irAMapa();
  let ids = Array.isArray(args.sitios_ids) ? args.sitios_ids.filter(Boolean) : [];
  const tipo = tipoCanon(args.tipo);
  const cantidad = Math.max(1, Math.min(8, Number(args.cantidad) || 4));
  if (!ids.length) {
    let pool = estado.sitios || [];
    if (tipo) pool = pool.filter(s => s.categoria === tipo);
    if (args.accesible) pool = pool.filter(s => s.accesible);
    const pred = estado.prediccion?.sitios || [];
    pool = [...pool].sort((a, b) => {
      const ea = pred.find(x => x.sitio_id === a.id)?.estado;
      const eb = pred.find(x => x.sitio_id === b.id)?.estado;
      const rank = e => (e === "verde" ? 0 : e === "amarillo" ? 1 : 2);
      return rank(ea) - rank(eb);
    });
    ids = pool.slice(0, cantidad).map(s => s.id);
  }
  const sitios = ids.map(id => hallarSitio(id)).filter(Boolean);
  if (!sitios.length) return "No pude armar el itinerario: faltan sitios.";
  estado.paradasItinerario = sitios;
  estado.itinerarioActivo = true;
  try {
    await verItinerarioUsuario();
  } catch (e) { /* OSRM puede fallar; las paradas quedan */ }
  emit("ir-al-mapa");
  return `Itinerario con ${sitios.length} paradas: ${sitios.map(s => s.nombre).join(", ")}.`;
}

async function ruta_gastronomica(args = {}) {
  const id = args.id;
  const cat = rutasGastronomicas();
  const r = cat.find(x => x.id === id) || cat.find(x => String(x.nombre || "").toLowerCase().includes(String(id || "").toLowerCase()));
  if (!r) return "No encontré esa ruta gastronómica.";
  irAMapa();
  await elegirRutaGastro(r.id);
  return `Dibujo la ruta gastronómica «${r.nombre}».`;
}

async function cerrar_todo() {
  nuevoItinerario();
  estado.rutaEnMapa = null;
  estado.rutaActiva = null;
  estado.rutaGastroId = null;
  estado.sitioSeleccionado = null;
  estado.categorias.clear();
  estado.soloAccesibles = false;
  aplicarFiltrosDesdeAgente({ texto: "", accesible: false });
  await pintarFicha(null);
  pintarListaSitios();
  refrescarCapas();
  emit("cambiar-vista", "mapa");
  return "Cerré ficha, filtros, itinerario y rutas. Volviste al mapa.";
}

const REGISTRO = {
  mostrar_vista,
  buscar_sitios,
  abrir_ficha,
  ir_a,
  ruta,
  armar_itinerario,
  ruta_gastronomica,
  cerrar_todo,
  mostrar_sitio: (a) => abrir_ficha({ sitio_id: a?.sitio_id }),
  ruta_gastro: (a) => ruta_gastronomica({ id: a?.id }),
  dibujar_itinerario: (a) => armar_itinerario({ sitios_ids: a?.ids || a?.sitios_ids })
};

export async function ejecutarAccion(nombre, args = {}) {
  const fn = REGISTRO[nombre];
  if (!fn) return `No reconozco la acción «${nombre || ""}».`;
  try {
    return await fn(args || {});
  } catch (e) {
    console.warn("[arenai] acción", nombre, e);
    return `No pude completar «${nombre}».`;
  }
}

/** Intenciones simples para el mock / chips de demo (sin MiniMax). */
export function interpretarAccionChat(texto) {
  const q = String(texto || "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (/cierra todo|cerrar todo|limpia(r)? (el )?mapa/.test(q)) {
    return { nombre: "cerrar_todo", args: {} };
  }
  if (/alcaldia|centro de inteligencia/.test(q) && /muestra|ver|abre|que ve/.test(q)) {
    return { nombre: "mostrar_vista", args: { vista: "alcaldia" } };
  }
  if (/(muestra|abre|ver).*(itinerario|plan)/.test(q) && !/arma|armame|que hago/.test(q)) {
    return { nombre: "mostrar_vista", args: { vista: "itinerario" } };
  }
  if (/puerto colombia/.test(q) && /ir|vista|lleva|vamos/.test(q)) {
    return { nombre: "ir_a", args: { zona: "puerto_colombia" } };
  }
  if (/(vista|ir a) barranquilla/.test(q)) {
    return { nombre: "ir_a", args: { zona: "barranquilla" } };
  }
  if (/ventana al mundo/.test(q) && /ruta|pie|lleva|llegar|como llego/.test(q)) {
    const modo = /taxi/.test(q) ? "taxi" : /bus|transmetro/.test(q) ? "bus" : "pie";
    return { nombre: "ruta", args: { origen: "mi_ubicacion", destino: "monumento-ventana-al-mundo", modo } };
  }
  if (/(abre|ficha|abrir).*(malec[oó]n)|malec[oó]n.*(abre|ficha)/.test(q) || /abre el malecon/.test(q)) {
    return { nombre: "abrir_ficha", args: { sitio_id: "gran-malecon-del-rio" } };
  }
  if (/ruta gastr|desayuno costen|fritos/.test(q) && /ruta|dibuja|muestra/.test(q)) {
    return { nombre: "ruta_gastronomica", args: { id: "ruta-desayuno-costeno-fritos" } };
  }
  if (/accesib/.test(q) && /muestra|busca|sitio/.test(q)) {
    return { nombre: "buscar_sitios", args: { accesible: true } };
  }
  if (/(muestra|busca|donde).*(playas?)|playas? (abiertas|cerca)/.test(q)) {
    return { nombre: "buscar_sitios", args: { tipo: "playa", abierto_ahora: /abiert/.test(q) } };
  }
  if (/(muestra|busca).*(comida|gastro|restaur)/.test(q)) {
    return { nombre: "buscar_sitios", args: { tipo: "gastronomico" } };
  }
  return null;
}

export const ACCIONES = Object.keys(REGISTRO).filter(k => ![
  "mostrar_sitio", "ruta_gastro", "dibujar_itinerario"
].includes(k));

if (typeof window !== "undefined") {
  window.ejecutarAccion = ejecutarAccion;
}
