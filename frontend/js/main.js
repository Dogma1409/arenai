// ArenAI · main.js — arranque y orquestacion (Fase 1)
import { estado, on, emit, set } from "./state.js";
import { getSitios } from "./api.js";
import { onOffline } from "./api.js";
import { t, setIdioma, getIdioma } from "./i18n.js";
import { iniciarMapa, cargarDatosMapa, refrescarCapas, irAVista, enfocarSitio, setAlternativas } from "./map.js";
import { pintarChipsCategorias, pintarListaSitios, pintarFicha, pintarChipEventos, conectarPanelExplorador } from "./panel.js";
import { conectarPrediccion, pintarBarra, pintarResumen, recargarPrediccion, actualizarBanner } from "./prediccion.js";
import { pintarKpis, pintarGraficas, pintarAlertas, pintarSugerencias, preguntar, exportarCSV } from "./alcaldia.js";
import { pintarCategoriasItinerario, pintarHorasInicio, generarItinerario } from "./agente.js";
import { conectarChat, enviarChat, pintarChat, pintarChipsChat, abrirChat } from "./chat.js";
import { iniciarVoz, leer, pararHabla } from "./voz.js";
import { cargarEventosYCierres, recargarCierres, getEventosCargados, detalleEvento, detalleCierre } from "./eventos.js";
import { getMetricasModelo } from "./api.js";
import { cargarRutasGastronomicas, aplicarIdiomaGastro } from "./gastro.js";
import {
  agregarAItinerario, conectarOverlayItin, cerrarItinerario, pintarPanelItin,
  mostrarOverlayItin, elegirPartidaSitio
} from "./rutas.js";

const $ = (id) => document.getElementById(id);

// ---------- badge del modelo ----------
async function pintarBadgeModelo() {
  const el = document.getElementById("badge-modelo");
  if (!el) return;
  try {
    const m = await getMetricasModelo();
    estado.metricasModelo = m;
    const acc = m.accuracy_semaforo;
    el.textContent = acc
      ? `Modelo XGBoost · precision semaforo ${acc} % (datos sinteticos)`
      : "Modelo no disponible · datos simulados";
  } catch (e) {
    el.textContent = "Modelo no disponible · datos simulados";
  }
}

// ---------- proximos eventos en la Alcaldia ----------
function pintarProximosEventos() {
  const cont = document.getElementById("alc-proximos-eventos");
  if (!cont) return;
  const eventos = [...getEventosCargados()]
    .filter(e => e && e.fecha)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!eventos.length) {
    cont.innerHTML = `<p style="font-size:11px;color:var(--muted-2)">Sin eventos programados</p>`;
    return;
  }
  cont.innerHTML = eventos.slice(0, 8).map(e => {
    const col = e.impacto === "rojo" ? "var(--rojo)" : e.impacto === "amarillo" ? "var(--amarillo)" : "var(--verde)";
    const hIni = String(e.hora_inicio ?? 0).padStart(2, "0");
    const hFin = String(e.hora_fin ?? 24).padStart(2, "0");
    return `<div class="item-sitio" data-evento="${e.id}" style="cursor:pointer">
      <div class="nm"><span class="punto" style="background:${col}"></span><span>🎪 ${e.nombre}</span></div>
      <div class="pct" style="color:${col}">${e.impacto || "verde"}</div>
      <div class="meta">${e.fecha} · ${hIni}:00-${hFin}:00 · ${Number(e.asistentes_estimados || 0).toLocaleString("es-CO")} asistentes</div>
    </div>`;
  }).join("");
  cont.querySelectorAll("[data-evento]").forEach(el => {
    el.addEventListener("click", () => {
      const ev = getEventosCargados().find(x => x.id === el.dataset.evento);
      if (!ev) return;
      cambiarVista("mapa");
      // vuela al sitio del evento y fija la fecha y la hora del inicio
      estado.fecha = ev.fecha;
      estado.hora = ev.hora_inicio ?? 18;
      document.getElementById("sel-fecha").value = ev.fecha;
      emit("evento-volando", ev);
    });
  });
}

// ---------- toast ----------
let toastTimer;
function mostrarToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("visible"), 3800);
}

function aplicarPresentacion() {
  document.body.classList.toggle("presentacion", estado.modoPresentacion);
  const b = $("btn-presentacion");
  if (b) {
    b.setAttribute("aria-pressed", String(estado.modoPresentacion));
    b.title = estado.modoPresentacion ? t("btn.presentacionOff") : t("btn.presentacion");
  }
}

