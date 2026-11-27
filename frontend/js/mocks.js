// ArenAI · mocks (Fase 1)
// Implementaciones simuladas con el MISMO contrato que tendra la API real.
// Todo lo que sale de aqui esta marcado como simulado.

import { UMBRAL_VERDE, UMBRAL_ROJO, ESCENARIOS, RITMOS, AFINIDAD_CATEGORIA } from "./config.js";

// ---------- carga de datos semilla ----------
const cache = {};
async function cargarJSON(ruta) {
  if (cache[ruta]) return cache[ruta];
  const r = await fetch(ruta, { cache: "no-store" });
  if (!r.ok) throw new Error(`No se pudo cargar ${ruta} (HTTP ${r.status})`);
  cache[ruta] = await r.json();
  return cache[ruta];
}

export const getSitiosRaw = () => cargarJSON("./data/sitios.json");
export const getEventosRaw = () => cargarJSON("./data/eventos.json");
export const getZonasRaw = () => cargarJSON("./data/zonas_seguridad.json");
export const getTransporteRaw = () => cargarJSON("./data/transporte.json");
export const getNegociosRaw = () => cargarJSON("./data/negocios.json");
export const getReciclajeRaw = () => cargarJSON("./data/reciclaje.json");
export const getOcupacionPreciosRaw = () => cargarJSON("./data/mock_ocupacion_precios.json");

// ---------- curvas base por categoria (24 valores) ----------
const CURVAS = {
  playa:       [.02,.01,.01,.01,.02,.05,.15,.30,.45,.62,.75,.85,.90,.90,.85,.75,.68,.58,.42,.28,.16,.08,.05,.03],
  natural:     [.05,.03,.02,.02,.03,.10,.25,.35,.40,.45,.50,.50,.48,.45,.45,.50,.60,.70,.75,.65,.50,.30,.15,.08],
  cultural:    [0,0,0,0,0,0,0,.05,.20,.40,.55,.60,.50,.45,.55,.60,.50,.30,.10,0,0,0,0,0],
  gastronomico:[.02,.01,0,0,.05,.15,.30,.35,.30,.30,.45,.70,.85,.70,.40,.30,.35,.50,.70,.80,.65,.40,.15,.05],
  carnaval:    [.05,.02,0,0,0,.02,.05,.10,.20,.30,.35,.40,.40,.40,.45,.50,.55,.60,.55,.45,.35,.20,.10,.05],
  deportivo:   [0,0,0,0,0,.02,.05,.08,.10,.10,.10,.10,.10,.10,.12,.15,.20,.25,.30,.30,.20,.10,.05,0],
  artesanal:   [0,0,0,0,0,0,.05,.15,.35,.50,.55,.50,.40,.40,.45,.40,.25,.10,0,0,0,0,0,0],
  compras:     [0,0,0,0,0,0,0,.02,.05,.15,.35,.50,.60,.60,.60,.65,.70,.75,.80,.70,.40,.10,0,0]
};

// hash determinista del id -> factor 0.80 .. 1.10
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}
const factorSitio = (id) => 0.80 + hash(id) * 0.30;

function factorDia(fecha) {
  const d = new Date(fecha + "T12:00:00");
  const dow = d.getDay();
  if (dow === 0 || dow === 6) return 1.2;   // fin de semana
  if (dow === 5) return 1.08;                // viernes
  return 1.0;
}

export function estadoDe(ocupacion) {
  if (ocupacion > UMBRAL_ROJO) return "rojo";
  if (ocupacion >= UMBRAL_VERDE) return "amarillo";
  return "verde";
}

