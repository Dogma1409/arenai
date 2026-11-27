// ArenAI · rutas.js — rutas a pie (distancia, tiempo, seguridad aproximada)
import { estado, emit } from "./state.js";
import { getRuta, getRutaDatos } from "./api.js";
import { t } from "./i18n.js";
import { refrescarCapas, enfocarSitio } from "./map.js";

const $ = (id) => document.getElementById(id);

/**
 * Compone la ruta que se dibuja en el mapa.
 *
 * Los datos de seguridad y la recomendacion siguen viniendo del mock
 * (puntaje 1-5 cargado a mano por zona). El trazado, la distancia y la
 * duracion salen de OSRM, que calcula la ruta real por calles.
 *
 * Si OSRM falla (sin red, timeout de 8 s, respuesta vacia) se conserva la
 * linea recta del mock y la ruta queda marcada como "ruta aproximada".
 */
export async function tramarRuta(origenId, destinoId, modo = "foot") {
  const datos = await getRutaDatos({ origenId, destinoId });
  const origen = estado.sitios.find(s => s.id === origenId);
  const destino = estado.sitios.find(s => s.id === destinoId);
  if (!origen || !destino) return datos;

  try {
    const real = await getRuta(origen, destino, modo);
    datos.geometria = real.geometria;
    datos.distancia_m = real.distancia_m;
    datos.tiempo_min = Math.round(real.duracion_min);
    datos.ruta_real = true;
  } catch (e) {
    console.warn("[arenai] OSRM no respondio; se usa la linea recta.", e.message);
    datos.ruta_real = false;
    datos.nota_ruta = t("ruta.aproximada");
  }
  return datos;
}

/**
 * Calcula y dibuja una ruta a pie entre dos sitios.
 * La seguridad es un puntaje 1-5 aproximado cargado a mano por zona,
 * siempre etiquetado como "aproximado · fuentes públicas".
 */
export async function calcularRuta(origenId, destinoId) {
  if (!origenId || !destinoId) return null;
  if (origenId === destinoId) {
    emit("toast", t("ruta.mismoSitio"));
    return null;
  }
  try {
    const ruta = await tramarRuta(origenId, destinoId);
    estado.rutaEnMapa = ruta;
    estado.rutaActiva = ruta;
    refrescarCapas();
    if (mapaVoltea()) enfocarSitio(destinoId);
    emit("ruta-lista", ruta);
    return ruta;
  } catch (e) {
    emit("toast", e.message);
    return null;
  }
}

/** Helper: pide al mapa el flyTo sin importar si ya esta listo */
function mapaVoltea() { return true; }

export function pintarTarjetaRuta(ruta, cont) {
  if (!ruta || !cont) return;
  const seguridadColor = ruta.seguridad.puntaje <= 2 ? "var(--verde)"
    : ruta.seguridad.puntaje <= 3.4 ? "var(--amarillo)" : "var(--rojo)";
  cont.innerHTML = `
    <div class="ruta-card">
      <div style="font-size:11px;color:var(--muted-2);margin-bottom:6px">${t("ruta.titulo")}</div>
      <div class="ruta-metricas">
        <div class="ruta-met"><div class="val">${(ruta.distancia_m / 1000).toFixed(1)} km</div><div class="lbl">${t("ag.distancia")}</div></div>
        <div class="ruta-met"><div class="val">${ruta.tiempo_min} min</div><div class="lbl">${t("ag.tiempo")}</div></div>
        <div class="ruta-met"><div class="val" style="color:${seguridadColor}">${ruta.seguridad.puntaje}/5</div><div class="lbl">${t("ag.seguridad")}</div></div>
      </div>
      <div style="font-size:11px;color:var(--muted);line-height:1.5">${ruta.recomendacion}</div>
      <div style="font-size:10px;color:var(--muted-2);margin-top:5px">${ruta.seguridad.etiqueta}</div>
      <div style="margin-top:7px"><span class="nota-approx">${ruta.seguridad.nota}</span></div>
    </div>`;
}


/** Ruta peatonal OSRM entre coordenadas (ficha Como llegar). */
export async function tramarRutaDesdeCoords(origen, destino) {
  const real = await getRuta(origen, destino, "foot");
  const ruta = {
    geometria: real.geometria,
    distancia_m: real.distancia_m,
    tiempo_min: Math.round(real.duracion_min),
    ruta_real: true
  };
  estado.rutaEnMapa = ruta;
  refrescarCapas();
  return ruta;
}