// ---------- vistas ----------
function cambiarVista(vista) {
  estado.vista = vista;
  document.querySelectorAll(".tab").forEach(b => {
    b.setAttribute("aria-selected", String(b.dataset.vista === vista));
  });
  $("vista-mapa").classList.toggle("activa", vista === "mapa");
  $("vista-alcaldia").classList.toggle("activa", vista === "alcaldia");
  if ($("vista-agente")) $("vista-agente").classList.toggle("activa", vista === "agente");
  document.body.classList.toggle("vista-alcaldia", vista === "alcaldia");
  document.body.classList.toggle("vista-agente", vista === "agente");
  const dock = $("chat-dock");
  if (dock) {
    dock.classList.toggle("oculto-alcaldia", vista === "alcaldia");
    if (vista !== "alcaldia" && estado.chatAbierto) dock.classList.remove("oculto");
  }
  const barra = $("barra-flujos");
  if (barra) barra.hidden = vista !== "alcaldia";
  const capA = $("capas-alcaldia");
  if (capA) capA.hidden = vista !== "alcaldia";
  const guia = $("guia-itin-txt");
  if (guia) guia.style.display = vista === "agente" ? "" : "none";

  if (vista === "alcaldia") {
    pararHabla();
    mostrarOverlayItin(false);
    pintarKpis();
    pintarAlertas();
    pintarGraficas();
  } else if (estado.paradasItinerario.length) {
    mostrarOverlayItin(true);
    pintarPanelItin();
  }
  if (vista === "mapa" || vista === "agente") {
    pintarChat();
    pintarChipsChat();
    if (vista === "mapa" && !estado.sitioSeleccionado) abrirChat();
    if (vista === "agente") abrirChat();
  }
  refrescarCapas();
  cerrarCajones();
}

// ---------- idioma ----------
function txt(id, clave) {
  const el = $(id);
  if (el) el.textContent = t(clave);
}

