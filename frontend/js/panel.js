// ArenAI · panel.js — panel izquierdo (filtros y capas) y ficha del sitio
import { CATEGORIAS, ETIQUETA_SEGURIDAD, MAPA } from "./config.js";
import { estado, on, emit, alternarCategoria, limpiarCategorias, alternarCapa } from "./state.js";
import { getNegocios, getPrecios, getReciclaje, getSerie, getVocesAgregado } from "./api.js";
import { tramarRutaDesdeCoords } from "./rutas.js";
import { t, tCategoria, getIdioma } from "./i18n.js";
import { sitiosVisibles, enfocarSitio, refrescarCapas, getDatosCapas } from "./map.js";

const $ = (id) => document.getElementById(id);

const DIST_PIE_M = 2000;
const RADIO_ORIGEN_USUARIO_M = 40000;

function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function haversineM(a, b) {
  const R = 6371000;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

function origenCentro() {
  const c = MAPA.barranquilla.centro;
  return { lat: c[1], lng: c[0], fuente: "centro" };
}

/** Partida: geolocalizacion si esta cerca de Barranquilla; si no, centro de la ciudad. */
function origenPartida() {
  const centro = origenCentro();
  const u = estado.origenUsuario;
  if (u && u.lat != null && u.lng != null && haversineM(u, centro) <= RADIO_ORIGEN_USUARIO_M) {
    return { lat: u.lat, lng: u.lng, fuente: "usuario" };
  }
  return centro;
}

function pedirOrigenUsuario() {
  if (estado.origenPedido || !navigator.geolocation) return;
  estado.origenPedido = true;
  navigator.geolocation.getCurrentPosition(
    pos => {
      estado.origenUsuario = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      if (estado.sitioSeleccionado) pintarFicha(estado.sitioSeleccionado);
    },
    () => {},
    { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 }
  );
}

function parseHoraToken(tok) {
  const m = String(tok).trim().match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = (m[3] || "").toLowerCase().replace(/[\s.]/g, "");
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h + min / 60;
}

function sitioAbiertoAhora(horario, hora, fecha) {
  if (!horario) return null;
  const h = String(horario).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (h.includes("24 hora")) return true;
  const re = /(\d{1,2}(?::\d{2})?\s*(?:a\.?\s*m\.?|p\.?\s*m\.?)?)\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:a\.?\s*m\.?|p\.?\s*m\.?))/gi;
  const rangos = [];
  let m;
  while ((m = re.exec(h))) {
    const a = parseHoraToken(m[1]);
    const b = parseHoraToken(m[2]);
    if (a != null && b != null) rangos.push([a, b]);
  }
  if (!rangos.length) return null;
  for (const [a, b] of rangos) {
    if (b > a) {
      if (hora >= a && hora < b) return true;
    } else if (hora >= a || hora < b) return true;
  }
  return false;
}

function etiquetaSemaforo(estadoS) {
  if (estadoS === "verde") return t("sitio.semaforoVerde");
  if (estadoS === "amarillo") return t("sitio.semaforoAmarillo");
  if (estadoS === "rojo") return t("sitio.semaforoRojo");
  return estadoS;
}


// ============================================================
// PANEL IZQUIERDO
// ============================================================
export function pintarChipsCategorias() {
  const cont = $("chips-categorias");
  cont.innerHTML = "";
  for (const [id, def] of Object.entries(CATEGORIAS)) {
    const b = document.createElement("button");
    b.className = "chip-cat";
    b.dataset.cat = id;
    b.setAttribute("aria-pressed", String(estado.categorias.has(id)));
    b.innerHTML = `<span class="punto" style="background:${def.color}"></span>${def.icono} ${tCategoria(id, def)}`;
    b.addEventListener("click", () => { alternarCategoria(id); pintarChipsCategorias(); refrescarCapas(); pintarListaSitios(); });
    cont.appendChild(b);
  }
}

/** Chip unico "Eventos": filtra el mapa a los sitios con evento activo */
export function pintarChipEventos() {
  const cont = $("chips-eventos");
  if (!cont || cont.childElementCount) return;
  const b = document.createElement("button");
  b.className = "chip-cat";
  b.dataset.cat = "__eventos__";
  b.setAttribute("aria-pressed", "false");
  b.innerHTML = `<span class="punto" style="background:#D62828"></span>🎪 Eventos`;
  b.addEventListener("click", () => {
    const on = b.getAttribute("aria-pressed") === "true";
    b.setAttribute("aria-pressed", String(!on));
    estado.filtroEventos = !on;
    refrescarCapas();
    pintarListaSitios();
  });
  cont.appendChild(b);
}

