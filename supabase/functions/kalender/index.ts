// Edge Function "kalender": liefert die Termine des geteilten iCloud-Kalenders
// als JSON – nur für angemeldete Mitglieder eines Haushalts.
// Der geheime Kalender-Link liegt als Secret SHARED_CAL_URL auf dem Server.
import ICAL from "npm:ical.js@2";
import { expandIcs } from "./expand.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

let cache: { at: number; url: string; text: string } | null = null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const base = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return json({ error: "Nicht angemeldet" }, 401);

  // 1) Angemeldet?
  const u = await fetch(`${base}/auth/v1/user`, { headers: { Authorization: auth, apikey } });
  if (!u.ok) return json({ error: "Nicht angemeldet" }, 401);
  // 2) Mitglied eines Haushalts? (RLS sorgt dafür, dass nur eigene Zeilen sichtbar sind)
  const m = await fetch(`${base}/rest/v1/household_members?select=user_id&limit=1`, { headers: { Authorization: auth, apikey } });
  const rows = m.ok ? await m.json() : [];
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: "Kein Haushalt" }, 403);

  // Link: zuerst Secret, sonst aus der geschützten Tabelle app_config (nur für Mitglieder)
  let url = Deno.env.get("SHARED_CAL_URL") ?? "";
  if (!url) {
    const c = await fetch(`${base}/rest/v1/rpc/get_shared_cal_url`, { method: "POST", headers: { Authorization: auth, apikey, "Content-Type": "application/json" }, body: "{}" });
    if (c.ok) url = (await c.json()) ?? "";
  }
  if (!url) return json({ configured: false, events: [] });

  try {
    if (!cache || cache.url !== url || Date.now() - cache.at > 5 * 60 * 1000) {
      const r = await fetch(url.trim().replace(/^webcal:/i, "https:"));
      if (!r.ok) return json({ configured: true, error: `Kalender nicht erreichbar (${r.status})`, events: [] }, 502);
      cache = { at: Date.now(), url, text: await r.text() };
    }
    const days = Math.min(Number(new URL(req.url).searchParams.get("days") ?? 30) || 30, 120);
    const from = new Date(); from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(from.getTime() + (days + 1) * 86400000);
    return json({ configured: true, events: expandIcs(ICAL, cache.text, from, to) });
  } catch (e) {
    return json({ configured: true, error: "Kalender konnte nicht gelesen werden", events: [] }, 500);
  }
});