function aplicarIdioma() {
  const lang = estado.idioma;
  setIdioma(lang);
  document.documentElement.lang = lang;

  txt("tab-mapa", "nav.mapa");
  txt("tab-alcaldia", "nav.alcaldia");
  txt("tab-agente", "nav.agente");
  txt("chip-simulado", "chip.simulado");
  if ($("btn-voz")) $("btn-voz").title = t("btn.voz");
  if ($("sel-mic-lang")) $("sel-mic-lang").setAttribute("aria-label", t("voz.idiomaMic"));
  if ($("btn-silenciar")) {
    $("btn-silenciar").title = estado.vozSilenciada ? t("voz.activarSonido") : t("voz.silenciar");
    $("btn-silenciar").textContent = estado.vozSilenciada ? t("voz.sonidoOff") : t("voz.sonidoOn");
  }
  if ($("ag-chat-titulo")) $("ag-chat-titulo").textContent = t("chat.titulo");
  if ($("chat-input")) $("chat-input").placeholder = t("chat.ph");
  aplicarPresentacion();
  if ($("btn-accesible")) $("btn-accesible").title = t("alc.enfoque");
  if ($("btn-capas")) {
    $("btn-capas").title = t("btn.capasMapa");
    $("btn-capas").setAttribute("aria-label", t("btn.capasMapa"));
  }
  txt("lbl-capas-mapa", "btn.capasMapa");
  txt("lbl-recomendados", "filtros.recomendados");
  txt("btn-ver-todos", "filtros.verTodos");
  if ($("buscador-sitios")) $("buscador-sitios").placeholder = t("filtros.buscarPh");
  txt("lbl-info-mapa", "filtros.infoMapa");
  txt("lbl-eventos-cierres", "filtros.eventosCierres");
  txt("lbl-vista-semaforo", "alc.vistaSemaforo");
  txt("lbl-voces-mapa", "alc.vocesMapa");
  txt("lbl-enfoque", "alc.enfoque");
  txt("alc-voces-sim", "alc.vocesSim");
  txt("lbl-ayuda-mapa", "leyenda.nota");
  txt("escenario-txt", "esc.mundial");

  $("lbl-filtros").textContent = t("filtros.titulo");
  $("lbl-categorias").textContent = t("filtros.categorias");
  if ($("btn-todas")) $("btn-todas").textContent = t("filtros.todas");
  if ($("btn-ninguna")) $("btn-ninguna").textContent = t("filtros.ninguna");
  if ($("lbl-solo-acc")) $("lbl-solo-acc").textContent = t("filtros.soloAccesibles");
  $("lbl-capas").textContent = t("filtros.capas");
  $("lbl-capa-informal").textContent = t("filtros.capa.informal");
  $("lbl-capa-reciclaje").textContent = t("filtros.capa.reciclaje");
  $("lbl-capa-transmetro").textContent = t("filtros.capa.transmetro");
  $("lbl-capa-parqueaderos").textContent = t("filtros.capa.parqueaderos");
  $("lbl-capa-seguridad").textContent = t("filtros.capa.seguridad");
  $("lbl-capa-satelite").textContent = t("filtros.capa.satelite");
  $("lbl-capa-eventos").textContent = t("filtros.capa.eventos");
  $("lbl-capa-cierres").textContent = t("filtros.capa.cierres");
  $("alc-proximos-titulo").textContent = t("alc.proximosTitulo");
  $("lbl-sitios-visibles").textContent = t("filtros.sitios");
  $("lbl-leyenda").textContent = t("leyenda.titulo");
  $("leyenda-verde").textContent = t("leyenda.verde");
  $("leyenda-amarillo").textContent = t("leyenda.amarillo");
  $("leyenda-rojo").textContent = t("leyenda.rojo");
  $("lbl-ayuda-mapa").textContent = t("leyenda.nota");
  $("btn-vista-barranquilla").textContent = t("mapa.vistaBarranquilla");
  $("btn-vista-puerto").textContent = t("mapa.vistaPuerto");
  if ($("ficha-vacio-txt")) $("ficha-vacio-txt").textContent = "Elige un sitio en el mapa.";
  $("reloj-lbl").textContent = t("barra.hora");
  $("alc-titulo").textContent = t("alc.titulo");
  $("alc-subtitulo").textContent = t("alc.subtitulo");
  $("alc-grafica-cat").textContent = t("alc.graficaCategorias");
  $("alc-grafica-horas").textContent = t("alc.graficaHoras");
  $("alc-tabla-titulo").textContent = t("alc.tablaAlertas");
  $("alc-preguntale").textContent = t("alc.preguntale");
  $("alc-fuente-badge").textContent = t("alc.fuenteReglas");
  $("btn-exportar-txt").textContent = t("alc.exportar");
  $("nl-preguntar-txt").textContent = t("alc.enviar");
  $("nl-input").placeholder = t("alc.preguntaleHint");
  $("ag-titulo").textContent = t("ag.titulo");
  $("ag-lbl-dias").textContent = t("ag.dias");
  $("ag-lbl-presupuesto").textContent = t("ag.presupuesto");
  $("ag-lbl-tipos").textContent = t("ag.tipos");
  $("ag-lbl-compania").textContent = t("ag.compania");
  $("ag-lbl-ritmo").textContent = t("ag.ritmo");
  $("ag-lbl-hora").textContent = t("ag.horaInicio");
  $("ag-lbl-idioma").textContent = t("ag.idioma");
  $("ag-lbl-accesibilidad").textContent = t("ag.accesibilidad");
  $("it-generar-txt").textContent = t("ag.generar");
  aplicarIdiomaGastro();
  pintarPanelItin();

  const comp = { solo: "compania.solo", pareja: "compania.pareja", familia: "compania.familia", amigos: "compania.amigos", adultoMayor: "compania.adultoMayor" };
  const selComp = $("it-compania");
  if (selComp) [...selComp.options].forEach(o => { if (comp[o.value]) o.textContent = t(comp[o.value]); });
  const selRitmo = $("it-ritmo");
  const rit = { tranquilo: "ritmo.tranquilo", normal: "ritmo.normal", intenso: "ritmo.intenso" };
  if (selRitmo) [...selRitmo.options].forEach(o => { if (rit[o.value]) o.textContent = t(rit[o.value]); });

  pintarChipsCategorias();
  pintarSugerencias();
  pintarListaSitios();
  if (estado.sitioSeleccionado) pintarFicha(estado.sitioSeleccionado);
}

// ---------- modo accesible ----------
function aplicarAccesible() {
  document.body.classList.toggle("accesible", estado.modoAccesible);
  $("btn-accesible").setAttribute("aria-pressed", String(estado.modoAccesible));
}

