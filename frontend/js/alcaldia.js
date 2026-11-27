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
    const agg = await getVocesAgregado({ fecha: estado.fecha });
    if (!agg || !agg.total) {
      cont.innerHTML = `<p class="voces-vacio">${escaparHtml(t("alc.vocesVacio"))}</p>`;
      return;
    }
    const filasTema = (agg.por_tema || []).map((r) => `
      <tr>
        <td>${escaparHtml(r.tema)}</td>
        <td>${Number(r.n)}</td>
        <td>${Number(r.pct_negativo)} %</td>
      </tr>`).join("");
    const filasTono = (agg.por_tono || []).map((r) => `
      <tr>
        <td>${escaparHtml(r.tono)}</td>
        <td>${Number(r.n)}</td>
      </tr>`).join("");
    const filasZona = (agg.por_zona || []).map((r) => `
      <tr>
        <td>${escaparHtml(r.zona)}</td>
        <td>${escaparHtml(r.tema_dominante)}</td>
        <td>${Number(r.n)}</td>
        <td>${Number(r.pct_negativo)} %</td>
      </tr>`).join("");
    cont.innerHTML = `
      <div class="voces-agregado">
        <div class="voces-total">${Number(agg.total)} ${escaparHtml(t("alc.vocesN"))}</div>
        <table class="tabla-simple">
          <thead><tr><th>${escaparHtml(t("alc.vocesTema"))}</th>
            <th>${escaparHtml(t("alc.vocesN"))}</th>
            <th>${escaparHtml(t("alc.vocesNeg"))}</th></tr></thead>
          <tbody>${filasTema}</tbody>
        </table>
        <table class="tabla-simple">
          <thead><tr><th>${escaparHtml(t("alc.vocesTono"))}</th>
            <th>${escaparHtml(t("alc.vocesN"))}</th></tr></thead>
          <tbody>${filasTono}</tbody>
        </table>
        <table class="tabla-simple">
          <thead><tr><th>${escaparHtml(t("alc.vocesZona"))}</th>
            <th>${escaparHtml(t("alc.vocesTema"))}</th>
            <th>${escaparHtml(t("alc.vocesN"))}</th>
            <th>${escaparHtml(t("alc.vocesNeg"))}</th></tr></thead>
          <tbody>${filasZona}</tbody>
        </table>
      </div>`;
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
      <div class="msg">${a.mensaje}</div>
      <div class="accion"><span class="ico">→</span><span><b style="color:var(--arena)">${t("alerta.accion")}:</b> ${a.accion}<br><span style="color:var(--muted-2)">${t("alerta.entidad")}: ${a.entidad}</span></span></div>
      <div class="acciones">
        <button data-accion="atender" ${atendida ? "disabled" : ""}>${t("alerta.marcar")}</button>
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
  const csv = [cab.join(","), ...filas.map(f => f.join(",")), ...resumen].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `arenai-alertas-${estado.fecha}-${estado.hora}h.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  emit("toast", t("alc.exportado"));
}

on("voces-nueva", () => pintarVoces());