// ---------- prediccion ----------
async function prediccionBase({ hora, fecha, escenario }) {
  const sitios = (await getSitiosRaw()).sitios;
  const eventos = await getEventosRaw();
  const esc = ESCENARIOS[escenario] || ESCENARIOS.normal;
  const eventosActivos = esc.eventoId
    ? eventos.filter(e => e.id === esc.eventoId && e.fecha === fecha)
    : [];

  // El mock del equipo (mock_ocupacion_precios.json) trae la ocupacion real
  // por hora y escenario, ya en PORCENTAJE (9.5 = 9,5 %). El front trabaja con
  // razon, asi que se divide entre 100.
  const mockOcup = await getMockOcupacion(escenario, hora);

  const salida = sitios.map(s => {
    let ocup_pct = null;

    const delMock = mockOcup.get(s.id);
    if (delMock) {
      ocup_pct = delMock.ocupacion_pct;
    } else {
      // fallback: la curva base por categoria (razon)
      const curva = CURVAS[s.categoria] || CURVAS.cultural;
      const fDia = factorDia(fecha);
      let ocup = (curva[hora] || 0) * factorSitio(s.id) * fDia;
      let impacto = 0;
      for (const ev of eventosActivos) {
        if (hora < ev.hora_inicio || hora > ev.hora_fin) continue;
        for (const imp of ev.sitios_impactados) {
          if (imp.sitio_id !== s.id) continue;
          // el pico del evento es a las 18:00, con cola hacia el final
          const dist = Math.abs(hora - 18);
          const peso = dist === 0 ? 1 : dist === 1 ? 0.86 : dist === 2 ? 0.62 : dist === 3 ? 0.4 : 0.22;
          const aporte = (imp.impacto || 0) * (imp.boost !== undefined ? imp.boost : 0.9) * peso;
          ocup += aporte;
          impacto = Math.max(impacto, aporte);
        }
      }
      ocup_pct = ocup * 100;
    }

    // de porcentaje a razon: el resto del front trabaja con 0..1
    const ocup = ocup_pct / 100;
    const visitantes = Math.round(ocup * s.capacidad);
    const ocupacion_pct = Math.round(ocup * 1000) / 1000;
    return {
      sitio_id: s.id,
      visitantes,
      capacidad: s.capacidad,
      ocupacion_pct,
      estado: estadoDe(ocupacion_pct),
      confianza: 0.62
    };
  });

  return { hora, fecha, escenario, simulado: true, sitios: salida };
}

/** Ocupacion por sitio y hora desde el mock del equipo (ya en porcentaje). */
async function getMockOcupacion(escenario, hora) {
  const datos = await getOcupacionPreciosRaw();
  const fechas = datos.fechas || {};
  const clave = fechas[escenario] ? escenario : (Object.keys(fechas)[0] || "boca");
  const mapa = new Map();
  for (const s of datos.sitios || []) {
    const esc = s.escenarios && s.escenarios[clave];
    if (!esc) continue;
    const punto = (esc.ocupacion_horaria || []).find(p => p.hora === hora);
    if (!punto) continue;
    mapa.set(s.sitio_id, { ocupacion_pct: punto.ocupacion_pct, semaforo: punto.semaforo });
  }
  return mapa;
}

// ---------- alertas ----------
const ENTIDADES = {
  transmetro: "Transmetro",
  transito: "Secretaria de Transito",
  movilidad: "Secretaria de Movilidad",
  turismo: "Secretaria de Turismo",
  policia: "Policia"
};

function accionesDe(row, sitio, eventoActivo) {
  const acciones = [];
  if (row.estado === "rojo") {
    if (eventoActivo) {
      acciones.push({
        accion: `Desviar transito y cerrar carril cerca de ${sitio.nombre}`,
        entidad: ENTIDADES.transito
      });
      acciones.push({
        accion: "Abrir parqueaderos temporales y activar guia de desvío",
        entidad: ENTIDADES.movilidad
      });
    }
    if (sitio.categoria === "playa" || sitio.categoria === "natural") {
      acciones.push({ accion: "Enviar guias y salvavidas al punto", entidad: ENTIDADES.turismo });
    }
    if (eventoActivo && eventoActivo.hora_fin >= 22) {
      acciones.push({ accion: "Reforzar presencia policial en el punto", entidad: ENTIDADES.policia });
    }
    if (!acciones.length) {
      acciones.push({ accion: `Subir frecuencia de Transmetro en rutas hacia ${sitio.nombre}`, entidad: ENTIDADES.transmetro });
    }
  } else if (row.estado === "amarillo") {
    acciones.push({ accion: `Preparar apertura de parqueadero adicional en ${sitio.nombre}`, entidad: ENTIDADES.movilidad });
  }
  return acciones;
}