// ---------- cajones (movil) ----------
function abrirCajon(lado) {
  $(lado === "izq" ? "panel-izq" : "panel-der").classList.add("abierto");
  $("cajon-fondo").classList.add("visible");
}
function cerrarCajones() {
  $("panel-izq").classList.remove("abierto");
  $("panel-der").classList.remove("abierto");
  $("cajon-fondo").classList.remove("visible");
}

// ---------- eventos ----------
function conectarEventos() {
  // tabs
  document.querySelectorAll(".tab").forEach(b => {
    b.addEventListener("click", () => cambiarVista(b.dataset.vista));
  });
  on("cambiar-vista", (vista) => cambiarVista(vista));

  // filtros
  $("btn-todas")?.addEventListener("click", () => {
    estado.categorias.clear();
    pintarChipsCategorias(); refrescarCapas(); pintarListaSitios();
  });
  $("btn-ninguna")?.addEventListener("click", () => {
    estado.categorias = new Set(["__ninguna__"]);
    document.querySelectorAll("#chips-categorias .chip-cat").forEach(c => c.setAttribute("aria-pressed", "false"));
    refrescarCapas(); pintarListaSitios();
  });
  $("chk-accesibles")?.addEventListener("change", (e) => {
    estado.soloAccesibles = e.target.checked;
    refrescarCapas(); pintarListaSitios();
  });

  document.querySelectorAll("[data-capa]").forEach(c => {
    const nom = c.dataset.capa;
    if (Object.prototype.hasOwnProperty.call(estado.capas, nom)) {
      c.checked = !!estado.capas[nom];
    }
    c.addEventListener("change", () => {
      if (!Object.prototype.hasOwnProperty.call(estado.capas, nom)) return;
      estado.capas[nom] = c.checked;
      document.querySelectorAll(`[data-capa="${nom}"]`).forEach(x => { x.checked = c.checked; });
      emit("capas");
      refrescarCapas();
    });
  });

  $("chk-vista-semaforo")?.addEventListener("change", (e) => {
    estado.capas.vistaSemaforo = e.target.checked;
    refrescarCapas();
  });
  $("chk-voces-mapa")?.addEventListener("change", (e) => {
    estado.capas.vocesMapa = e.target.checked;
    refrescarCapas();
  });
  $("btn-accesible-proxy")?.addEventListener("change", (e) => {
    estado.modoAccesible = e.target.checked;
    aplicarAccesible();
  });

  document.querySelectorAll(".lang-btn").forEach(b => {
    b.addEventListener("click", () => {
      estado.idioma = b.dataset.lang;
      $("sel-idioma").value = estado.idioma;
      document.querySelectorAll(".lang-btn").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      aplicarIdioma();
    });
  });

  // seleccion de sitio
  on("sitio-click", (id) => {
    if (estado.eligiendoPartida) elegirPartidaSitio(id);
    estado.sitioSeleccionado = id;
    if (estado.vista !== "mapa") cambiarVista("mapa");
    pintarFicha(id);
    pintarListaSitios();
    enfocarSitio(id);
  });

  on("agregar-itinerario", (id) => {
    agregarAItinerario(id);
  });

  // mapa listo
  on("mapa-listo", () => {
    refrescarCapas();
  });

  // ir al mapa (desde alertas o itinerary)
  on("ir-al-mapa", (id) => {
    cambiarVista("mapa");
    if (id) enfocarSitio(id);
  });

  // datos listos
  on("datos-listas", () => {
    if (estado.vista === "alcaldia") { pintarKpis(); pintarAlertas(); }
  });

  // toast
  on("toast", (msg) => mostrarToast(msg));

  // voz -> chat
  on("voz-texto", ({ texto, destino }) => {
    if (destino === "chat") {
      enviarChat(texto);
    }
  });
  on("voz-backend", (r) => {
    if (r?.texto) leer(r.texto);
  });

  $("btn-presentacion")?.addEventListener("click", () => {
    estado.modoPresentacion = !estado.modoPresentacion;
    aplicarPresentacion();
  });

  // NL
  $("nl-preguntar").addEventListener("click", preguntar);
  $("nl-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); preguntar(); }
  });

  if ($("form-itinerario")) $("form-itinerario").addEventListener("submit", generarItinerario);
  conectarChat();
  conectarPanelExplorador();

  $("sel-idioma").addEventListener("change", (e) => {
    estado.idioma = e.target.value;
    if ($("it-idioma")) $("it-idioma").value = e.target.value;
    aplicarIdioma();
  });

  // modo accesible
  $("btn-accesible").addEventListener("click", () => {
    estado.modoAccesible = !estado.modoAccesible;
    aplicarAccesible();
    mostrarToast(estado.modoAccesible ? "Modo accesible activado" : "Modo accesible desactivado");
  });

  // vistas del mapa
  $("btn-vista-barranquilla").addEventListener("click", () => irAVista("barranquilla"));
  $("btn-vista-puerto").addEventListener("click", () => irAVista("puertoColombia"));

  // exportar
  $("btn-exportar").addEventListener("click", exportarCSV);

  // cajones
  $("btn-cajon-izq").addEventListener("click", () => abrirCajon("izq"));
  $("btn-cajon-der").addEventListener("click", () => abrirCajon("der"));
  $("cajon-fondo").addEventListener("click", cerrarCajones);

  // atajos de teclado
  addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === "1") cambiarVista("mapa");
    if (e.key === "2") cambiarVista("alcaldia");
    if (e.key === "3") cambiarVista("agente");
    if (e.key === "Escape") {
      if (estado.itinerarioActivo || estado.eligiendoPartida) cerrarItinerario();
      cerrarCajones();
      document.getElementById("ficha-vacio").style.display = "";
    }
  });

  // capa de eventos: al cambiar fecha u hora se recalculan los cierres
  on("eventos-cargados", () => {
    pintarProximosEventos();
  });

  // ver un evento en el mapa
  on("evento-volando", (ev) => {
    if (ev.sitio_id) {
      import("./map.js").then(m => m.enfocarSitio(ev.sitio_id));
    }
    import("./prediccion.js").then(m => m.pintarBarra()).then(() => recargarPrediccion());
  });

  // popup de evento / cierre en el mapa
  on("evento-click", (ev) => {
    const m = window.__mapa;
    if (!m) return;
    new window.maplibregl.Popup({ offset: 12 })
      .setLngLat([ev.lng, ev.lat]).setHTML(detalleEvento(ev)).addTo(m);
  });
  on("cierre-click", (props) => {
    const m = window.__mapa;
    if (!m || !props.coordenadas) return;
    new window.maplibregl.Popup({ offset: 12 })
      .setLngLat(props.coordenadas).setHTML(detalleCierre(props)).addTo(m);
  });

  // aviso offline
  onOffline(() => {
    const el = $("aviso-offline");
    el.textContent = t("sinConexion");
    el.classList.add("visible");
  });
}