export function pintarListaSitios() {
  const cont = $("lista-sitios");
  const pred = estado.prediccion;
  let visibles = sitiosVisibles();
  // filtro por evento: solo los sitios con evento activo en la fecha/hora actual
  if (estado.filtroEventos) {
    const conEvento = new Set(
      (estado.eventos || [])
        .filter(e => e.fecha === estado.fecha)
        .flatMap(e => (e.sitios_impactados || []).map(i => i.sitio_id))
    );
    visibles = visibles.filter(s => conEvento.has(s.id));
  }
  cont.innerHTML = "";
  $("contador-sitios").textContent = `${visibles.length}/${estado.sitios.length}`;

  if (!visibles.length) {
    cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2);padding:8px 2px">${t("filtros.sinSitios")}</p>`;
    return;
  }

  const filas = visibles.map(s => {
    const r = pred?.sitios.find(x => x.sitio_id === s.id);
    return { s, occ: r ? r.ocupacion_pct : 0, estado: r ? r.estado : "sin_datos", visitantes: r ? r.visitantes : 0 };
  }).sort((a, b) => b.occ - a.occ);

  for (const f of filas) {
    const el = document.createElement("div");
    el.className = "item-sitio";
    el.dataset.id = f.s.id;
    if (estado.sitioSeleccionado === f.s.id) el.setAttribute("aria-current", "true");
    const color = f.estado === "rojo" ? "var(--rojo)" : f.estado === "amarillo" ? "var(--amarillo)" : f.estado === "verde" ? "var(--verde)" : "var(--azul)";
    el.innerHTML = `
      <div class="nm"><span class="punto" style="background:${color}"></span><span>${f.s.nombre}</span></div>
      <div class="pct" style="color:${color}">${Math.round(f.occ * 100)} %</div>
      <div class="meta">${f.s.categoria} · ${Math.round(f.visitantes)} visitantes</div>`;
    el.addEventListener("click", () => emit("sitio-click", f.s.id));
    cont.appendChild(el);
  }
}