async function alertasBase({ hora, escenario }) {
  const pred = await prediccionBase({ hora, fecha: "2026-11-26", escenario });
  const sitios = (await getSitiosRaw()).sitios;
  const eventos = await getEventosRaw();
  const esc = ESCENARIOS[escenario] || ESCENARIOS.normal;
  const ev = esc.eventoId ? eventos.find(e => e.id === esc.eventoId) : null;

  const out = [];
  for (const row of pred.sitios) {
    if (row.estado !== "rojo" && row.estado !== "amarillo") continue;
    const sitio = sitios.find(s => s.id === row.sitio_id);
    if (!sitio) continue;
    const acts = accionesDe(row, sitio, ev);
    if (!acts.length) continue;
    acts.slice(0, 2).forEach((a, i) => {
      out.push({
        id: `al-${row.sitio_id}-${i}-${hora}`,
        sitio_id: row.sitio_id,
        sitio_nombre: sitio.nombre,
        nivel: row.estado,
        mensaje: `${sitio.nombre} esta en ${row.estado === "rojo" ? "rojo" : "amarillo"} con ${row.visitantes} visitantes estimados (${Math.round(row.ocupacion_pct * 100)} % de capacidad).`,
        accion: a.accion,
        entidad: a.entidad,
        hora,
        estado: "nueva"
      });
    });
  }
  return { alertas: out };
}

// ---------- KPIs ----------
async function kpisBase({ hora, escenario }) {
  const pred = await prediccionBase({ hora, fecha: "2026-11-26", escenario });
  const { alertas } = await alertasBase({ hora, escenario });
  const visitantes = pred.sitios.reduce((s, r) => s + r.visitantes, 0);
  const rojos = pred.sitios.filter(r => r.estado === "rojo").length;
  const amarillos = pred.sitios.filter(r => r.estado === "amarillo").length;
  const prom = pred.sitios.reduce((s, r) => s + r.ocupacion_pct, 0) / pred.sitios.length;
  return {
    visitantes_estimados: visitantes,
    sitios_rojo: rojos,
    sitios_amarillo: amarillos,
    ocupacion_promedio_pct: Math.round(prom * 1000) / 1000,
    alertas_activas: alertas.length,
    simulado: true
  };
}

// ---------- serie de 24 horas ----------
async function serieBase({ sitioId, fecha, escenario }) {
  const puntos = [];
  for (let h = 0; h < 24; h++) {
    const pred = await prediccionBase({ hora: h, fecha: fecha || "2026-11-26", escenario });
    const row = pred.sitios.find(r => r.sitio_id === sitioId);
    if (row) puntos.push({ hora: h, visitantes: row.visitantes, ocupacion_pct: row.ocupacion_pct, estado: row.estado });
  }
  return { sitio_id: sitioId, puntos };
}

