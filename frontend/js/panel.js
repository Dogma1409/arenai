// ArenAI · panel.js — panel izquierdo (filtros y capas) y ficha del sitio
import { CATEGORIAS, ETIQUETA_SEGURIDAD, MAPA } from "./config.js";
import { estado, on, emit, alternarCategoria, limpiarCategorias, alternarCapa } from "./state.js";
import { getNegocios, getPrecios, getReciclaje, getSerie, getVocesAgregado } from "./api.js";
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

function urlOsm(tipo, id) {
  const n = String(id ?? "").replace(/\D/g, "");
  if (!n) return null;
  const k = String(tipo || "").toLowerCase().trim();
  const kind = (k === "n" || k === "node" || k === "nodo") ? "node"
    : (k === "w" || k === "way" || k === "via") ? "way"
    : (k === "r" || k === "rel" || k === "relation" || k === "relacion" || k === "relación") ? "relation"
    : null;
  return kind ? `https://www.openstreetmap.org/${kind}/${n}` : null;
}

function urlFuenteSitio(sitio) {
  const directa = String(sitio.fuente_url || "").trim();
  if (/^https?:\/\//i.test(directa)) return directa;
  const osmCampo = urlOsm(sitio.osm_type, sitio.osm_id);
  if (osmCampo) return osmCampo;
  const texto = String(sitio.fuente || "");
  const http = texto.match(/https?:\/\/[^\s)\]>,;"]+/i);
  if (http) return http[0].replace(/[.,;:]+$/, "");
  const osmTxt = texto.match(/\b(way|node|relation|rel|nodo)\s*[/:#]\s*(\d+)/i)
    || texto.match(/\bosm\s+(way|node|relation|rel|nodo)\s+(\d+)/i);
  return osmTxt ? urlOsm(osmTxt[1], osmTxt[2]) : null;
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

export function sitioAbiertoAhora(horario, hora, fecha) {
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
  if (!cont) return;
  cont.innerHTML = "";
  for (const [id, def] of Object.entries(CATEGORIAS)) {
    const b = document.createElement("button");
    b.className = "chip-cat";
    b.dataset.cat = id;
    b.setAttribute("aria-pressed", String(estado.categorias.has(id)));
    b.innerHTML = `${def.icono} ${tCategoria(id, def)}`;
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
  b.innerHTML = `🎪 Eventos`;
  b.addEventListener("click", () => {
    const on = b.getAttribute("aria-pressed") === "true";
    b.setAttribute("aria-pressed", String(!on));
    estado.filtroEventos = !on;
    refrescarCapas();
    pintarListaSitios();
  });
  cont.appendChild(b);
}

const INTENT_CAT = {
  gastronomico: /gastro|comida|comer|restaur|almorz|cena|frito|sazon|hambre|food|eat/i,
  playa: /playa|mar|beach|muelle|aren/i,
  cultural: /cultur|museo|iglesia|catedral|historia/i,
  natural: /natur|parque|verde|aire|rio|río|manglar/i,
  parque: /parque|plaza|jardin|jardín/i,
  carnaval: /carnaval|disfraz|comparsa/i,
  deportivo: /deporte|estadio|futbol|fútbol|sport/i,
  artesanal: /artes|artesano|craft/i,
  compras: /compra|shop|mall|tienda/i
};

let textoBusqueda = "";
let listaCompleta = false;

function normalizar(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

function coincidenciaBusqueda(sitio, q) {
  if (!q) return true;
  const nq = normalizar(q);
  const cat = CATEGORIAS[sitio.categoria] || {};
  const blob = normalizar(`${sitio.nombre} ${sitio.categoria} ${cat.nombre || ""} ${cat.en || ""}`);
  if (blob.includes(nq)) return true;
  for (const [id, re] of Object.entries(INTENT_CAT)) {
    if (re.test(q) && sitio.categoria === id) return true;
  }
  return false;
}

function sitiosFiltradosPanel() {
  let visibles = sitiosVisibles();
  if (estado.filtroEventos) {
    const conEvento = new Set(
      (estado.eventos || [])
        .filter(e => e.fecha === estado.fecha)
        .flatMap(e => (e.sitios_impactados || []).map(i => i.sitio_id))
    );
    visibles = visibles.filter(s => conEvento.has(s.id));
  }
  const q = textoBusqueda.trim();
  if (q) visibles = visibles.filter(s => coincidenciaBusqueda(s, q));
  return visibles;
}

function colorEstado(est) {
  if (est === "rojo") return "var(--rojo)";
  if (est === "amarillo") return "var(--amarillo)";
  if (est === "verde") return "var(--verde)";
  return "var(--azul)";
}

function filaSitio(cont, s, predEstado) {
  const cat = CATEGORIAS[s.categoria] || { nombre: s.categoria, en: s.categoria };
  const el = document.createElement("div");
  el.className = "item-sitio";
  el.dataset.id = s.id;
  if (estado.sitioSeleccionado === s.id) el.setAttribute("aria-current", "true");
  el.innerHTML = `
    <div class="nm"><span class="punto" style="background:${colorEstado(predEstado)}"></span><span>${escHtml(s.nombre)}</span></div>
    <div class="meta">${escHtml(tCategoria(s.categoria, cat))}</div>`;
  el.addEventListener("click", () => emit("sitio-click", s.id));
  cont.appendChild(el);
}

function pintarRecomendados(visibles) {
  const cont = $("lista-recomendados");
  if (!cont) return;
  const pred = estado.prediccion;
  const hora = estado.hora;
  const fecha = estado.fecha;
  const recs = visibles.map(s => {
    const r = pred?.sitios.find(x => x.sitio_id === s.id);
    const abierto = sitioAbiertoAhora(s.horario, hora, fecha);
    return {
      s,
      occ: r ? r.ocupacion_pct : 1,
      estado: r ? r.estado : "sin_datos",
      abierto
    };
  }).filter(f => f.abierto !== false && f.estado === "verde")
    .sort((a, b) => a.occ - b.occ)
    .slice(0, 5);

  cont.innerHTML = "";
  if (!recs.length) {
    cont.innerHTML = `<p class="hint-panel">${t("filtros.sinRecomendados")}</p>`;
    return;
  }
  for (const f of recs) filaSitio(cont, f.s, f.estado);
}

export function pintarListaSitios() {
  const visibles = sitiosFiltradosPanel();
  pintarRecomendados(visibles);

  const cont = $("lista-sitios");
  if (cont) {
    cont.hidden = !listaCompleta;
    cont.innerHTML = "";
    if (listaCompleta) {
      if (!visibles.length) {
        cont.innerHTML = `<p class="hint-panel">${t("filtros.sinSitios")}</p>`;
      } else {
        const pred = estado.prediccion;
        const filas = visibles.map(s => {
          const r = pred?.sitios.find(x => x.sitio_id === s.id);
          return { s, estado: r ? r.estado : "sin_datos" };
        });
        for (const f of filas) filaSitio(cont, f.s, f.estado);
      }
    }
  }

  const btn = $("btn-ver-todos");
  if (btn) btn.textContent = listaCompleta ? t("filtros.ocultarLista") : t("filtros.verTodos");

  const contador = $("contador-sitios");
  if (contador) contador.textContent = "";
}

/** Filtros del explorador desde el registro de acciones del chat. */
export function aplicarFiltrosDesdeAgente({ texto, tipo, accesible } = {}) {
  if (tipo) estado.categorias = new Set([tipo]);
  else estado.categorias.clear();
  if (accesible != null) {
    estado.soloAccesibles = !!accesible;
    const chk = $("chk-accesibles");
    if (chk) chk.checked = estado.soloAccesibles;
  }
  textoBusqueda = texto || "";
  const bus = $("buscador-sitios");
  if (bus) bus.value = textoBusqueda;
  listaCompleta = true;
  const lista = $("lista-sitios");
  if (lista) lista.hidden = false;
  pintarChipsCategorias();
  pintarListaSitios();
  refrescarCapas();
}

export function conectarPanelExplorador() {
  const panel = $("panel-izq");
  const bus = $("buscador-sitios");
  if (bus) {
    bus.addEventListener("input", () => {
      textoBusqueda = bus.value;
      pintarListaSitios();
    });
    bus.addEventListener("keydown", (e) => e.stopPropagation());
  }
  $("btn-ver-todos")?.addEventListener("click", () => {
    listaCompleta = !listaCompleta;
    if (listaCompleta) panel?.classList.add("abierto");
    pintarListaSitios();
  });

  const asa = $("panel-asa");
  if (panel && asa) {
    let y0 = 0;
    asa.addEventListener("pointerdown", (e) => {
      y0 = e.clientY;
      try { asa.setPointerCapture(e.pointerId); } catch (_) {}
    });
    asa.addEventListener("pointerup", (e) => {
      const dy = e.clientY - y0;
      if (Math.abs(dy) < 8) panel.classList.toggle("abierto");
      else if (dy < -28) panel.classList.add("abierto");
      else if (dy > 28) panel.classList.remove("abierto");
    });
  }

  const abrirCapas = (open) => {
    const caja = $("panel-capas");
    const btn = $("btn-capas");
    if (!caja || !btn) return;
    caja.hidden = !open;
    caja.classList.toggle("abierto", open);
    btn.setAttribute("aria-expanded", String(open));
  };
  $("btn-capas")?.addEventListener("click", () => {
    const caja = $("panel-capas");
    abrirCapas(!!(caja && caja.hidden));
  });
  $("btn-cerrar-capas")?.addEventListener("click", () => abrirCapas(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") abrirCapas(false);
  });
}

// ============================================================
// FICHA DEL SITIO
// ============================================================
export async function pintarFicha(id) {
  const cont = $("ficha");
  const vacio = $("ficha-vacio");
  const sitio = estado.sitios.find(s => s.id === id);
  if (!sitio) {
    cont.style.display = "none";
    if (vacio) vacio.style.display = "";
    return;
  }

  cont.style.display = "";
  if (vacio) vacio.style.display = "none";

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
  const origen = origenPartida();
  pedirOrigenUsuario();
  const urlFuente = urlFuenteSitio(sitio);
  const htmlFuente = urlFuente
    ? `<p class="llegar-nota" style="padding:10px 14px 14px"><a href="${escHtml(urlFuente)}" target="_blank" rel="noopener">${t("sitio.verFuente")}</a></p>`
    : "";

  const ocupTxt = estadoS === "rojo" ? t("sitio.ocupLleno")
    : estadoS === "amarillo" ? t("sitio.ocupModerado") : t("sitio.ocupTranquilo");

  cont.innerHTML = `
    <div style="padding:14px 14px 0">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div class="ficha-titulo">${escHtml(sitio.nombre)}</div>
        <button type="button" class="btn-icono" id="btn-cerrar-ficha" aria-label="${t("cerrar")}">×</button>
      </div>
      <img class="foto-sitio" src="${foto}" alt="Foto de ${escHtml(sitio.nombre)}" onerror="this.src='./img/sitios/placeholder.svg'">
      <div class="ficha-sub">
        <span>${cat.icono} ${tCategoria(sitio.categoria, cat)}</span>
        ${sitio.verificar ? `<span class="nota-sim">${t("sitio.verificar")}</span>` : ""}
      </div>
      <div class="fila-dato"><span>${t("sitio.horario")}</span><b>${escHtml(sitio.horario || t("sitio.horarioSinDato"))}${abiertoTxt}</b></div>
      <div class="fila-dato"><span>${t("sitio.tarifa")}</span><b id="ficha-precios">${escHtml(sitio.tarifa || "—")} <span class="nota-sim">${t("sitio.precioSim")}</span></b></div>
      <div class="fila-dato"><span>${t("sitio.ocupacion")}</span><b style="color:${color}">${ocupTxt}</b></div>
    </div>
    <section class="bloque">
      <div style="display:flex;flex-direction:column;gap:7px">
        <button class="btn-accion primario" id="btn-ver-ruta-mapa">
          <span>${t("sitio.llegarAlla")}</span><span></span>
        </button>
        <button class="btn-accion" id="btn-agregar-itin">
          <span>${t("sitio.agregarItinerario")}</span><span></span>
        </button>
        <div class="llegar-ficha">
          <div id="llegar-pie"></div>
          <p class="llegar-nota" id="llegar-partida"></p>
        </div>
        <div id="sugerencia-rojo"></div>
        <div id="alternativas-lista"></div>
      </div>
    </section>
    ${htmlFuente}`;

  $("btn-agregar-itin").addEventListener("click", () => {
    emit("agregar-itinerario", id);
  });
  const btnCerrar = $("btn-cerrar-ficha");
  if (btnCerrar) {
    btnCerrar.addEventListener("click", () => {
      estado.sitioSeleccionado = null;
      pintarFicha(null);
      pintarListaSitios();
      refrescarCapas();
    });
  }
  const notaPartida = $("llegar-partida");
  if (notaPartida) {
    notaPartida.textContent = origen.fuente === "usuario"
      ? t("sitio.partidaUsuario")
      : t("sitio.partidaCentro");
  }
  const btnRuta = $("btn-ver-ruta-mapa");
  if (btnRuta) {
    btnRuta.addEventListener("click", () => abrirModalLlegar(sitio.id));
  }
  if (LLG.destId === sitio.id && modalLlegarAbierto()) pintarModalLlegar();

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

  if (estadoS === "rojo") {
    mostrarSugerenciaRojo(id, sitio);
  }
}

const BUS_APP_URL = "https://rutaquilla.me/";
const LLG = { destId: null, origen: null, geo: "idle", prevFocus: null };

function origenCentroLlegar() {
  const c = MAPA.barranquilla.centro;
  return { lat: c[1], lng: c[0], tipo: "centro" };
}

function modalLlegarAbierto() {
  const el = $("modal-llegar");
  return !!(el && el.classList.contains("abierto"));
}

function redondearMin(n) {
  return Math.max(1, Math.round(n));
}

function paradaTransmetroCercana(punto, paradas) {
  let best = null;
  let bestD = Infinity;
  for (const p of paradas || []) {
    if (p == null || p.lat == null || p.lng == null) continue;
    const d = haversineM(punto, p);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best ? { parada: best, dist: bestD } : null;
}

function urlGoogleDir(origen, dest, modo) {
  const base = `https://www.google.com/maps/dir/?api=1&origin=${origen.lat},${origen.lng}&destination=${dest.lat},${dest.lng}`;
  return modo ? `${base}&travelmode=${modo}` : base;
}

function htmlMapsSec(href) {
  return `<a class="llegar-maps-sec" href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${t("llegar.googleMaps")}</a>`;
}

function asegurarModalLlegar() {
  const overlay = $("modal-llegar");
  if (!overlay || overlay.dataset.bound === "1") return overlay;
  overlay.dataset.bound = "1";
  overlay.addEventListener("click", (e) => {
    if (e.target.id === "modal-llegar") cerrarModalLlegar();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modalLlegarAbierto()) {
      e.stopPropagation();
      cerrarModalLlegar();
    }
  });
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      cerrarModalLlegar();
      return;
    }
    if (e.key !== "Tab") return;
    const f = [...overlay.querySelectorAll("button,a,select")].filter((x) => !x.disabled && x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
      e.preventDefault();
      f[0].focus();
    }
  });
  return overlay;
}

function abrirModalLlegar(destId) {
  const overlay = asegurarModalLlegar();
  if (!overlay) return;
  LLG.destId = destId;
  LLG.prevFocus = document.activeElement;
  if (!LLG.origen) {
    const u = estado.origenUsuario;
    const centro = origenCentroLlegar();
    if (u && u.lat != null && u.lng != null && haversineM(u, centro) <= RADIO_ORIGEN_USUARIO_M) {
      LLG.origen = { lat: u.lat, lng: u.lng, tipo: "geo" };
      LLG.geo = "ok";
    } else {
      LLG.origen = centro;
    }
  }
  overlay.hidden = false;
  overlay.classList.add("abierto");
  pintarModalLlegar();
  setTimeout(() => {
    const f = overlay.querySelector(".lclose");
    if (f) f.focus();
  }, 30);
}

function cerrarModalLlegar() {
  const overlay = $("modal-llegar");
  if (!overlay) return;
  overlay.classList.remove("abierto");
  overlay.hidden = true;
  const prev = LLG.prevFocus;
  if (prev && typeof prev.focus === "function") prev.focus();
}

function pedirUbicacionLlegar() {
  if (!navigator.geolocation) {
    LLG.geo = "na";
    pintarModalLlegar();
    return;
  }
  LLG.geo = "buscando";
  pintarModalLlegar();
  navigator.geolocation.getCurrentPosition(
    (p) => {
      LLG.origen = { lat: p.coords.latitude, lng: p.coords.longitude, tipo: "geo" };
      estado.origenUsuario = { lat: p.coords.latitude, lng: p.coords.longitude };
      LLG.geo = "ok";
      if (modalLlegarAbierto()) pintarModalLlegar();
    },
    () => {
      LLG.geo = "denegado";
      if (modalLlegarAbierto()) pintarModalLlegar();
    },
    { timeout: 6000, maximumAge: 60000 }
  );
}

function opcionesLlegar(o, d) {
  const km = haversineM(o, d) * 1.3 / 1000;
  const kmTxt = km.toFixed(1);
  const sim = `<span class="nota-sim">${t("sitio.precioSim")}</span>`;
  const paradas = (getDatosCapas() || {}).transmetro || [];
  const p1 = paradaTransmetroCercana(o, paradas);
  const p2 = paradaTransmetroCercana(d, paradas);
  const taxi = Math.round((7000 + 1300 * km) / 500) * 500;
  const cop = taxi.toLocaleString("es-CO");
  const minPie = redondearMin(km * 1000 / 75);
  const minBus = redondearMin(km / 18 * 60 + 10);
  const minTaxi = redondearMin(km / 25 * 60 + 4);
  const minTm = p1 && p2
    ? redondearMin(p1.dist / 75 + km / 22 * 60 + 8 + p2.dist / 75)
    : redondearMin(km / 22 * 60 + 8);
  const avisoPie = km > 1.5
    ? `<div class="lwarn">${t("llegar.avisoPieLargo")}</div>`
    : "";
  let infoTm;
  let warnTm = "";
  if (!p1 || !p2) {
    infoTm = `${t("llegar.sinParadas")} ${sim}`;
  } else {
    infoTm = t("llegar.paradaCercana", {
      origen: escHtml(p1.parada.nombre),
      origenM: Math.round(p1.dist).toLocaleString("es-CO"),
      destino: escHtml(p2.parada.nombre),
      destinoM: Math.round(p2.dist).toLocaleString("es-CO"),
      min: minTm
    }) + ` ${sim}`;
    if (p1.parada.id === p2.parada.id) {
      warnTm = `<div class="lwarn">${t("llegar.mismaParada")}</div>`;
    }
  }
  return [
    {
      id: "pie",
      ic: t("sitio.llegarPie"),
      t: t("sitio.llegarPie"),
      info: `${kmTxt} km · ${minPie} min ${sim}${avisoPie}`,
      principal: { tipo: "mapa", label: t("sitio.verRutaMapa") },
      maps: urlGoogleDir(o, d, "walking")
    },
    {
      id: "bus",
      ic: t("sitio.llegarBus"),
      t: t("sitio.llegarBus"),
      info: `${kmTxt} km · ~${minBus} min ${t("llegar.incluyeEspera")} ${sim}`,
      principal: { tipo: "link", label: t("llegar.abrirRutaQuilla"), href: BUS_APP_URL, azul: true },
      maps: urlGoogleDir(o, d, "transit")
    },
    {
      id: "tm",
      ic: "TM",
      t: t("sitio.llegarTransmetro"),
      info: `${infoTm}${warnTm}`,
      principal: { tipo: "link", label: t("llegar.abrirRutaQuilla"), href: BUS_APP_URL, azul: true },
      maps: urlGoogleDir(o, d, "transit")
    },
    {
      id: "taxi",
      ic: t("sitio.llegarTaxi"),
      t: t("llegar.taxi"),
      info: `${kmTxt} km · ~${minTaxi} min · ${t("llegar.costoSim", { cop })} ${sim}`,
      principal: {
        tipo: "link",
        label: t("llegar.pedirUber"),
        href: `https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[latitude]=${d.lat}&dropoff[longitude]=${d.lng}&dropoff[nickname]=${encodeURIComponent(d.nombre)}`
      },
      maps: urlGoogleDir(o, d, "driving")
    }
  ];
}

function pintarModalLlegar() {
  const overlay = asegurarModalLlegar();
  const panel = overlay && overlay.querySelector(".lpanel");
  const d = estado.sitios.find((s) => s.id === LLG.destId);
  if (!panel || !d || !LLG.origen) return;
  const o = LLG.origen;
  const geoTxt = {
    idle: "",
    buscando: t("llegar.geoBuscando"),
    ok: t("llegar.geoOk"),
    denegado: t("llegar.geoDenegado"),
    na: t("llegar.geoNa")
  }[LLG.geo] || "";
  const val = o.tipo === "geo" ? "__geo" : o.tipo === "sitio" ? o.id : "__centro";
  const optGeo = LLG.geo === "ok"
    ? `<option value="__geo">${escHtml(t("llegar.miUbicacion"))}</option>`
    : "";
  const optSitios = estado.sitios
    .filter((x) => x.id !== d.id)
    .map((x) => `<option value="${escHtml(x.id)}">${escHtml(x.nombre)}</option>`)
    .join("");
  const ops = opcionesLlegar(o, d).map((op) => {
    const pri = op.principal.tipo === "mapa"
      ? `<button type="button" class="btn-llegar" id="lMapa">${escHtml(op.principal.label)}</button>`
      : `<a class="btn-llegar${op.principal.azul ? " azul" : ""}" href="${escHtml(op.principal.href)}" target="_blank" rel="noopener noreferrer">${escHtml(op.principal.label)}</a>`;
    return `<div class="lopt" data-modo="${op.id}">
      <div class="lic">${escHtml(op.ic)}</div>
      <div class="lbody">
        <h3>${escHtml(op.t)}</h3>
        <div class="linfo">${op.info}</div>
        <div class="llinks">${pri}${htmlMapsSec(op.maps)}</div>
      </div>
    </div>`;
  }).join("");
  panel.innerHTML = `
    <div class="lhead">
      <h2 id="llegar-titulo">${escHtml(t("llegar.titulo", { sitio: d.nombre }))}</h2>
      <button type="button" class="lclose" aria-label="${escHtml(t("cerrar"))}">×</button>
    </div>
    <div class="lorig">
      <label for="lOrigen">${escHtml(t("llegar.desde"))}</label>
      <select id="lOrigen">
        ${optGeo}
        <option value="__centro">${escHtml(t("llegar.centro"))}</option>
        ${optSitios}
      </select>
      <button type="button" class="btn-geo" id="lGeo">${escHtml(t("llegar.usarUbicacion"))}</button>
    </div>
    <div class="lgeo" aria-live="polite">${escHtml(geoTxt)}</div>
    <div class="lopts">${ops}</div>
    <div class="lpie">${escHtml(t("llegar.pieModal"))}</div>`;
  const sel = $("lOrigen");
  if (sel) {
    sel.value = val;
    sel.onchange = (e) => {
      const v = e.target.value;
      if (v === "__centro") LLG.origen = origenCentroLlegar();
      else if (v === "__geo") {
        const u = estado.origenUsuario;
        if (u) LLG.origen = { lat: u.lat, lng: u.lng, tipo: "geo" };
      } else {
        const s = estado.sitios.find((x) => x.id === v);
        if (s) LLG.origen = { lat: s.lat, lng: s.lng, tipo: "sitio", id: v };
      }
      pintarModalLlegar();
      const next = $("lOrigen");
      if (next) next.focus();
    };
  }
  const geoBtn = $("lGeo");
  if (geoBtn) geoBtn.onclick = pedirUbicacionLlegar;
  const closeBtn = overlay.querySelector(".lclose");
  if (closeBtn) closeBtn.onclick = cerrarModalLlegar;
  const mapaBtn = $("lMapa");
  if (mapaBtn) {
    mapaBtn.onclick = () => {
      cerrarModalLlegar();
      verRutaAPieEnMapa(o, d);
    };
  }
}

/** Ruta peatonal OSRM por calles. Nunca linea recta. */
async function verRutaAPieEnMapa(origen, sitio) {
  const box = $("llegar-pie");
  if (!box || !origen || !sitio) return;
  const dest = { lat: sitio.lat, lng: sitio.lng };
  box.innerHTML = `<p class="llegar-nota">${t("cargando")}</p>`;
  try {
    const { tramarRutaDesdeCoords, htmlAvisoSeguridadPie } = await import("./rutas.js");
    const ruta = await tramarRutaDesdeCoords(origen, dest);
    if (!ruta.geometria || ruta.geometria.length < 2) throw new Error("sin geometria");
    enfocarSitio(sitio.id);
    const km = (ruta.distancia_m / 1000).toFixed(1);
    box.innerHTML = `<div class="llegar-lbl">${t("sitio.llegarPie")}</div>
      <div class="ruta-card">
        <div class="ruta-metricas">
          <div class="ruta-met"><div class="val">${km} km</div><div class="lbl">${t("ag.distancia")}</div></div>
          <div class="ruta-met"><div class="val">${ruta.tiempo_min} min</div><div class="lbl">${t("ag.tiempo")}</div></div>
        </div>
        <div class="llegar-nota">${t("ruta.real")}</div>
        ${ruta.avisoSeguridad ? htmlAvisoSeguridadPie() : ""}
      </div>`;
  } catch (e) {
    box.innerHTML = `<p class="llegar-nota">${t("sitio.rutaError")}</p>`;
  }
}

asegurarModalLlegar();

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