// ============================================================
// FICHA DEL SITIO
// ============================================================
export async function pintarFicha(id) {
  const cont = $("ficha");
  const vacio = $("ficha-vacio");
  const sitio = estado.sitios.find(s => s.id === id);
  if (!sitio) { cont.style.display = "none"; vacio.style.display = ""; return; }

  cont.style.display = "";
  vacio.style.display = "none";

  const pred = estado.prediccion?.sitios.find(r => r.sitio_id === id);
  const occ = pred ? pred.ocupacion_pct : 0;
  const estadoS = pred ? pred.estado : "sin_datos";
  const color = estadoS === "rojo" ? "var(--rojo)" : estadoS === "amarillo" ? "var(--amarillo)" : estadoS === "verde" ? "var(--verde)" : "var(--azul)";
  const cat = CATEGORIAS[sitio.categoria] || { nombre: sitio.categoria, en: sitio.categoria, icono: "📍" };
  const en = getIdioma() === "en";

  const foto = sitio.foto && sitio.foto.includes(".")
    ? sitio.foto
    : "./img/sitios/placeholder.svg";

  const abierto = sitioAbiertoAhora(sitio.horario, estado.hora, estado.fecha);
  const abiertoTxt = abierto == null
    ? ""
    : ` · ${abierto ? t("sitio.abiertoAhora") : t("sitio.cerradoAhora")}`;
  const dest = `${sitio.lat},${sitio.lng}`;
  const origen = origenPartida();
  const originQ = `&origin=${origen.lat},${origen.lng}`;
  const urlTransit = `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=transit${originQ}`;
  const urlDriving = `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving${originQ}`;
  const urlMaps = `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
  pedirOrigenUsuario();

  cont.innerHTML = `
    <div style="padding:14px 14px 0">
      <img class="foto-sitio" src="${foto}" alt="Foto de ${sitio.nombre}" onerror="this.src='./img/sitios/placeholder.svg'">
      <div class="ficha-titulo">${sitio.nombre}</div>
      <div class="ficha-sub">
        <span>${cat.icono} ${tCategoria(sitio.categoria, cat)}</span>
        <span class="badge-estado ${estadoS}" style="color:${color};background:${color}22">${estadoS}</span>
        ${sitio.verificar ? `<span class="nota-sim">${t("sitio.verificar")}</span>` : ""}
      </div>

      <div style="margin-top:12px">
        <div style="display:flex;justify-content:space-between;font-size:11px">
          <span style="color:var(--muted-2)">${t("sitio.ocupacion")} (${etiquetaSemaforo(estadoS)})</span>
          <b style="color:${color}">${Math.round(occ * 100)} %</b>
        </div>
        <div class="barra-ocup"><i style="width:${Math.min(100, occ * 100)}%;background:${color}"></i></div>
      </div>

      <div style="margin-top:10px">
        <div class="fila-dato"><span>${t("sitio.calificacion")}</span><b>${escHtml(sitio.calificacion || sitio.rating || t("sitio.sinCalificacion"))}</b></div>
        <div class="fila-dato"><span>${t("sitio.horario")}</span><b>${escHtml(sitio.horario || t("sitio.horarioSinDato"))}${abiertoTxt}</b></div>
        <div class="fila-dato"><span>${t("sitio.tarifa")}</span><b id="ficha-precios">${escHtml(sitio.tarifa || "—")}</b></div>
        <div class="fila-dato"><span>${t("sitio.direccion")}</span><b>${escHtml(sitio.direccion || "—")}</b></div>
        <div class="fila-dato"><span>${t("sitio.accesible")}</span><b>${sitio.accesible ? t("sitio.accesible") : t("sitio.noAccesible")}</b></div>
        <div class="fila-dato"><span>${t("sitio.accesibleDetalle")}</span><b>${escHtml(sitio.accesible_detalle || "—")}</b></div>
        <div class="fila-dato"><span>${t("sitio.fuente")}</span><b>${escHtml(sitio.fuente || "—")}</b></div>
      </div>
    </div>

    <section class="bloque">
      <h2>${t("sitio.serie")}</h2>
      <div class="grafica-caja"><div class="lienzo"><canvas id="grafica-serie"></canvas></div></div>
    </section>

    <section class="bloque">
      <h2><span>${t("sitio.negocios")}</span><span class="nota-sim">simulado</span></h2>
      <ul class="lista-mini" id="ficha-negocios"><li>${t("cargando")}</li></ul>
    </section>

    <section class="bloque">
      <h2>${t("sitio.reciclajeCercano")}</h2>
      <ul class="lista-mini" id="ficha-reciclaje"><li>—</li></ul>
    </section>

    <section class="bloque">
      <div style="display:flex;flex-direction:column;gap:7px">
        <button class="btn-accion primario" id="btn-agregar-itin">
          <span>${t("sitio.agregarItinerario")}</span><span></span>
        </button>
        <div class="llegar-ficha">
          <div class="llegar-lbl">${t("sitio.comoLlegar")}</div>
          <div class="llegar-lbl">${t("sitio.servicioPublico")}</div>
          <div class="llegar-fila">
            <a href="${urlTransit}" target="_blank" rel="noopener">${t("sitio.llegarBus")}</a>
            <a href="${urlTransit}" target="_blank" rel="noopener">${t("sitio.llegarTransmetro")}</a>
            <a href="${urlDriving}" target="_blank" rel="noopener">${t("sitio.llegarTaxi")}</a>
          </div>
          <div id="llegar-pie"></div>
          <a class="btn-accion llegar-maps" href="${urlMaps}" target="_blank" rel="noopener">
            <span>${t("sitio.abrirMaps")}</span><span></span>
          </a>
          <p class="llegar-nota" id="llegar-partida"></p>
        </div>
        <section class="bloque" style="padding:0;margin:0">
          <h2>${t("sitio.vocesTuristas")}</h2>
          <p id="ficha-voces" class="llegar-nota">${t("sitio.vocesVacio")}</p>
        </section>
        <div id="sugerencia-rojo"></div>
        <div id="alternativas-lista"></div>
      </div>
    </section>`;

  // serie de 24 horas
  try {
    const serie = await getSerie({ sitioId: id, fecha: estado.fecha, escenario: estado.escenario });
    pintarSerie(serie, estado.hora);
  } catch (e) { console.warn("serie", e); }

  // negocios cercanos
  try {
    const { negocios } = await getNegocios(id);
    const ul = $("ficha-negocios");
    if (!negocios.length) { ul.innerHTML = `<li>${t("sitio.negociosVacio")}</li>`; }
    else {
      ul.innerHTML = negocios.map(n => `<li><b>${n.nombre}</b><span class="sub">${n.rubro} · ${n.horario} · ${n.acepta_digital ? "Pagos digitales: si" : "Pagos digitales: no"}</span></li>`).join("");
    }
  } catch (e) { $("ficha-negocios").innerHTML = `<li>${t("sitio.negociosVacio")}</li>`; }

  // precios simulados del equipo (mock_ocupacion_precios.json)
  try {
    const { precios } = await getPrecios(id);
    const el = $("ficha-precios");
    if (el && !precios) {
      el.textContent = sitio.tarifa || "—";
    } else if (el && precios) {
      const prom = precios.precio_promedio_cop || 0;
      const rango = precios.rango || {};
      const rangoTxt = rango.min === rango.max
        ? ""
        : ` · rango ${(rango.min || 0).toLocaleString("es-CO")}–${(rango.max || 0).toLocaleString("es-CO")} COP`;
      el.innerHTML = `${prom ? prom.toLocaleString("es-CO") + " COP" : "Gratis"}${rangoTxt} ` +
        `<span class="nota-sim">simulado</span>` +
        (precios.nota ? `<div style="font-size:10px;color:var(--muted-2);margin-top:2px">${precios.nota}</div>` : "");
    }
  } catch (e) { /* se queda la tarifa del sitio */ }

  // punto de reciclaje mas cercano
  try {
    const { puntos } = await getReciclaje();
    const cerca = puntos
      .map(p => ({ p, d: Math.hypot((p.lat - sitio.lat) * 111000, (p.lng - sitio.lng) * 102000) }))
      .sort((a, b) => a.d - b.d)[0];
    $("ficha-reciclaje").innerHTML = cerca
      ? `<li><b>${cerca.p.nombre}</b><span class="sub">${Math.round(cerca.d)} m · ${cerca.p.materiales.join(", ")} · ${cerca.p.horario}</span></li>`
      : `<li>—</li>`;
  } catch (e) { /* silencioso */ }

  $("btn-agregar-itin").addEventListener("click", () => {
    emit("agregar-itinerario", id);
  });

  const notaPartida = $("llegar-partida");
  if (notaPartida) {
    notaPartida.textContent = origen.fuente === "usuario"
      ? t("sitio.partidaUsuario")
      : t("sitio.partidaCentro");
  }
  pintarPieSiCerca(origen, sitio);
  pintarVocesFicha(sitio);
  if (estadoS === "rojo") {
    mostrarSugerenciaRojo(id, sitio);
  }
}

async function pintarPieSiCerca(origen, sitio) {
  const box = $("llegar-pie");
  if (!box) return;
  const metros = haversineM(origen, { lat: sitio.lat, lng: sitio.lng });
  if (metros > DIST_PIE_M) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `<div class="llegar-lbl">${t("sitio.llegarPie")}</div>
    <p class="llegar-nota">${t("cargando")}</p>`;
  try {
    const ruta = await tramarRutaDesdeCoords(origen, { lat: sitio.lat, lng: sitio.lng });
    const km = (ruta.distancia_m / 1000).toFixed(1);
    box.innerHTML = `<div class="llegar-lbl">${t("sitio.llegarPie")}</div>
      <div class="ruta-card">
        <div class="ruta-metricas">
          <div class="ruta-met"><div class="val">${km} km</div><div class="lbl">${t("ag.distancia")}</div></div>
          <div class="ruta-met"><div class="val">${ruta.tiempo_min} min</div><div class="lbl">${t("ag.tiempo")}</div></div>
        </div>
        <div class="llegar-nota">${t("ruta.real")}</div>
      </div>`;
  } catch (e) {
    box.innerHTML = `<div class="llegar-lbl">${t("sitio.llegarPie")}</div>
      <p class="llegar-nota">${t("sitio.pieError")}</p>`;
  }
}

async function pintarVocesFicha(sitio) {
  const setTxt = (s) => {
    const el = $("ficha-voces");
    if (el) el.textContent = s;
  };
  try {
    const agg = await getVocesAgregado({ fecha: estado.fecha });
    const nombre = (sitio.nombre || "").toLowerCase();
    const id = (sitio.id || "").toLowerCase();
    const zona = (agg.por_zona || []).find(z => {
      const n = String(z.zona || z.sitio || "").toLowerCase();
      return n && (n.includes(nombre) || nombre.includes(n) || n.includes(id));
    });
    if (!zona || !zona.n) {
      setTxt(t("sitio.vocesVacio"));
      return;
    }
    let tono = "neutral";
    if (zona.pct_negativo >= 50) tono = "negativo";
    else if (zona.pct_negativo <= 20) tono = "positivo";
    const tema = zona.tema_dominante || (agg.por_tema && agg.por_tema[0] && agg.por_tema[0].tema) || "otro";
    setTxt(t("sitio.vocesTemaTono", { tema, tono }));
  } catch (e) {
    setTxt(t("sitio.vocesVacio"));
  }
}

async function mostrarSugerenciaRojo(origenId, origenSitio) {
  const caja = $("sugerencia-rojo");
  if (caja) {
    caja.className = "sugerencia-rojo";
    caja.textContent = t("sitio.sugerenciaRojo");
  }
  mostrarAlternativas(origenId, 2);
  try {
    const serie = await getSerie({ sitioId: origenId, fecha: estado.fecha, escenario: estado.escenario });
    const puntos = serie?.puntos || [];
    const verdes = puntos
      .filter(p => p.ocupacion_pct < 0.6)
      .map(p => ({ ...p, dist: Math.abs(p.hora - estado.hora) }))
      .sort((a, b) => a.dist - b.dist || a.hora - b.hora);
    if (verdes.length && caja) {
      const m = verdes[0];
      const extra = document.createElement("div");
      extra.style.marginTop = "6px";
      extra.textContent = t("sitio.mejorHora", {
        hora: String(m.hora).padStart(2, "0"),
        pct: Math.round(m.ocupacion_pct * 100)
      });
      caja.appendChild(extra);
    }
  } catch (e) { /* silencioso */ }
}


// ---------- grafica de serie ----------
let chartSerie = null;
function pintarSerie(serie, horaActual) {
  const canvas = $("grafica-serie");
  if (!canvas || !serie) return;
  if (chartSerie) chartSerie.destroy();
  const puntos = serie.puntos;
  const ctx = canvas.getContext("2d");
  chartSerie = new Chart(ctx, {
    type: "line",
    data: {
      labels: puntos.map(p => String(p.hora).padStart(2, "0")),
      datasets: [{
        label: "Ocupacion %",
        data: puntos.map(p => Math.round(p.ocupacion_pct * 100)),
        borderColor: "#F4C430",
        backgroundColor: "rgba(244,196,48,.14)",
        fill: true,
        tension: .32,
        pointRadius: puntos.map(p => p.hora === horaActual ? 4 : 0),
        pointBackgroundColor: "#D62828",
        borderWidth: 2
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "rgba(255,255,255,.42)", font: { size: 9 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
        y: { grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "rgba(255,255,255,.42)", font: { size: 9 }, callback: v => v + "%" } }
      }
    }
  });
}

export function actualizarSerie(hora) {
  if (!estado.sitioSeleccionado) return;
  getSerie({ sitioId: estado.sitioSeleccionado, fecha: estado.fecha, escenario: estado.escenario })
    .then(s => pintarSerie(s, hora))
    .catch(() => {});
}

// ---------- alternativas en verde ----------
async function mostrarAlternativas(origenId, limite = 2) {
  const cont = $("alternativas-lista");
  if (!cont) return;
  cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2)">${t("cargando")}</p>`;
  const origen = estado.sitios.find(s => s.id === origenId);
  const pred = estado.prediccion?.sitios || [];
  const verdes = pred
    .filter(r => r.estado === "verde" && r.sitio_id !== origenId)
    .map(r => {
      const s = estado.sitios.find(x => x.id === r.sitio_id);
      if (!s) return null;
      const km = Math.hypot((s.lat - origen.lat) * 111, (s.lng - origen.lng) * 102);
      return { s, r, km };
    })
    .filter(Boolean)
    .sort((a, b) => a.km - b.km);

  if (!verdes.length) {
    cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2)">${t("sitio.sinAlternativas")}</p>`;
    return;
  }
  cont.innerHTML = `<ul class="lista-mini">${verdes.slice(0, limite).map(g => `
    <li style="cursor:pointer" data-id="${g.s.id}">
      <b>${g.s.nombre}</b>
      <span class="sub">${t("sitio.cercano", { km: g.km.toFixed(1) })} · ${Math.round(g.r.visitantes)} visitantes</span>
    </li>`).join("")}</ul>`;
  cont.querySelectorAll("li[data-id]").forEach(li => {
    li.addEventListener("click", () => { emit("sitio-click", li.dataset.id); enfocarSitio(li.dataset.id); });
  });
}