// ---------- geodesia ----------
export function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function rutaBase({ origenId, destinoId }) {
  const sitios = (await getSitiosRaw()).sitios;
  const zonas = await getZonasRaw();
  const transp = await getTransporteRaw();
  const o = sitios.find(s => s.id === origenId), d = sitios.find(s => s.id === destinoId);
  if (!o || !d) throw new Error("Sitio no encontrado");

  const directo = haversine(o, d);
  const distancia_m = Math.round(directo * 1.3);          // factor de calle
  const a_pie = distancia_m <= 1500;
  const modo = a_pie ? "a_pie" : "transmetro_taxi";
  const tiempo_min = Math.max(1, Math.round(distancia_m / 75));  // 4,5 km/h

  // seguridad: promedio ponderado de las zonas que toca
  const punto = { lat: (o.lat + d.lat) / 2, lng: (o.lng + d.lng) / 2 };
  const zonasTocadas = zonas.filter(z => haversine(punto, { lat: z.centro[1], lng: z.centro[0] }) <= z.radio_m + distancia_m);
  const puntaje = zonasTocadas.length
    ? Math.round((zonasTocadas.reduce((s, z) => s + z.puntaje, 0) / zonasTocadas.length) * 10) / 10
    : 3;
  const etiqueta = puntaje <= 2 ? "baja" : puntaje <= 3.4 ? "media" : puntaje <= 4.2 ? "alta" : "muy alta";

  // punto intermedio para que la linea no sea recta
  const mid = { lat: (o.lat + d.lat) / 2 + 0.0022, lng: (o.lng + d.lng) / 2 - 0.003 };
  const geometria = [[o.lng, o.lat], [mid.lng, mid.lat], [d.lng, d.lat]];

  let recomendacion = a_pie
    ? "Camina, esta muy cerca."
    : "Te recomendamos Transmetro o taxi para este trayecto.";
  if (!a_pie) {
    let parada = null, mejor = 1e9;
    for (const p of transp.transmetro) {
      const dd = haversine({ lat: o.lat, lng: o.lng }, p);
      if (dd < mejor) { mejor = dd; parada = p; }
    }
    if (parada) recomendacion = `Te recomendamos Transmetro (parada mas cercana: ${parada.nombre}) o taxi.`;
  }
  if (puntaje >= 4) recomendacion += " Ruta con mayor incidencia reportada; de noche preferible ir acompanado.";

  return {
    origen: origenId,
    destino: destinoId,
    modo,
    distancia_m,
    tiempo_min,
    seguridad: { puntaje, etiqueta, nota: "aproximado · fuentes públicas" },
    geometria,
    recomendacion,
    simulado: true
  };
}

