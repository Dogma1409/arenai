// ArenAI · alcaldia.js — Centro de inteligencia (KPIs, graficas, alertas, NL)
import { CATEGORIAS } from "./config.js";
import { estado, emit, on } from "./state.js";
import { getKpis, getAlertas, preguntarNL, atenderAlerta, getVocesAgregado } from "./api.js";
import { t, getIdioma } from "./i18n.js";
import { enfocarSitio, refrescarCapas } from "./map.js";
function escaparHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const $ = (id) => document.getElementById(id);
let chartCat = null, chartHoras = null;
let vocesTablaAbierta = false;

const TEMAS_VOZ = [
  "transporte", "seguridad", "limpieza", "comida", "informacion",
  "atencion", "precios", "accesibilidad", "ruido", "otro"
];

function nTono(agg, tono) {
  const fila = (agg.por_tono || []).find((r) => String(r.tono) === tono);
  return Number(fila?.n) || 0;
}

function pctDe(parte, total) {
  if (!total) return 0;
  return Math.round((1000 * parte) / total) / 10;
}

function vocesNegativasTema(r) {
  const n = Number(r.n) || 0;
  const pct = Number(r.pct_negativo) || 0;
  return Math.round((n * pct) / 100);
}

function accionPorTema(tema) {
  const clave = TEMAS_VOZ.includes(tema) ? tema : "otro";
  return {
    accion: t(`alc.vocesAccion.${clave}`),
    dependencia: t(`alc.vocesDep.${clave}`)
  };
}

function agregarFilasVoces(filas) {
  const porTema = {};
  const porTono = {};
  for (const f of filas) {
    const tema = TEMAS_VOZ.includes(f.tema) ? f.tema : "otro";
    const tono = f.tono === "positivo" || f.tono === "negativo" ? f.tono : "neutral";
    porTema[tema] ||= { n: 0, negativos: 0 };
    porTema[tema].n += 1;
    if (tono === "negativo") porTema[tema].negativos += 1;
    porTono[tono] = (porTono[tono] || 0) + 1;
  }
  return {
    total: filas.length,
    por_tema: Object.entries(porTema)
      .map(([tema, v]) => ({
        tema, n: v.n, pct_negativo: v.n ? Math.round((1000 * v.negativos) / v.n) / 10 : 0
      }))
      .sort((a, b) => b.n - a.n),
    por_tono: Object.entries(porTono).map(([tono, n]) => ({ tono, n })),
    simulado: true
  };
}

async function cargarAgregadoVoces(fecha, hora) {
  let api = null;
  try {
    api = await getVocesAgregado({
      fecha,
      hora: hora && hora !== "todas" ? Number(hora) : undefined
    });
  } catch (e) {
    api = null;
  }
  let mock = null;
  try {
    const r = await fetch("./data/voces_mock.json", { cache: "no-store" });
    if (r.ok) {
      const data = await r.json();
      let filas = data.voces || [];
      if (fecha) filas = filas.filter((v) => !v.fecha || v.fecha === fecha);
      if (hora && hora !== "todas") {
        filas = filas.filter((v) => Number(v.hora) === Number(hora));
      }
      mock = agregarFilasVoces(filas);
    }
  } catch (e) {
    mock = null;
  }
  const nApi = Number(api?.total) || 0;
  const nMock = Number(mock?.total) || 0;
  if (nMock > nApi) return mock;
  return api;
}

// ---------- KPIs ----------
export async function pintarKpis() {
  const kpis = await getKpis({ hora: estado.hora, escenario: estado.escenario });
  estado.kpis = kpis;
  const cont = $("alc-kpis");
  cont.innerHTML = `
    <div class="kpi"><div class="val">${Math.round(kpis.visitantes_estimados).toLocaleString("es-CO")}</div><div class="lbl">${t("alc.kpi.visitantes")}</div></div>
    <div class="kpi ${kpis.sitios_rojo ? "rojo" : "verde"}"><div class="val">${kpis.sitios_rojo}</div><div class="lbl">${t("alc.kpi.rojos")}</div></div>
    <div class="kpi ${kpis.ocupacion_promedio_pct > .6 ? "amarillo" : "verde"}"><div class="val">${Math.round(kpis.ocupacion_promedio_pct * 100)} %</div><div class="lbl">${t("alc.kpi.ocupacion")}</div></div>
    <div class="kpi ${kpis.alertas_activas ? "rojo" : "verde"}"><div class="val">${kpis.alertas_activas}</div><div class="lbl">${t("alc.kpi.alertas")}</div></div>`;
  const selH = $("alc-filtro-hora");
  if (selH && !selH.childElementCount) {
    const o0 = document.createElement("option");
    o0.value = "todas";
    o0.textContent = t("alc.todasHoras");
    selH.appendChild(o0);
    for (let h = 0; h < 24; h++) {
      const o = document.createElement("option");
      o.value = String(h);
      o.textContent = `${String(h).padStart(2, "0")}:00`;
      selH.appendChild(o);
    }
    selH.addEventListener("change", () => {
      estado.filtroHoraVoces = selH.value;
      pintarVoces();
    });
  }
  void pintarVoces();
  return kpis;
}

