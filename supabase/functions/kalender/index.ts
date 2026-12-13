// Edge Function "kalender": liefert die Termine der geteilten iCloud-Kalender
// als JSON – nur für angemeldete Mitglieder eines Haushalts.
// Die geheimen Kalender-Links liegen in der geschützten Tabelle app_config.
import ICAL from "npm:ical.js@2";
import { expandIcs } from "./expand.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const cache = new Map<string, { at: number; text: string }>();

async function getIcs(url: string): Promise<string> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.text;
  const r = await fetch(url.trim().replace(/^webcal:/i, "https:"));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const text = await r.text();
  cache.set(url, { at: Date.now(), text });
  return text;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const base = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return json({ error: "Nicht angemeldet" }, 401);
  const h = { Authorization: auth, apikey };

  const u = await fetch(`${base}/auth/v1/user`, { headers: h });
  if (!u.ok) return json({ error: "Nicht angemeldet" }, 401);
  const m = await fetch(`${base}/rest/v1/household_members?select=user_id&limit=1`, { headers: h });
  const rows = m.ok ? await m.json() : [];
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: "Kein Haushalt" }, 403);

  const c = await fetch(`${base}/rest/v1/rpc/get_shared_cal_urls`, { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: "{}" });
  const urls: string[] = c.ok ? (await c.json()) ?? [] : [];
  if (!urls.length) return json({ configured: false, events: [] });

  const days = Math.min(Number(new URL(req.url).searchParams.get("days") ?? 30) || 30, 120);
  const from = new Date(); from.setUTCHours(0, 0, 0, 0); from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(from.getTime() + (days + 1) * 86400000);

  const events: unknown[] = []; const errors: string[] = [];
  await Promise.all(urls.map(async (url) => {
    try {
      const text = await getIcs(url);
      const name = (text.match(/^X-WR-CALNAME:(.*)$/m)?.[1] ?? "").trim() || null;
      for (const e of expandIcs(ICAL, text, from, to)) events.push({ ...e, calendar: name });
    } catch (e) { errors.push(String(e)); }
  }));
  (events as { start: string }[]).sort((a, b) => a.start.localeCompare(b.start));
  return json({ configured: true, calendars: urls.length, events, error: errors.length && !events.length ? "Kalender nicht erreichbar" : undefined });
});