// ---------- itinerarios ----------
async function itinerarioBase(form) {
  const sitios = (await getSitiosRaw()).sitios;
  const dias = Math.max(1, Math.min(7, Number(form.dias) || 2));
  const presupuesto = Number(form.presupuesto) || 0;
  const tipos = new Set(form.categorias || []);
  const ritmo = form.ritmo || "normal";
  const porDia = RITMOS[ritmo] || 3;
  const horaInicio = Number(form.horaInicio) || 9;
  const soloAccesibles = !!form.accesible;
  const enIngles = form.idioma === "en";
  const escenario = form.escenario || "normal";
  const fecha = form.fecha || "2026-11-26";

  let candidatos = sitios.filter(s => (tipos.size === 0 || tipos.has(s.categoria)));
  if (soloAccesibles) candidatos = candidatos.filter(s => s.accesible);
  if (!candidatos.length) candidatos = sitios.filter(s => (tipos.size === 0 || tipos.has(s.categoria)));

  const resultado = { dias: [], costo_total_cop: 0, notas: [] };
  let gasto = 0;
  const usados = new Set();

  // ordenamos por popularidad: el sitio mascodiciado de la categoria primero.
  // si ese sitio esta en rojo a la hora, el planificador lo cambia por el verde mas cercano.
  const popularidad = (s, hora) => {
    const curva = CURVAS[s.categoria] || CURVAS.cultural;
    return (curva[hora] || 0) * factorSitio(s.id) * factorDia(fecha);
  };

  for (let d = 1; d <= dias; d++) {
    const items = [];
    let hora = horaInicio;
    for (let k = 0; k < porDia; k++) {
      const pendientes = candidatos.filter(s => !usados.has(s.id));
      if (!pendientes.length) break;

      // el mas popular de los que quedan
      pendientes.sort((a, b) => popularidad(b, hora) - popularidad(a, hora));
      const elegido = pendientes[0];
      usados.add(elegido.id);

      const pred = await prediccionBase({ hora, fecha, escenario });
      let row = pred.sitios.find(r => r.sitio_id === elegido.id);
      let sitio = elegido;
      let reemplazo = null;

      if (row && row.estado === "rojo") {
        // cambia por el verde mas cercano: primero de la misma categoria,
        // luego de una categoria afina (playa -> natural, etc.)
        const cats = AFINIDAD_CATEGORIA[elegido.categoria] || [elegido.categoria];
        const alternativos = [];
        for (const cat of cats) {
          for (const alt of sitios) {
            if (alt.categoria !== cat) continue;
            if (alt.id === elegido.id || usados.has(alt.id)) continue;
            if (soloAccesibles && !alt.accesible) continue;
            const r2 = pred.sitios.find(x => x.sitio_id === alt.id);
            if (!r2 || r2.estado !== "verde") continue;
            alternativos.push({
              alt, r2,
              km: haversine(elegido, alt) / 1000,
              afin: cats.indexOf(cat)
            });
          }
        }
        alternativos.sort((a, b) => (a.afin - b.afin) || (a.km - b.km));
        if (alternativos.length) {
          const nuevo = alternativos[0];
          reemplazo = { sitio_id: elegido.id, razon: `en rojo a las ${hora}:00` };
          sitio = nuevo.alt;
          row = nuevo.r2;
          usados.add(nuevo.alt.id);
        }
      }

      const costo = sitio.tarifa_cop || 0;
      if (gasto + costo > presupuesto && items.length && costo > 0) {
        resultado.notas.push("Presupuesto agotado: los sitios pagos que faltan quedan para el siguiente dia.");
        break;
      }
      gasto += costo;

      items.push({
        orden: items.length + 1,
        sitio_id: sitio.id,
        hora,
        estado_prediccion: row ? row.estado : "verde",
        costo_cop: costo,
        motivo: motivoItem(sitio, row, hora, enIngles),
        reemplazo_de: reemplazo
      });
      hora += 3;
      if (hora > 21) hora = horaInicio;
    }

    // tramos entre sitios consecutivos
    const tramos = [];
    for (let i = 0; i < items.length - 1; i++) {
      const a = sitios.find(s => s.id === items[i].sitio_id);
      const b = sitios.find(s => s.id === items[i + 1].sitio_id);
      if (!a || !b) continue;
      const dm = Math.round(haversine(a, b) * 1.3);
      tramos.push({
        origen: a.id, destino: b.id,
        modo: dm <= 1500 ? "a_pie" : "transmetro_taxi",
        distancia_m: dm
      });
    }
    resultado.dias.push({ dia: d, items, tramos });
  }

  resultado.costo_total_cop = gasto;
  resultado.id = "it-mock-1";
  resultado.idioma = form.idioma || "es";
  resultado.simulado = true;
  resultado.notas.push(enIngles ? "Bring water and sunscreen" : "Lleva agua y bloqueador");
  resultado.notas.push(enIngles ? "Simulated data" : "Datos simulados");
  return resultado;
}

function motivoItem(sitio, row, hora, enIngles) {
  const estado = row ? row.estado : "verde";
  const cat = sitio.categoria;
  if (enIngles) {
    const base = { cultural: "Culture", playa: "Beach", natural: "Nature", gastronomico: "Food", carnaval: "Carnival", deportivo: "Sports", artesanal: "Crafts", compras: "Shopping" }[cat] || cat;
    return `${base}${sitio.accesible ? ", accessible" : ""} and ${estado} at ${hora}:00`;
  }
  const base = { cultural: "Cultural", playa: "Playa", natural: "Natural", gastronomico: "Gastronomico", carnaval: "Carnaval", deportivo: "Deportivo", artesanal: "Artesanal", compras: "Compras" }[cat] || cat;
  return `${base}${sitio.accesible ? " y accesible" : ""} y en ${estado} a las ${hora}:00`;
}