function asegurarBloqueVoces() {
  let cont = $("alc-voces");
  if (cont) return cont;
  const vista = $("vista-alcaldia");
  if (!vista) return null;
  const sec = document.createElement("section");
  sec.className = "bloque";
  sec.id = "alc-voces-bloque";
  sec.innerHTML = `
    <h2><span id="alc-voces-titulo">${escaparHtml(t("alc.vocesTitulo"))}</span>
      <span class="nota-sim">${escaparHtml(t("chip.simulado"))}</span></h2>
    <p class="voces-nota" id="alc-voces-nota">${escaparHtml(t("alc.vocesNota"))}</p>
    <label class="campo"><span>${escaparHtml(t("alc.filtroHora"))}</span>
      <select class="sel" id="alc-filtro-hora"></select>
    </label>
    <div id="alc-voces"></div>`;
  const primer = vista.querySelector(".bloque");
  if (primer && primer.nextSibling) vista.insertBefore(sec, primer.nextSibling);
  else vista.appendChild(sec);
  return $("alc-voces");
}

export async function pintarVoces() {
  let cont;
  try {
    cont = asegurarBloqueVoces();
  } catch (e) {
    console.warn("[arenai] no se pudo crear el bloque de voces", e);
    return;
  }
  if (!cont) return;
  const titulo = $("alc-voces-titulo");
  const nota = $("alc-voces-nota");
  if (titulo) titulo.textContent = t("alc.vocesTitulo");
  if (nota) nota.textContent = t("alc.vocesNota");
  try {
    const hora = estado.filtroHoraVoces;
    const agg = await cargarAgregadoVoces(estado.fecha, hora);
    estado.vocesAgg = agg;
    if (!agg || !agg.total) {
      cont.innerHTML = `<p class="voces-vacio">${escaparHtml(t("alc.vocesVacio"))}</p>`;
      return;
    }
    const total = Number(agg.total) || 0;
    const nPos = nTono(agg, "positivo");
    const nNeu = nTono(agg, "neutral");
    const nNeg = nTono(agg, "negativo");
    const pNeg = pctDe(nNeg, total);
    const pPos = pctDe(nPos, total);
    const pNeuBar = pctDe(nNeu, total);
    const resumen = t("alc.vocesResumen", { n: String(total), p: String(pNeg) });
    const ariaBarra = t("alc.vocesBarra", {
      pos: String(pPos), neu: String(pNeuBar), neg: String(pNeg)
    });
    const urgentes = [...(agg.por_tema || [])]
      .sort((a, b) => vocesNegativasTema(b) - vocesNegativasTema(a)
        || Number(b.pct_negativo) - Number(a.pct_negativo)
        || Number(b.n) - Number(a.n))
      .slice(0, 3);
    const tarjetas = urgentes.map((r) => {
      const rec = accionPorTema(String(r.tema));
      return `
        <article class="voces-tarjeta">
          <div class="voces-tarjeta-cab">
            <b>${escaparHtml(r.tema)}</b>
            <span class="voces-tarjeta-neg">${Number(r.pct_negativo)} ${escaparHtml(t("alc.vocesNeg"))}</span>
          </div>
          <p class="voces-tarjeta-accion"><b>${escaparHtml(t("alc.vocesAccion"))}:</b> ${escaparHtml(rec.accion)}</p>
          <p class="voces-tarjeta-dep">${escaparHtml(t("alc.vocesDep"))}: ${escaparHtml(rec.dependencia)}
            <span class="nota-sim">${escaparHtml(t("chip.simulado"))}</span></p>
        </article>`;
    }).join("");
    const filasTema = (agg.por_tema || []).map((r) => `
      <tr>
        <td>${escaparHtml(r.tema)}</td>
        <td>${Number(r.n)}</td>
        <td>${Number(r.pct_negativo)} %</td>
      </tr>`).join("");
    const abierta = vocesTablaAbierta;
    cont.innerHTML = `
      <div class="voces-agregado">
        <div class="voces-total">${escaparHtml(resumen)}</div>
        <div class="voces-barra" role="img" aria-label="${escaparHtml(ariaBarra)}">
          <span class="voces-seg pos" style="width:${pPos}%"></span>
          <span class="voces-seg neu" style="width:${pNeuBar}%"></span>
          <span class="voces-seg neg" style="width:${pNeg}%"></span>
        </div>
        <p class="voces-urgentes-lbl">${escaparHtml(t("alc.vocesUrgentes"))}</p>
        <div class="voces-tarjetas">${tarjetas}</div>
        <button type="button" class="voces-ver-todos" id="alc-voces-ver-todos"
          aria-expanded="${abierta ? "true" : "false"}">
          ${escaparHtml(abierta ? t("alc.vocesOcultarTemas") : t("alc.vocesVerTodos"))}
        </button>
        <div id="alc-voces-tabla" class="voces-tabla-completa" ${abierta ? "" : "hidden"}>
          <table class="tabla-simple">
            <thead><tr><th>${escaparHtml(t("alc.vocesTema"))}</th>
              <th>${escaparHtml(t("alc.vocesN"))}</th>
              <th>${escaparHtml(t("alc.vocesNeg"))}</th></tr></thead>
            <tbody>${filasTema}</tbody>
          </table>
        </div>
      </div>`;
    const btn = $("alc-voces-ver-todos");
    const tabla = $("alc-voces-tabla");
    if (btn && tabla) {
      btn.addEventListener("click", () => {
        vocesTablaAbierta = !vocesTablaAbierta;
        tabla.hidden = !vocesTablaAbierta;
        btn.setAttribute("aria-expanded", vocesTablaAbierta ? "true" : "false");
        btn.textContent = vocesTablaAbierta ? t("alc.vocesOcultarTemas") : t("alc.vocesVerTodos");
      });
    }
  } catch (e) {
    cont.innerHTML = `<p class="voces-vacio">${escaparHtml(t("alc.vocesVacio"))}</p>`;
  }
}