// ---------- arranque ----------
async function arrancar() {
  // 1. datos de sitios
  try {
    const res = await getSitios();
    estado.sitios = res.sitios;
  } catch (e) {
    document.getElementById("carga").innerHTML =
      `<div style="max-width:420px;text-align:center;padding:20px">
         <b style="font-size:16px;color:#F4C430">No se pudieron cargar los datos</b>
         <p style="font-size:12px;color:rgba(255,255,255,.6);margin-top:8px;line-height:1.6">
           Sirve la carpeta por HTTP: <code style="color:#E9D8A6">cd arenai/frontend &amp;&amp; python3 -m http.server 5173</code>
           y abre <code style="color:#E9D8A6">http://localhost:5173</code>.
           No abras el archivo con doble clic (file://).
         </p>
       </div>`;
    return;
  }

  // 2. mapa + datos de capas
  await cargarDatosMapa();
  iniciarMapa();

  // 3. interfaz
  conectarEventos();
  conectarOverlayItin();
  conectarPrediccion();
  pintarChipsCategorias();
  pintarSugerencias();
  pintarCategoriasItinerario();
  pintarHorasInicio();
  iniciarVoz();
  aplicarIdioma();
  aplicarAccesible();
  pintarBarra();
  pintarChipEventos();
  await cargarRutasGastronomicas();
  await cargarEventosYCierres();
  pintarBadgeModelo();

  // 4. primera prediccion
  await recargarPrediccion();
  await pintarKpis();

  document.getElementById("carga").style.display = "none";
  mostrarToast("ArenAI listo. Todos los datos son simulados.");
}

arrancar().catch((e) => {
  const msg = (e && e.stack) ? e.stack : String(e);
  console.error("[arranque]", e);
  const el = document.getElementById("carga");
  if (el) el.insertAdjacentHTML("beforeend", `<pre style="max-width:90vw;color:#16161A;font-size:11px;white-space:pre-wrap">${msg}</pre>`);
});
