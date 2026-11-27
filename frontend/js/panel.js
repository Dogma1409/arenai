// ArenAI · panel.js — panel izquierdo (filtros y capas) y ficha del sitio
import { CATEGORIAS, ETIQUETA_SEGURIDAD } from "./config.js";
import { estado, on, emit, alternarCategoria, limpiarCategorias, alternarCapa } from "./state.js";
import { getNegocios, getPrecios, getReciclaje, getSerie } from "./api.js";
import { tramarRuta } from "./rutas.js";
import { t, tCategoria, getIdioma } from "./i18n.js";
import { sitiosVisibles, enfocarSitio, refrescarCapas, getDatosCapas } from "./map.js";

const $ = (id) => document.getElementById(id);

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
          <span style="color:var(--muted-2)">${t("sitio.ocupacion")}</span>
          <b style="color:${color}">${pred ? Math.round(pred.visitantes) : 0} / ${sitio.capacidad} · ${Math.round(occ * 100)} %</b>
        </div>
        <div class="barra-ocup"><i style="width:${Math.min(100, occ * 100)}%;background:${color}"></i></div>
      </div>

      <div style="margin-top:10px">
        <div class="fila-dato"><span>${t("sitio.direccion")}</span><b>${sitio.direccion || "—"}</b></div>
        <div class="fila-dato"><span>${t("sitio.horario")}</span><b>${sitio.horario || "—"}</b></div>
        <div class="fila-dato"><span>${t("sitio.tarifa")}</span><b id="ficha-precios">${sitio.tarifa || "—"}</b></div>
        <div class="fila-dato"><span>${t("sitio.accesible")}</span><b>${sitio.accesible ? "✅ " + t("sitio.accesible") : "⛔ " + t("sitio.noAccesible")}</b></div>
        <div class="fila-dato"><span>${t("sitio.accesibleDetalle")}</span><b>${sitio.accesible_detalle || "—"}</b></div>
        <div class="fila-dato"><span>${t("sitio.fuente")}</span><b>${sitio.fuente || "—"}</b></div>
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
          <span>${t("sitio.agregarItinerario")}</span><span>＋</span>
        </button>
        <div>
          <label class="campo" style="margin-bottom:6px"><span>${t("sitio.comoLlegar")}</span>
            <select class="sel" id="sel-origen-ruta"></select>
          </label>
          <button class="btn-accion" id="btn-calcular-ruta"><span>${t("ruta.calcular")}</span><span>🚶</span></button>
          <div id="ruta-resultado" style="margin-top:9px"></div>
        </div>
        <button class="btn-accion" id="btn-alternativas"><span>${t("sitio.alternativas")}</span><span>🟢</span></button>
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
    if (!el) return;
    if (!precios) {
      el.textContent = sitio.tarifa || "—";
    } else {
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

  // selector de origen para la ruta
  const sel = $("sel-origen-ruta");
  const otros = sitiosVisibles().filter(s => s.id !== id);
  sel.innerHTML = `<option value="">${t("ruta.origen")}…</option>` +
    otros.map(s => `<option value="${s.id}">${s.nombre}</option>`).join("");

  $("btn-agregar-itin").addEventListener("click", () => {
    emit("agregar-itinerario", id);
  });
  $("btn-calcular-ruta").addEventListener("click", async () => {
    const origen = sel.value;
    if (!origen) { $("ruta-resultado").innerHTML = `<p style="font-size:11px;color:var(--amarillo)">${t("ruta.sinRuta")}</p>`; return; }
    try {
      const ruta = await tramarRuta(origen, id);
      estado.rutaEnMapa = ruta;
      refrescarCapas();
      const notaRuta = ruta.ruta_real
        ? `<span class="nota-sim">${t("ruta.real")}</span>`
        : `<span class="nota-approx">${ruta.nota_ruta || t("ruta.aproximada")}</span>`;
      $("ruta-resultado").innerHTML = `
        <div class="ruta-card">
          <div class="ruta-metricas">
            <div class="ruta-met"><div class="val">${(ruta.distancia_m / 1000).toFixed(1)} km</div><div class="lbl">${t("ag.distancia")}</div></div>
            <div class="ruta-met"><div class="val">${ruta.tiempo_min} min</div><div class="lbl">${t("ag.tiempo")}</div></div>
            <div class="ruta-met"><div class="val">${ruta.seguridad.puntaje}/5</div><div class="lbl">${t("ag.seguridad")}</div></div>
          </div>
          <div style="font-size:10.5px;color:var(--muted)">${ruta.recomendacion}</div>
          <div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            ${notaRuta}
            <span class="nota-approx">${ruta.seguridad.nota}</span>
          </div>
        </div>`;
    } catch (e) {
      $("ruta-resultado").innerHTML = `<p style="font-size:11px;color:var(--rojo)">${e.message}</p>`;
    }
  });
  $("btn-alternativas").addEventListener("click", () => mostrarAlternativas(id));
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
async function mostrarAlternativas(origenId) {
  const cont = $("alternativas-lista");
  cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2)">${t("cargando")}</p>`;
  const origen = estado.sitios.find(s => s.id === origenId);
  const pred = estado.prediccion?.sitios || [];
  const verdes = pred
    .filter(r => r.estado === "verde" && r.sitio_id !== origenId)
    .map(r => {
      const s = estado.sitios.find(x => x.id === r.sitio_id);
      const km = Math.hypot((s.lat - origen.lat) * 111, (s.lng - origen.lng) * 102);
      return { s, r, km };
    })
    .sort((a, b) => a.km - b.km);

  if (!verdes.length) {
    cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2)">${t("sitio.sinAlternativas")}</p>`;
    return;
  }
  cont.innerHTML = `<ul class="lista-mini">${verdes.slice(0, 6).map(g => `
    <li style="cursor:pointer" data-id="${g.s.id}">
      <b>${g.s.nombre}</b>
      <span class="sub">${t("sitio.cercano", { km: g.km.toFixed(1) })} · ${Math.round(g.r.visitantes)} visitantes</span>
    </li>`).join("")}</ul>`;
  cont.querySelectorAll("li[data-id]").forEach(li => {
    li.addEventListener("click", () => { emit("sitio-click", li.dataset.id); enfocarSitio(li.dataset.id); });
  });
}