// ---------- graficas ----------
export async function pintarGraficas() {
  const pred = estado.prediccion;
  if (!pred) return;

  // ocupacion por categoria
  const porCat = {};
  for (const r of pred.sitios) {
    const s = estado.sitios.find(x => x.id === r.sitio_id);
    if (!s) continue;
    (porCat[s.categoria] ||= []).push(r.ocupacion_pct);
  }
  const cats = Object.keys(porCat);
  const valores = cats.map(c => porCat[c].reduce((a, b) => a + b, 0) / porCat[c].length * 100);

  if (chartCat) chartCat.destroy();
  const ctx1 = $("grafica-categorias").getContext("2d");
  chartCat = new Chart(ctx1, {
    type: "bar",
    data: {
      labels: cats.map(c => CATEGORIAS[c] ? CATEGORIAS[c].icono + " " + (getIdioma() === "en" ? CATEGORIAS[c].en : CATEGORIAS[c].nombre) : c),
      datasets: [{
        label: "Ocupacion %",
        data: valores.map(v => Math.round(v)),
        backgroundColor: cats.map(c => CATEGORIAS[c]?.color || "#1D6FA3"),
        borderRadius: 4,
        borderWidth: 0
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { color: "rgba(255,255,255,.55)", font: { size: 8.5 }, maxRotation: 45, minRotation: 30 } },
        y: { grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "rgba(255,255,255,.42)", font: { size: 9 }, callback: v => v + "%" } }
      }
    }
  });

  // visitantes por hora
  const porHora = new Array(24).fill(0);
  for (let h = 0; h < 24; h++) {
    const p = await (await import("./api.js")).getPrediccion({ hora: h, fecha: estado.fecha, escenario: estado.escenario });
    porHora[h] = p.sitios.reduce((s, r) => s + r.visitantes, 0);
  }
  if (chartHoras) chartHoras.destroy();
  const ctx2 = $("grafica-horas").getContext("2d");
  chartHoras = new Chart(ctx2, {
    type: "line",
    data: {
      labels: porHora.map((_, h) => String(h).padStart(2, "0")),
      datasets: [{
        label: "Visitantes",
        data: porHora.map(v => Math.round(v)),
        borderColor: "#1D6FA3",
        backgroundColor: "rgba(29,111,163,.20)",
        fill: true,
        tension: .3,
        pointRadius: porHora.map((_, h) => h === estado.hora ? 4 : 0),
        pointBackgroundColor: "#F4C430",
        borderWidth: 2
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "rgba(255,255,255,.42)", font: { size: 9 }, maxTicksLimit: 10 } },
        y: { grid: { color: "rgba(255,255,255,.07)" }, ticks: { color: "rgba(255,255,255,.42)", font: { size: 9 }, callback: v => v >= 1000 ? (v / 1000).toFixed(0) + "k" : v } }
      }
    }
  });
}