// ---------- chat del agente ----------
async function chatBase({ mensajes, idioma }) {
  const ultimo = (mensajes || []).filter(m => m.rol === "usuario").pop();
  const texto = (ultimo?.texto || "").toLowerCase();
  const en = idioma === "en";
  const pred = await prediccionBase({ hora: 18, fecha: "2026-11-26", escenario: "boca" });
  const sitios = (await getSitiosRaw()).sitios;

  let respuesta = "", acciones = [];

  if (/boca|malecon|banderazo/.test(texto)) {
    const m = pred.sitios.find(r => r.sitio_id === "gran-malecon");
    const alt = pred.sitios.filter(r => r.estado === "verde" && r.sitio_id !== "gran-malecon").slice(0, 3);
    respuesta = en
      ? `At 18:00 the Gran Malecon is at ${Math.round(m.visitantes)} visitors (${Math.round(m.ocupacion_pct * 100)} %, red). Best alternatives right now: ${alt.map(a => sitios.find(s => s.id === a.sitio_id)?.nombre).join(", ")}.`
      : `A las 18:00 el Gran Malecon tiene ${Math.round(m.visitantes)} visitantes (${Math.round(m.ocupacion_pct * 100)} %, en rojo). Mejores alternativas ahora: ${alt.map(a => sitios.find(s => s.id === a.sitio_id)?.nombre).join(", ")}.`;
    acciones = [{ tipo: "mostrar_sitio", payload: { sitio_id: "gran-malecon" } }];
  } else if (/playa|beach/.test(texto)) {
    const playa = pred.sitios.filter(r => {
      const s = sitios.find(x => x.id === r.sitio_id);
      return s && s.categoria === "playa";
    });
    const total = playa.reduce((s, r) => s + r.visitantes, 0);
    respuesta = en
      ? `There are ${Math.round(total)} estimated visitors across the beaches right now (simulated). The busiest is ${sitios.find(s => s.id === playa.sort((a, b) => b.visitantes - a.visitantes)[0].sitio_id)?.nombre}.`
      : `Hay ${Math.round(total)} visitantes estimados en las playas ahora (simulado). La masLlena es ${sitios.find(s => s.id === playa.sort((a, b) => b.visitantes - a.visitantes)[0].sitio_id)?.nombre}.`;
  } else if (/comida|comer|food|gastr/.test(texto)) {
    respuesta = en
      ? "Try the Parque Washington and Mercado de Granos area; both keep green in the afternoon (simulated)."
      : "Te recomendamos la zona gastronomica del Parque Washington y el Mercado de Granos; ambos se mantienen en verde por la tarde (simulado).";
  } else if (/accesib|accessib|discap/.test(texto)) {
    const acc = sitios.filter(s => s.accesible).slice(0, 4).map(s => s.nombre);
    respuesta = en ? `Accessible places worth visiting: ${acc.join(", ")}.` : `Sitios accesibles que te recomendamos: ${acc.join(", ")}.`;
  } else if (/como llego|cómo llego|transmetro|ruta|how do i get/.test(texto)) {
    respuesta = en
      ? "For a walking route, open any site card and use \"How to walk there from…\". Transmetro stops are shown in the Transmetro layer."
      : "Para una ruta a pie, abre la ficha de un sitio y usa «Como llegar a pie desde…». Las paradas de Transmetro estan en la capa Transmetro.";
  } else if (/que sitio|which site|recomi|recomend/.test(texto)) {
    const verdes = pred.sitios.filter(r => r.estado === "verde").slice(0, 3).map(r => sitios.find(s => s.id === r.sitio_id)?.nombre);
    respuesta = en ? `Right now these have space: ${verdes.join(", ")}.` : `Ahora mismo estos tienen espacio: ${verdes.join(", ")}.`;
  } else {
    respuesta = en
      ? "I did not get that. Try: where to eat, which site is in red, how do I get there, or accessible places."
      : "No entendi. Prueba con: donde comer, que sitio esta en rojo, como llego, o sitios accesibles.";
  }

  return { respuesta, idioma: en ? "en" : "es", acciones };
}

