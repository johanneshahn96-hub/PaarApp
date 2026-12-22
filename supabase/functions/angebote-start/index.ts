// Edge Function "angebote-start": startet die KI-Angebotssuche sofort (Knopf in der App).
// Login und Haushalt prüft die Datenbankfunktion start_offer_search().
// Der Zugangsschlüssel liegt als Secret ROUTINE_FIRE_TOKEN in Supabase, nie im Code.
const FIRE_URL = "https://api.anthropic.com/v1/claude_code/routines/trig_01EfjGYxTNwCUHYdsujYcUMV/fire";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  const base = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey) return json({ error: "Nicht angemeldet" }, 401);
  const h = { Authorization: auth, apikey, "Content-Type": "application/json" };
  const u = await fetch(`${base}/auth/v1/user`, { headers: h });
  if (!u.ok) return json({ error: "Nicht angemeldet" }, 401);

  const token = Deno.env.get("ROUTINE_FIRE_TOKEN")?.trim();
  if (!token) return json({ started: false, reason: "not_configured" });

  const m = await fetch(`${base}/rest/v1/rpc/start_offer_search`, { method: "POST", headers: h, body: "{}" });
  if (!m.ok) return json({ started: false, reason: "db" }, 500);
  const ids: string[] = await m.json();
  if (!ids.length) return json({ started: true, already: true });

  let status = 0;
  try {
    const r = await fetch(FIRE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    status = r.status;
    if (r.ok) return json({ started: true });
    console.error("fire fehlgeschlagen", status, (await r.text()).slice(0, 300));
  } catch (e) { console.error("fire nicht erreichbar", String(e)); }
  // Markierung zurücknehmen, damit ein neuer Versuch möglich ist
  await fetch(`${base}/rest/v1/offer_requests?id=in.(${ids.join(",")})`, { method: "PATCH", headers: h, body: JSON.stringify({ fired_at: null }) });
  return json({ started: false, reason: status === 429 ? "limit" : status === 401 ? "token" : "fire" });
});