// ---------- alertas ----------
export async function pintarAlertas() {
  const { alertas } = await getAlertas({ hora: estado.hora, escenario: estado.escenario });
  let agg = estado.vocesAgg;
  try {
    if (!agg) agg = await getVocesAgregado({ fecha: estado.fecha });
  } catch (e) { agg = null; }
  for (const a of alertas) {
    const zona = (agg?.por_zona || []).find(z =>
      String(z.zona || "").toLowerCase().includes(String(a.sitio_nombre || "").toLowerCase().slice(0, 10))
    );
    const tema = (agg?.por_tema || []).find(t => t.tema === "transporte") || (agg?.por_tema || [])[0];
    const nQuejas = zona ? Math.round((zona.pct_negativo / 100) * zona.n) : (tema ? tema.n : 0);
    const temaNom = zona?.tema_dominante || tema?.tema || "transporte";
    a.por_que = `ocupación ${Math.round((estado.prediccion?.sitios.find(s => s.sitio_id === a.sitio_id)?.ocupacion_pct || 0) * 100)} % prevista a las ${String(a.hora).padStart(2, "0")}:00 + ${nQuejas} voces negativas de ${temaNom}`;
    a.efecto = a.efecto || "Alivia el pico de la siguiente hora y reduce quejas de movilidad.";
  }
  estado.alertas = alertas;
  const cont = $("alc-alertas");
  if (!alertas.length) {
    cont.innerHTML = `<p style="font-size:11.5px;color:var(--muted-2);padding:8px 2px">${t("alc.sinAlertas")}</p>`;
    return;
  }
  cont.innerHTML = alertas.map(a => {
    // una alerta esta atendida si el backend la marco (estado persistido en la
    // base) o si el operador la marco en esta sesion
    const atendida = a.estado === "atendida" || estado.alertasAtendidas.has(a.id);
    return `
    <div class="alerta ${a.nivel} ${atendida ? "atendida" : ""}" data-id="${a.id}">
      <div class="cab">
        <span class="badge-nivel ${a.nivel}">${a.nivel}</span>
        <b>${a.sitio_nombre}</b>
        <span style="margin-left:auto;font-size:10px;color:var(--muted-2)">${String(a.hora).padStart(2, "0")}:00</span>
        ${atendida ? `<span class="badge-ok">${t("alerta.atendida")}</span>` : ""}
      </div>
      <div class="msg"><b>${t("alc.que")}:</b> ${escaparHtml(a.mensaje)}</div>
      <div class="msg"><b>${t("alc.porQue")}:</b> ${escaparHtml(a.por_que || a.mensaje)}</div>
      <div class="accion"><span class="ico">→</span><span><b style="color:var(--arena)">${t("alerta.accion")}:</b> ${escaparHtml(a.accion)}<br><span style="color:var(--muted-2)">${t("alerta.entidad")}: ${escaparHtml(a.entidad)}</span><br><span>${t("alc.efecto")}: ${escaparHtml(a.efecto || "Baja la saturación prevista en la siguiente hora.")}</span></span></div>
      <div class="acciones">
        <button data-accion="atender" ${atendida ? "disabled" : ""}>${t("alerta.atender")}</button>
        <button data-accion="ver">${t("alerta.verMapa")}</button>
      </div>
    </div>`;
  }).join("");

  cont.querySelectorAll(".alerta").forEach(el => {
    const id = el.dataset.id;
    const a = alertas.find(x => x.id === id);
    el.querySelector('[data-accion="atender"]').addEventListener("click", async () => {
      await atenderAlerta(id);
      estado.alertasAtendidas.add(id);
      pintarAlertas();
    });
    el.querySelector('[data-accion="ver"]').addEventListener("click", () => {
      enfocarSitio(a.sitio_id);
      emit("ir-al-mapa", a.sitio_id);
    });
  });
}