// ---------- preguntas en lenguaje natural (reglas) ----------
async function nlBase(texto) {
  const q = (texto || "").toLowerCase();
  const pred = await prediccionBase({ hora: 18, fecha: "2026-11-26", escenario: "boca" });
  const sitios = (await getSitiosRaw()).sitios;
  const nombreDe = (id) => sitios.find(s => s.id === id)?.nombre || id;

  if (/rojo|red|satur/.test(q)) {
    const rojos = pred.sitios.filter(r => r.estado === "rojo");
    return {
      pregunta: texto,
      respuesta: `A las 18:00 hay ${rojos.length} sitios en rojo: ${rojos.map(r => nombreDe(r.sitio_id)).join(", ") || "ninguno"}.`,
      sql: null,
      filas: rojos.map(r => ({ sitio: nombreDe(r.sitio_id), visitantes: r.visitantes, ocupacion_pct: `${Math.round(r.ocupacion_pct * 100)} %`, estado: r.estado })),
      fuente: "reglas"
    };
  }
  if (/playa|beach/.test(q)) {
    const playa = pred.sitios.filter(r => {
      const s = sitios.find(x => x.id === r.sitio_id);
      return s && s.categoria === "playa";
    });
    const total = playa.reduce((s, r) => s + r.visitantes, 0);
    return {
      pregunta: texto,
      respuesta: `Hay ${Math.round(total)} visitantes estimados en los sitios de playa a las 18:00.`,
      sql: null,
      filas: playa.map(r => ({ sitio: nombreDe(r.sitio_id), visitantes: r.visitantes, ocupacion_pct: `${Math.round(r.ocupacion_pct * 100)} %` })),
      fuente: "reglas"
    };
  }
  if (/malecon|6 pm|18/.test(q)) {
    const m = pred.sitios.find(r => r.sitio_id === "gran-malecon");
    const alt = pred.sitios.filter(r => r.estado === "verde" && r.sitio_id !== "gran-malecon").slice(0, 3);
    return {
      pregunta: texto,
      respuesta: `El Malecon esta al ${Math.round(m.ocupacion_pct * 100)} % a las 18:00. Activa Transmetro hacia la zona, abre parqueaderos temporales y desvia a: ${alt.map(r => nombreDe(r.sitio_id)).join(", ")}.`,
      sql: null,
      filas: alt.map(r => ({ sitio: nombreDe(r.sitio_id), estado: r.estado, visitors: r.visitantes })),
      fuente: "reglas"
    };
  }
  if (/parqueadero|parking/.test(q)) {
    const t = await getTransporteRaw();
    return {
      pregunta: texto,
      respuesta: `Hay ${t.parqueaderos.length} parqueaderos en el mapa, ${t.parqueaderos.filter(p => p.temporal).length} de ellos temporales para eventos.`,
      sql: null,
      filas: t.parqueaderos.map(p => ({ nombre: p.nombre, cupos: p.cupos, temporal: p.temporal ? "si" : "no" })),
      fuente: "reglas"
    };
  }
  if (/visitante|visitantes|cuanto|cuantas/.test(q)) {
    const total = pred.sitios.reduce((s, r) => s + r.visitantes, 0);
    return {
      pregunta: texto,
      respuesta: `Se estiman ${Math.round(total)} visitantes en la ciudad a las 18:00 (simulado).`,
      sql: null,
      filas: pred.sitios.slice(0, 10).map(r => ({ sitio: nombreDe(r.sitio_id), visitantes: r.visitantes, estado: r.estado })),
      fuente: "reglas"
    };
  }
  return {
    pregunta: texto,
    respuesta: "No entendi, prueba con: que sitios estan en rojo, cuantos visitantes hay en playa, que hago con el Malecon a las 6 pm, o donde abro parqueaderos.",
    sql: null,
    filas: [],
    fuente: "reglas"
  };
}

