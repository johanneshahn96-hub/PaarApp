// Edge Function "angebote-start": Sofortsuche für die Einkaufsliste (Knopf in der App).
// Durchsucht alle Märkte (Edeka, Lidl, Netto, Aldi Süd, Kaufland, Rewe, dm, Rossmann) über kaufDA,
// dazu die vollständigen Prospekte von Kaufland und Aldi Süd. Ohne KI; jede Seite höchstens einmal pro Tag.
// Lange Listen laufen in Etappen: Antwort fertig=false → die App ruft erneut auf.
import { ladeKatalog } from "./katalog.js";
import { besteJeMarkt, findeTreffer } from "./treffer.js";
import { ladeSeite, sucheArtikel } from "./kaufda.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const base = Deno.env.get("SUPABASE_URL")!;
const KEY = "angebote_katalog_v2";

const dienst = () => { const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; return { apikey: sk, Authorization: `Bearer ${sk}`, "Content-Type": "application/json" }; };
const berlin = (d: string | Date) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
const BUDGET = 30000, ABSTAND = 2000; // höflicher Abstand zwischen zwei Seitenaufrufen
class Pause extends Error {}

// Lädt kaufDA-Seiten aus dem Tages-Zwischenspeicher oder mit Abstand aus dem Netz
function lader(heute: string, start: number) {
  let zuletzt = Date.now();
  return async (pfad: string) => {
    const c = await fetch(`${base}/rest/v1/offer_cache?q=eq.${encodeURIComponent(pfad)}&zip=eq.kaufda&select=data,fetched_at`, { headers: dienst() });
    const alt = c.ok ? (await c.json())[0] : null;
    if (alt && berlin(alt.fetched_at) === heute) return alt.data;
    if (Date.now() - start > BUDGET) throw new Pause();
    await new Promise((r) => setTimeout(r, Math.max(0, ABSTAND - (Date.now() - zuletzt))));
    zuletzt = Date.now();
    const data = await ladeSeite(pfad);
    await fetch(`${base}/rest/v1/offer_cache?on_conflict=q,zip`, { method: "POST", headers: { ...dienst(), Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ q: pfad, zip: "kaufda", data, fetched_at: new Date().toISOString() }) });
    return data;
  };
}

async function katalog(heute: string) {
  const h = dienst();
  const c = await fetch(`${base}/rest/v1/service_cache?key=eq.${KEY}&select=value`, { headers: h });
  const alt = c.ok ? (await c.json())[0]?.value : null;
  if (alt) { const k = JSON.parse(alt); if (k.datum === heute && !k.fehler.length) return k; }
  const k = await ladeKatalog(heute);
  if (k.offers.length) {
    const w = await fetch(`${base}/rest/v1/service_cache?on_conflict=key`, { method: "POST", headers: { ...h, Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ key: KEY, value: JSON.stringify(k), updated_at: new Date().toISOString() }) });
    if (!w.ok) console.error("Cache", w.status);
  }
  return k;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  const auth = req.headers.get("Authorization") ?? "", apikey = req.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return json({ error: "Nicht angemeldet" }, 401);
  const h = { Authorization: auth, apikey, "Content-Type": "application/json" };
  const u = await fetch(`${base}/auth/v1/user`, { headers: h });
  if (!u.ok) return json({ error: "Nicht angemeldet" }, 401);
  const rest = async (pfad: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}/rest/v1/${pfad}`, { ...init, headers: { ...h, ...(init.headers ?? {}) } });
    if (!r.ok) throw new Error(`${pfad.split("?")[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.status === 204 || r.status === 201 && !(init.headers as Record<string, string>)?.Prefer ? null : await r.json();
  };
  const start = Date.now();
  try {
    // Alle Zugriffe laufen mit dem Login des Nutzers, RLS begrenzt sie auf den eigenen Haushalt
    const uid = (await u.json()).id;
    const m = await rest(`household_members?select=household_id&user_id=eq.${uid}&limit=1`);
    const hid = m[0]?.household_id; if (!hid) return json({ error: "Kein Haushalt" }, 403);
    const items = await rest(`shopping_items?select=id,name,category&household_id=eq.${hid}&done=is.false&order=created_at`);
    if (!items.length) return json({ ok: false, message: "Die Einkaufsliste ist leer" });

    const heute = berlin(new Date());
    const k = await katalog(heute);
    const lade = lader(heute, start); const treffer: any[] = []; let nr = 0, quelle = true;
    for (const item of items) {
      let offers: any[] = [];
      if (quelle) try { offers = await sucheArtikel(item.name, lade); } catch (e) {
        if (e instanceof Pause) return json({ ok: true, fertig: false, geschafft: nr, von: items.length });
        quelle = false; console.error(String(e));
      }
      treffer.push(...besteJeMarkt(findeTreffer([item], { offers: [...k.offers, ...offers] }, heute, 60))); nr++;
    }
    if (!quelle && !k.offers.length) return json({ ok: false, message: "Angebote gerade nicht erreichbar – bitte später nochmal" });

    const neu = treffer.map(({ item, o }: any) => ({
      shopping_item_id: item.id, store: o.s, product: [[o.m, o.t].filter(Boolean).join(" "), o.u || o.d].filter(Boolean).join(", ").slice(0, 200), price: o.p, old_price: o.o && o.o > o.p ? o.o : null,
      valid_until: o.b, url: o.l ?? "https://filiale.kaufland.de/angebote/uebersicht.html",
      note: o.x ?? (/card xtra/i.test(o.c ?? "") ? "evtl. nur mit Kaufland Card XTRA" : /kaufda\.de\/Angebote/.test(o.l ?? "") && /Edeka|Rewe|Netto/.test(o.s) ? "Preis kann regional abweichen" : null),
    }));
    // Noch gültige Treffer der letzten KI-Suche (morgens) ergänzen
    const last = await rest(`offer_requests?select=id&household_id=eq.${hid}&scope=eq.shopping&status=eq.done&mode=eq.ki&order=requested_at.desc&limit=1`);
    const offen = new Set(items.map((i: { id: string }) => i.id));
    const alt = last.length ? (await rest(`offers?select=shopping_item_id,store,product,price,old_price,valid_until,url,note&request_id=eq.${last[0].id}`))
      .filter((o: any) => offen.has(o.shopping_item_id) && !neu.some((n: any) => n.shopping_item_id === o.shopping_item_id && n.store === o.store) && o.valid_until && o.valid_until >= heute) : [];

    const rid = crypto.randomUUID();
    const alle = [...neu, ...alt];
    const n = new Set(alle.map((o: any) => o.shopping_item_id)).size;
    const message = `${alle.length} ${alle.length === 1 ? "Angebot" : "Angebote"} für ${n} von ${items.length} Artikeln${quelle ? "" : " (nur Kaufland + Aldi Süd, andere Märkte gerade nicht erreichbar)"}`;
    await rest("offer_requests", { method: "POST", body: JSON.stringify({ id: rid, household_id: hid, scope: "shopping", status: "pending", mode: "sofort" }) });
    if (alle.length) await rest("offers", { method: "POST", body: JSON.stringify(alle.map((o: any) => ({ ...o, household_id: hid, request_id: rid }))) });
    await rest(`offer_requests?id=eq.${rid}`, { method: "PATCH", body: JSON.stringify({ status: "done", done_at: new Date().toISOString(), message }) });
    return json({ ok: true, fertig: true, message });
  } catch (e) { console.error(String(e)); return json({ ok: false, message: "Suche fehlgeschlagen – bitte nochmal tippen" }, 500); }
});
