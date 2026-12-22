// Liest die öffentlichen Angebotsseiten von Kaufland und Aldi Süd (robots.txt erlaubt den Abruf).
const UA = { "Accept-Language": "de-DE", "User-Agent": "ZuhauseApp/1.5 (private Haushalts-App)" };
const get = async (u) => {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
  return await r.text();
};
const clean = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&#x2028;|\u2028/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const num = (s) => { const m = String(s ?? "").match(/\d+(?:[.,]\d{1,2})?/); return m ? Number(m[0].replace(",", ".")) : null; };

export function parseKaufland(html) {
  const at = html.indexOf('"offerData"'); if (at < 0) throw new Error("Kaufland: Aufbau geändert");
  const from = html.indexOf("{", at); let depth = 0, inStr = false, end = -1;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) { end = i + 1; break; }
  }
  const out = new Map();
  for (const cy of JSON.parse(html.slice(from, end)).cycles) for (const cat of cy.categories) for (const o of cat.offers) {
    const price = num(o.formattedPrice ?? o.price); if (!price) continue;
    out.set(o.offerId, { s: "Kaufland", t: clean(`${o.title ?? ""} ${o.subtitle ?? ""}`), u: clean(o.unit), p: price, o: num(o.formattedOldPrice), c: clean(cat.displayName), f: o.salesFrom ?? o.dateFrom, b: o.salesTo ?? o.dateTo });
  }
  return [...out.values()];
}
// Abschnitt „Wochenangebote Mo., 21.12. – Do., 24.12.“ der Übersichtsseite (Obst, Gemüse, Frisches)
export function parseAldiWoche(html, heute) {
  const m = html.match(/Wochenangebote[^<]{0,12}?(\d\d)\.(\d\d)\.[^<]{0,12}?(\d\d)\.(\d\d)\./); if (!m) return [];
  const rest = html.slice(m.index); const ende = rest.search(/>\s*Angebote ab /);
  const datum = (t, mo) => { const j = Number(heute.slice(0, 4)), hm = Number(heute.slice(5, 7)); return `${Number(mo) - hm > 6 ? j - 1 : hm - Number(mo) > 6 ? j + 1 : j}-${mo}-${t}`; };
  return parseAldi(ende > 0 ? rest.slice(0, ende) : rest, datum(m[1], m[2])).map((o) => ({ ...o, b: datum(m[3], m[4]) }));
}
export function parseAldi(html, date) {
  return html.split('data-test="product-tile"').slice(1).map((x) => {
    const link = x.match(/href="(\/produkt\/[^"]+)"/)?.[1];
    const reg = x.match(/<span class="base-price__regular">(.*?)<\/span>/s)?.[1];
    const was = x.match(/base-price__was-price"><del[^>]*>(.*?)<\/del>/s)?.[1];
    return { s: "Aldi Süd", t: clean(x.match(/title="([^"]*)"/)?.[1]), u: "", p: num(clean(reg)), o: num(clean(was)), c: "", f: date, b: null, l: link ? "https://www.aldi-sued.de" + link : null };
  }).filter((o) => o.t && o.p);
}
export async function ladeKatalog(heute) {
  const offers = [], fehler = [];
  await Promise.all([
    (async () => { try { offers.push(...parseKaufland(await get("https://filiale.kaufland.de/angebote/uebersicht.html"))); } catch (e) { fehler.push("Kaufland"); console.error(String(e)); } })(),
    (async () => {
      try {
        const start = await get("https://www.aldi-sued.de/angebote");
        const grenze = new Date(Date.parse(heute) - 6 * 864e5).toISOString().slice(0, 10);
        const tage = [...new Set([...start.matchAll(/\/angebote\/(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]))].filter((d) => d <= heute && d >= grenze);
        const seen = new Set(); let n = 0;
        for (const o of parseAldiWoche(start, heute)) if (!seen.has(o.t + o.p)) { seen.add(o.t + o.p); offers.push(o); n++; }
        for (const d of tage) {
          const eins = await get(`https://www.aldi-sued.de/angebote/${d}`);
          const last = Math.min(10, Math.max(1, ...[...eins.matchAll(/page=(\d+)/g)].map((m) => Number(m[1]))));
          for (let p = 1; p <= last; p++) for (const o of parseAldi(p === 1 ? eins : await get(`https://www.aldi-sued.de/angebote/${d}?page=${p}`), d)) if (!seen.has(o.t + o.p)) { seen.add(o.t + o.p); offers.push(o); n++; }
        }
        if (!n) fehler.push("Aldi Süd");
      } catch (e) { fehler.push("Aldi Süd"); console.error(String(e)); }
    })(),
  ]);
  return { datum: heute, offers, fehler };
}