// ---------- transcripcion (simulada) ----------
async function transcribirBase(blob) {
  return { texto: "Consulta simulada: como llegar al Malecon en Transmetro", idioma: "es" };
}

// ============================================================
// EXPORTES: mismas firmas que usara la API real
// ============================================================
export const mocks = {
  getSitios: async ({ categorias, accesible } = {}) => {
    const todos = (await getSitiosRaw()).sitios;
    const filtrados = todos.filter(s => {
      if (categorias && categorias.length && !categorias.includes(s.categoria)) return false;
      if (accesible && !s.accesible) return false;
      return true;
    });
    return { sitios: filtrados };
  },
  getPrediccion: prediccionBase,
  getSerie: serieBase,
  getKpis: kpisBase,
  getAlertas: alertasBase,
  atenderAlerta: async (id) => ({ id, estado: "atendida" }),
  preguntarNL: nlBase,
  planearItinerario: itinerarioBase,
  chatAgente: chatBase,
  getRutaDatos: rutaBase,
  getNegocios: async (sitioId) => {
    const todos = await getNegociosRaw();
    return { negocios: todos.filter(n => n.sitio_id === sitioId) };
  },
  getPrecios: async (sitioId) => {
    const datos = await getOcupacionPreciosRaw();
    const s = (datos.sitios || []).find(x => x.sitio_id === sitioId);
    return {
      precios: s ? s.precios : null,
      simulado: true
    };
  },
  getReciclaje: async () => ({ puntos: await getReciclajeRaw() }),
  transcribir: transcribirBase,
  getEventos: async ({ desde, hasta } = {}) => {
    const todos = await getEventosRaw();
    const filtrados = todos.filter(e => {
      if (desde && e.fecha < desde) return false;
      if (hasta && e.fecha > hasta) return false;
      return true;
    });
    const sitios = (await getSitiosRaw()).sitios;
    return {
      eventos: filtrados.map(e => {
        const s = sitios.find(x => x.id === e.sitio_id);
        const impacto = Math.max(...e.sitios_impactados.map(i => i.impacto), 0);
        return {
          id: e.id,
          nombre: e.nombre,
          tipo: e.tipo,
          inicio: e.inicio,
          fin: e.fin,
          fecha: e.fecha,
          hora_inicio: e.hora_inicio,
          hora_fin: e.hora_fin,
          asistentes_estimados: e.asistentes_estimados,
          sitio_id: e.sitio_id,
          sitio_nombre: s ? s.nombre : null,
          lat: s ? s.lat : null,
          lng: s ? s.lng : null,
          radio_influencia_m: e.radio_influencia_m,
          impacto: impacto >= 0.85 ? "rojo" : impacto >= 0.5 ? "amarillo" : "verde",
          aproximado: e.aproximado !== false,
          sitios_impactados: e.sitios_impactados.map(i => ({ sitio_id: i.sitio_id, impacto: i.impacto }))
        };
      })
    };
  },
  getCierres: async ({ fecha, hora } = {}) => {
    const crudo = await fetch("./data/cierres_via.json").then(r => r.json());
    const features = (crudo.features || []).filter(f => {
      const p = f.properties || {};
      const momento = new Date(`${fecha}T${String(hora).padStart(2, "0")}:00:00`);
      const ini = new Date(p.inicio), fin = new Date(p.fin);
      return momento >= ini && momento <= fin;
    });
    return { type: "FeatureCollection", features };
  },
  getMetricasModelo: async () => ({
    mae: null, mape: null, accuracy_semaforo: null,
    modelo: "simulado",
    nota: "Modelo no disponible en modo mock."
  })
};
