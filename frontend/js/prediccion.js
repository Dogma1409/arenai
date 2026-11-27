// ArenAI · prediccion.js — barra inferior, slider de hora y escenario Boca
import { ESCENARIOS, FECHA_MUNDIAL } from "./config.js";
import { estado, set, emit } from "./state.js";
import { getPrediccion, getKpis, getAlertas } from "./api.js";
import { t } from "./i18n.js";
import { aplicarPrediccion, setAlternativas, refrescarCapas, irAVista, enfocarSitio } from "./map.js";
import { pintarListaSitios, actualizarSerie } from "./panel.js";
import { recargarCierres } from "./eventos.js";

const $ = (id) => document.getElementById(id);
let temporizador = null;

// Sitios de referencia del mapa de la landing (mismo material de marca)
const ALTERNATIVOS_REFERENCIA = ["museo-del-caribe", "muelle-puerto-colombia", "ventana-al-mundo", "catedral", "mamb", "estadio-romelio"];

// ---------- pintar ----------
export function pintarBarra() {
  const h = estado.hora;
  if ($("reloj")) $("reloj").textContent = `${String(h).padStart(2, "0")}:00`;
  if ($("slider-hora")) $("slider-hora").value = h;
  const esc = ESCENARIOS[estado.escenario] || ESCENARIOS.mundial;
  $("btn-escenario")?.setAttribute("aria-pressed", String(estado.escenario !== "normal"));
  if ($("escenario-txt")) {
    $("escenario-txt").textContent = `Escenario: ${esc.etiqueta}`;
  }
}

export function pintarResumen() {
  const pred = estado.prediccion;
  if (!pred) return;
  const rojos = pred.sitios.filter(r => r.estado === "rojo").length;
  const visitantes = pred.sitios.reduce((s, r) => s + r.visitantes, 0);
  $("resumen").innerHTML = `<span class="n-rojo">${rojos}</span> sitios en rojo · <b>${Math.round(visitantes).toLocaleString("es-CO")}</b> visitantes estimados <span class="nota-sim">simulado</span>`;
}

// ---------- recarga de datos por hora/escenario ----------
export async function recargarPrediccion() {
  const pred = await getPrediccion({
    hora: estado.hora,
    fecha: estado.fecha,
    escenario: estado.escenario
  });
  estado.prediccion = pred;
  aplicarPrediccion(pred);

  const [kpis, alertas] = await Promise.all([
    getKpis({ hora: estado.hora, escenario: estado.escenario }),
    getAlertas({ hora: estado.hora, escenario: estado.escenario })
  ]);
  estado.kpis = kpis;
  estado.alertas = alertas.alertas;

  pintarResumen();
  pintarListaSitios();
  actualizarSerie(estado.hora);
  emit("datos-listas");
  await actualizarBanner();
}

// ---------- banner del escenario Boca ----------
export async function actualizarBanner() {
  const pred = estado.prediccion;
  if (!pred) return;
  if (estado.escenario === "normal" || estado.vista !== "alcaldia") {
    setAlternativas([]);
    return;
  }
  const estadio = pred.sitios.find(r => r.sitio_id === "estadio-metropolitano-roberto-melendez");
  if (!estadio) { setAlternativas([]); return; }
  const verdes = pred.sitios
    .filter(r => r.estado === "verde" && r.sitio_id !== "estadio-metropolitano-roberto-melendez")
    .slice(0, 3);
  setAlternativas(verdes.map(v => v.sitio_id));
}

// ---------- eventos ----------
export function conectarPrediccion() {
  $("slider-hora")?.addEventListener("input", (e) => {
    estado.hora = Number(e.target.value);
    pintarBarra();
    recargarPrediccion();
    recargarCierres();
  });

  $("btn-play")?.addEventListener("click", () => {
    if (estado.reproduciendo) { detener(); return; }
    estado.reproduciendo = true;
    $("btn-play").textContent = "Pause";
    estado.hora = 6;
    pintarBarra();
    recargarPrediccion();
    temporizador = setInterval(() => {
      estado.hora = estado.hora >= 23 ? 6 : estado.hora + 1;
      pintarBarra();
      recargarPrediccion();
    }, 1000);
  });

  $("btn-escenario")?.addEventListener("click", () => {
    if (estado.escenario === "normal") {
      estado.escenario = "mundial";
      estado.fecha = FECHA_MUNDIAL;
      if ($("sel-fecha")) $("sel-fecha").value = FECHA_MUNDIAL;
      estado.hora = 15;
      pintarBarra();
      recargarPrediccion();
      enfocarSitio("estadio-metropolitano-roberto-melendez");
      irAVista("barranquilla");
    } else {
      estado.escenario = "normal";
      estado.hora = 15;
      pintarBarra();
      recargarPrediccion();
      setAlternativas([]);
    }
  });

  $("sel-fecha")?.addEventListener("change", (e) => {
    estado.fecha = e.target.value;
    if (estado.fecha === FECHA_MUNDIAL) estado.escenario = "mundial";
    else if (estado.escenario === "mundial") estado.escenario = "normal";
    pintarBarra();
    recargarPrediccion();
    recargarCierres();
  });
  $("banner-cerrar")?.addEventListener("click", () => {
    $("banner-boca")?.classList.remove("visible");
  });
}

export function detener() {
  estado.reproduciendo = false;
  clearInterval(temporizador);
  temporizador = null;
  $("btn-play").textContent = "Play";
}