// ---------- preguntas en lenguaje natural ----------
export function pintarSugerencias() {
  const cont = $("alc-sugerencias");
  const claves = ["sug.1", "sug.2", "sug.3", "sug.4"];
  cont.innerHTML = "";
  claves.forEach(k => {
    const b = document.createElement("button");
    b.className = "sugerencia";
    b.textContent = t(k);
    b.addEventListener("click", () => { $("nl-input").value = t(k); preguntar(); });
    cont.appendChild(b);
  });
}

export async function preguntar() {
  const input = $("nl-input");
  const texto = input.value.trim();
  if (!texto) return;
  const btn = $("nl-preguntar");
  btn.disabled = true;
  $("nl-resultado").innerHTML = `<div class="nl-resp"><span style="color:var(--muted-2)">${t("cargando")}</span></div>`;
  try {
    const r = await preguntarNL(texto);
    estado.ultimoNL = r;
    const filas = r.filas && r.filas.length
      ? `<table class="tabla-simple"><thead><tr>${Object.keys(r.filas[0]).map(k => `<th>${k}</th>`).join("")}</tr></thead>
         <tbody>${r.filas.map(f => `<tr>${Object.values(f).map(v => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      : "";
    const esLlm = r.fuente === "llm";
    const etiquetaFuente = esLlm
      ? `${t("alc.fuenteReglas").replace(/\s*\(simulado\)\s*$/i, "")} · ${r.proveedor || "llm"}`
      : t("alc.fuenteReglas");
    $("nl-resultado").innerHTML = `
      <div class="nl-resp">
        <div class="cab"><span class="nota-sim">${etiquetaFuente}</span></div>
        <div>${r.respuesta}</div>
        ${filas}
      </div>`;
  } catch (e) {
    $("nl-resultado").innerHTML = `<div class="nl-resp" style="border-color:rgba(214,40,40,.5)">${t("alc.entendido")}</div>`;
  } finally {
    btn.disabled = false;
  }
}

// ---------- exportar CSV ----------
export function exportarCSV() {
  const cab = ["id", "nivel", "sitio", "hora", "accion", "entidad", "estado"];
  const filas = estado.alertas.map(a => [
    a.id, a.nivel, `"${a.sitio_nombre}"`, `${a.hora}:00`,
    `"${a.accion}"`, `"${a.entidad}"`,
    (a.estado === "atendida" || estado.alertasAtendidas.has(a.id)) ? "atendida" : "nueva"
  ]);
  const k = estado.kpis;
  const resumen = k ? [
    "", "", "KPIs (simulado)", "", "", "", "",
    `visitantes_estimados,${k.visitantes_estimados}`,
    `sitios_rojo,${k.sitios_rojo}`,
    `sitios_amarillo,${k.sitios_amarillo}`,
    `ocupacion_promedio_pct,${k.ocupacion_promedio_pct}`,
    `alertas_activas,${k.alertas_activas}`
  ] : [];
  const voces = estado.vocesAgg;
  const vocesCsv = voces ? [
    "", "voces_agregadas (sin PII, simulado)",
    "tema,n,pct_negativo",
    ...(voces.por_tema || []).map(r => `${r.tema},${r.n},${r.pct_negativo}`),
    "zona,tema_dominante,n,pct_negativo",
    ...(voces.por_zona || []).map(r => `"${r.zona}",${r.tema_dominante},${r.n},${r.pct_negativo}`)
  ] : [];
  const csv = [cab.join(","), ...filas.map(f => f.join(",")), ...resumen, ...vocesCsv].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `arenai-alertas-${estado.fecha}-${estado.hora}h.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  emit("toast", t("alc.exportado"));
}

on("voces-nueva", () => pintarVoces());
