// ArenAI · prediccion.js — barra inferior, slider de hora y escenario Boca
import { ESCENARIOS, FECHA_EVENTO_BOCA } from "./config.js";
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
  $("reloj").textContent = `${String(h).padStart(2, "0")}:00`;
  $("slider-hora").value = h;
  const esc = ESCENARIOS[estado.escenario];
  $("btn-escenario").setAttribute("aria-pressed", String(estado.escenario !== "normal"));
  $("escenario-txt").textContent = estado.escenario === "normal"
    ? `Escenario: ${esc.etiqueta}`
    : `Escenario: ${esc.etiqueta}`;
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
  const banner = $("banner-boca");
  const pred = estado.prediccion;
  if (!pred) return;

  if (estado.escenario === "normal") {
    banner.classList.remove("visible");
    setAlternativas([]);
    return;
  }

  const malecon = pred.sitios.find(r => r.sitio_id === "gran-malecon");
  if (!malecon) { banner.classList.remove("visible"); setAlternativas([]); return; }

  const pct = Math.round(malecon.ocupacion_pct * 100);
  const verdes = pred.sitios
    .filter(r => r.estado === "verde" && r.sitio_id !== "gran-malecon")
    .map(r => {
      const s = estado.sitios.find(x => x.id === r.sitio_id);
      const km = Math.hypot((s.lat - 11.0063) * 111, (s.lng + 74.7785) * 102);
      return { r, s, km };
    })
    // los sitios de referencia de la landing primero (coherencia con el material de marca),
    // luego los mas cercanos al Malecon
    .sort((a, b) => {
      const ra = ALTERNATIVOS_REFERENCIA.includes(a.s.id) ? 0 : 1;
      const rb = ALTERNATIVOS_REFERENCIA.includes(b.s.id) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.km - b.km;
    })
    .slice(0, 3);

  setAlternativas(verdes.map(v => v.s.id));

  $("banner-boca-txt").innerHTML = `
    <b>Gran Malecon al ${pct} %</b> (simulado). Desvio sugerido:
    ${verdes.map(v => `<u>${v.s.nombre}</u> (${v.km.toFixed(1)} km)`).join(", ")}.
    <span style="color:var(--muted)">Sugerencia para Transmetro: subir la frecuencia hacia la zona.</span>`;

  banner.classList.toggle("visible", pct > 85);
}

// ---------- eventos ----------
export function conectarPrediccion() {
  $("slider-hora").addEventListener("input", (e) => {
    estado.hora = Number(e.target.value);
    pintarBarra();
    recargarPrediccion();
    recargarCierres();
  });

  $("btn-play").addEventListener("click", () => {
    if (estado.reproduciendo) { detener(); return; }
    estado.reproduciendo = true;
    $("btn-play").textContent = "❚❚";
    estado.hora = 6;
    pintarBarra();
    recargarPrediccion();
    temporizador = setInterval(() => {
      estado.hora = estado.hora >= 23 ? 6 : estado.hora + 1;
      pintarBarra();
      recargarPrediccion();
    }, 1000);
  });

  $("btn-escenario").addEventListener("click", () => {
    if (estado.escenario === "normal") {
      estado.escenario = "boca";
      estado.fecha = FECHA_EVENTO_BOCA;
      $("sel-fecha").value = FECHA_EVENTO_BOCA;
      estado.hora = 18;
      pintarBarra();
      recargarPrediccion();
      enfocarSitio("gran-malecon");
      irAVista("barranquilla");
    } else {
      estado.escenario = "normal";
      estado.hora = 18;
      pintarBarra();
      recargarPrediccion();
      setAlternativas([]);
      $("banner-boca").classList.remove("visible");
    }
  });

  $("sel-fecha").addEventListener("change", (e) => {
    estado.fecha = e.target.value;
    if (estado.fecha !== FECHA_EVENTO_BOCA && estado.escenario === "boca") {
      estado.escenario = "normal";
    }
    pintarBarra();
    recargarPrediccion();
    recargarCierres();
  });

  $("banner-cerrar").addEventListener("click", () => {
    $("banner-boca").classList.remove("visible");
  });
}

export function detener() {
  estado.reproduciendo = false;
  clearInterval(temporizador);
  temporizador = null;
  $("btn-play").textContent = "▶";
}
