// Angebote aller Märkte je Artikel von den öffentlichen Suchseiten von kaufDA (Region Pforzheim, ersatzweise bundesweit).
// robots.txt erlaubt diese Seiten bei 2 s Abstand; jede Seite wird höchstens einmal pro Tag geladen (Tabelle offer_cache).
import { norm, original } from "./treffer.js";
export const REGION = "Pforzheim";
const UA = { "Accept-Language": "de-DE", "User-Agent": "ZuhauseApp/1.7 (private Haushalts-App)" };
export const MAERKTE = { "EDEKA": "Edeka", "E center": "Edeka", "Lidl": "Lidl", "Netto Marken-Discount": "Netto", "ALDI SÜD": "Aldi Süd", "Kaufland": "Kaufland", "REWE": "Rewe", "dm-drogerie markt": "dm", "ROSSMANN": "Rossmann", "Rossmann": "Rossmann" };
const HAENDLER = { "Lidl": "Lidl", "REWE": "REWE", "Netto Marken-Discount": "Netto-Marken-Discount", "Rossmann": "Rossmann" };
const SLUG = { redbull: "Red-Bull", mozzi: "Mozzarella", mozarella: "Mozzarella", borata: "Burrata", burata: "Burrata", hack: "Hackfleisch", karotte: "Moehren", karotten: "Moehren", mohre: "Moehren", mohren: "Moehren", klopapier: "Toilettenpapier", wasser: "Mineralwasser", sprudel: "Mineralwasser", spulmaschinentabs: "Spuelmaschinentabs", spultabs: "Spuelmaschinentabs", apfel: "Aepfel", banane: "Bananen", tomate: "Tomaten", brokkoli: "Broccoli", zewa: "Kuechenrolle", ei: "Eier", kartoffel: "Kartoffeln", nudel: "Nudeln", joghurt: "Joghurt" };
const WEG = new Set("light zero natur gerieben geriebener frisch frische frisches frischer bio gross grosse klein kleine fettarm fettarme laktosefrei vegan rot rote gelb gelbe grun grune gemischt pack packung packungen flasche flaschen dose dosen beutel glas kiste kasten stuck kg g ml l liter x und oder mit fur der die das ein eine".split(" "));
const slug = (s) => s.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ß/g, "ss").normalize("NFD").replace(/[^A-Za-z0-9-]/g, "").replace(/^./, (c) => c.toUpperCase());

// Mögliche Seitennamen eines Artikels, beste zuerst
export function seiten(name) {
  const w = original(String(name)).split(/[\s,/()]+/).filter((x) => x && !/^\d/.test(x) && !WEG.has(norm(x)));
  if (!w.length) return [];
  const eins = (x) => SLUG[norm(x).replace(/-/g, "")] ?? slug(x);
  const out = w.length === 1 ? [eins(w[0])] : [SLUG[norm(w.join(""))] ?? slug(w[0] + w.slice(1).map((x) => x.toLowerCase()).join("")), w.map(slug).join("-"), eins(w[w.length - 1])];
  return [...new Set(out)].filter((x) => x.length > 1).slice(0, 3);
}
const tag = (iso) => iso ? new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }) : null;
export function parseKaufda(html) {
  const j = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  const pi = j ? JSON.parse(j).props?.pageProps?.pageInformation : null;
  const main = pi?.offers?.main; if (!main) return null;
  return { total: main.totalItems ?? 0, prospekte: [...new Set((pi.brochures?.keyword ?? []).map((b) => b.publisher?.name ?? b.publisherName))], offers: (main.items ?? []).map(kurz).filter(Boolean) };
}
export function kurz(o) {
  const s = MAERKTE[o.publisherName], p = o.prices ?? {}; if (!s || !(p.mainPrice > 0)) return null;
  const bed = (p.conditions ?? []).map((c) => (c.loyaltyProgram?.isCard ? "Karte " : "") + (c.other ?? "")).join(" ");
  const marke = typeof o.brand === "string" ? o.brand : o.brand?.name ?? "";
  return { s, m: marke, t: String(o.title ?? "").replace(/\s+/g, " ").trim(), d: String(o.description ?? "").replace(/\s+/g, " ").trim().slice(0, 140), k: o.categories ?? [], kp: [...new Set((o.categoryPaths ?? []).flatMap((c) => c.map((x) => x.name)))],
    p: p.mainPrice, o: p.secondaryPrice > p.mainPrice ? p.secondaryPrice : null, f: tag(o.validFrom), b: tag(o.validUntil), x: /app|karte|coupon|xtra|payback/i.test(bed) ? "evtl. nur mit App/Kundenkarte" : null };
}
export async function ladeSeite(pfad) {
  const r = await fetch("https://www.kaufda.de/" + pfad, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (r.status === 404) { await r.body?.cancel(); return { leer: true }; }
  if (!r.ok) throw new Error("kaufDA HTTP " + r.status);
  return parseKaufda(await r.text()) ?? { leer: true };
}
// lade(pfad): liefert die Seite aus dem Zwischenspeicher oder dem Netz
export async function sucheArtikel(name, lade) {
  for (const s of seiten(name)) for (const pfad of [`${REGION}/Angebote/${s}`, `Angebote/${s}`]) {
    const a = await lade(pfad); if (a.leer || !(a.offers.length || a.prospekte?.length)) continue;
    const offers = a.offers.map((o) => ({ ...o, l: "https://www.kaufda.de/" + pfad }));
    // Seite zeigt nur die ersten Treffer: fehlende Märkte einzeln nachladen
    if (a.total > a.offers.length) for (const [h, hs] of Object.entries(HAENDLER)) if (a.prospekte.includes(h) && !offers.some((o) => o.s === MAERKTE[h])) {
      const b = await lade(`${hs}/Sortiment/${s}`); if (!b.leer) offers.push(...b.offers.map((o) => ({ ...o, l: `https://www.kaufda.de/${hs}/Sortiment/${s}` })));
    }
    return offers;
  }
  return [];
}
