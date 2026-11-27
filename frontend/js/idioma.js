// ArenAI · idioma del mensaje y del microfono (no cambia la UI)

export const IDIOMAS_MIC = [
  { value: "es-CO", code: "es", label: "Español" },
  { value: "en-US", code: "en", label: "English" },
  { value: "pt-BR", code: "pt", label: "Portugu\u00eas" },
  { value: "fr-FR", code: "fr", label: "Fran\u00e7ais" }
];

const BCP47 = { es: "es-CO", en: "en-US", pt: "pt-BR", fr: "fr-FR" };

const PT = ["voc\u00ea", "voce", "n\u00e3o", "nao", "obrigado", "obrigada", "praia", "onde fica", "hoje", "roteiro"];
const FR = ["bonjour", "merci", "s'il", "je voudrais", "o\u00f9", "comment", "plage", "aujourd'hui", "itinéraire"];
const EN = ["the", "where", "what", "which", "when", "how", "beach", "food", "please", "today", "visit", "show me", "i want", "can you"];
const ES = ["dónde", "donde", "qué", "como", "cómo", "cuándo", "cuando", "quiero", "playa", "comer", "itinerario", "ruta", "gracias", "hoy", "sitio", "malecón", "malecon"];

export function normalizarIdioma(codigo, fallback = "es") {
  const c = String(codigo || "").trim().toLowerCase().replace("_", "-");
  if (!c) return fallback;
  if (c.startsWith("pt")) return "pt";
  if (c.startsWith("fr")) return "fr";
  if (c.startsWith("en")) return "en";
  if (c.startsWith("es")) return "es";
  if (/^[a-z]{2}(?:-[a-z]{2})?$/.test(c)) return c.slice(0, 2);
  return fallback;
}

export function bcp47(codigo) {
  const c = normalizarIdioma(codigo);
  return BCP47[c] || "es-CO";
}

export function detectarIdioma(texto, fallback = "es") {
  const t = String(texto || "").toLowerCase();
  if (!t.trim()) return fallback;
  if (t.includes("\u00e7") || t.includes("\u00e3o") || t.includes("\u00f5es")) return "pt";
  if (t.includes("ñ") || t.includes("¿") || t.includes("¡")) return "es";
  const scores = {
    pt: PT.filter((w) => t.includes(w)).length,
    fr: FR.filter((w) => t.includes(w)).length,
    en: EN.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(t)).length,
    es: ES.filter((w) => t.includes(w)).length
  };
  let mejor = fallback;
  let n = 0;
  for (const [k, v] of Object.entries(scores)) {
    if (v > n) { n = v; mejor = k; }
  }
  return n === 0 ? fallback : mejor;
}
