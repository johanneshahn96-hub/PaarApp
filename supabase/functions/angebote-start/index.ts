// Edge Function "angebote-start": Sofortsuche für die Einkaufsliste (Knopf in der App).
// Vergleicht die offenen Artikel mit den aktuellen Prospekten von Kaufland und Aldi Süd.
// Ohne KI und ohne Zugangsschlüssel; Prospekte werden höchstens einmal pro Tag geladen.
import { ladeKatalog } from "./katalog.js";
import { findeTreffer } from "./treffer.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const base = Deno.env.get("SUPABASE_URL")!;
const KEY = "angebote_katalog_v2";

async function katalog(heute: string) {
  const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const h = { apikey: sk, Authorization: `Bearer ${sk}`, "Content-Type": "application/json" };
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
  try {
    // Alle Zugriffe laufen mit dem Login des Nutzers, RLS begrenzt sie auf den eigenen Haushalt
    const uid = (await u.json()).id;
    const m = await rest(`household_members?select=household_id&user_id=eq.${uid}&limit=1`);
    const hid = m[0]?.household_id; if (!hid) return json({ error: "Kein Haushalt" }, 403);
    const items = await rest(`shopping_items?select=id,name&household_id=eq.${hid}&done=is.false&order=created_at`);
    if (!items.length) return json({ ok: false, message: "Die Einkaufsliste ist leer" });

    const heute = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
    const k = await katalog(heute);
    if (!k.offers.length) return json({ ok: false, message: "Prospekte gerade nicht erreichbar" });

    // Noch gültige Treffer der letzten Suche bei anderen Märkten behalten (KI-Suche am Morgen)
    const last = await rest(`offer_requests?select=id&household_id=eq.${hid}&scope=eq.shopping&status=eq.done&order=requested_at.desc&limit=1`);
    const neuGeladen = ["Kaufland", "Aldi Süd"].filter((s) => !k.fehler.includes(s));
    const offen = new Set(items.map((i: { id: string }) => i.id));
    const alt = last.length ? (await rest(`offers?select=shopping_item_id,store,product,price,old_price,valid_until,url,note&request_id=eq.${last[0].id}`))
      .filter((o: any) => offen.has(o.shopping_item_id) && !neuGeladen.includes(o.store) && (!o.valid_until || o.valid_until >= heute)) : [];
    const neu = findeTreffer(items, k, heute).map(({ item, o }: any) => ({
      shopping_item_id: item.id, store: o.s, product: [o.t, o.u].filter(Boolean).join(", "), price: o.p, old_price: o.o && o.o > o.p ? o.o : null,
      valid_until: o.b, url: o.l ?? "https://filiale.kaufland.de/angebote/uebersicht.html", note: /card xtra/i.test(o.c) ? "evtl. nur mit Kaufland Card XTRA" : null,
    }));

    const rid = crypto.randomUUID();
    const alle = [...neu, ...alt];
    const n = new Set(alle.map((o: any) => o.shopping_item_id)).size;
    const message = `${alle.length} ${alle.length === 1 ? "Angebot" : "Angebote"} für ${n} von ${items.length} Artikeln (Sofortsuche: ${neuGeladen.join(" + ")})`;
    await rest("offer_requests", { method: "POST", body: JSON.stringify({ id: rid, household_id: hid, scope: "shopping", status: "pending", mode: "sofort" }) });
    if (alle.length) await rest("offers", { method: "POST", body: JSON.stringify(alle.map((o: any) => ({ ...o, household_id: hid, request_id: rid }))) });
    await rest(`offer_requests?id=eq.${rid}`, { method: "PATCH", body: JSON.stringify({ status: "done", done_at: new Date().toISOString(), message }) });
    return json({ ok: true, message });
  } catch (e) { console.error(String(e)); return json({ ok: false, message: "Suche fehlgeschlagen – bitte nochmal tippen" }, 500); }
});
