// Edge Function "abfall": öffentlicher Kalender-Feed (ICS) der Abfuhrtermine eines Haushalts.
// Abo-Adresse: webcal://<projekt>.supabase.co/functions/v1/abfall?h=<haushalt-id>
// Enthält automatisch eine Erinnerung 30 Tage vor dem letzten hinterlegten Termin.
import postgres from "npm:postgres@3";

const EMOJI: Record<string, string> = { "Gelber Sack/Gelbe Tonne": "🟡", "Schadstoffsammlung": "☣️", "Schrott": "🔩" };
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
const fold = (line: string) => { // RFC 5545: max. 75 Bytes pro Zeile
  const out: string[] = []; let cur = ""; let bytes = 0;
  for (const ch of line) { const b = new TextEncoder().encode(ch).length; if (bytes + b > 74) { out.push(cur); cur = " "; bytes = 1; } cur += ch; bytes += b; }
  out.push(cur); return out.join("\r\n");
};

let sql: ReturnType<typeof postgres> | null = null;

Deno.serve(async (req) => {
  const h = new URL(req.url).searchParams.get("h") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(h)) return new Response("Haushalt fehlt", { status: 400 });

  let rows: { uid: string; event_date: string | Date; title: string; description: string | null }[] = [];
  const dbUrl = Deno.env.get("SUPABASE_DB_URL");
  if (dbUrl) {
    sql ??= postgres(dbUrl, { prepare: false, max: 1 });
    rows = await sql`select * from public.get_waste_feed(${h}::uuid)`;
  } else {
    const key = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/get_waste_feed`, {
      method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_household: h }),
    });
    rows = r.ok ? await r.json() : [];
  }

  const now = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const L: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zuhause PaarApp//Abfall//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Müllabfuhr", "X-WR-TIMEZONE:Europe/Berlin", "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H"];
  for (const r of rows) {
    const d = new Date(r.event_date); const e = new Date(d.getTime() + 86400000);
    L.push("BEGIN:VEVENT", `UID:${r.uid}@zuhause-paarapp`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(e)}`,
      `SUMMARY:${esc(`${EMOJI[r.title] ?? "🗑️"} ${r.title}`)}`, `DESCRIPTION:${esc(r.description ?? "")}`, "TRANSP:TRANSPARENT",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc("Morgen: " + r.title)}`, "TRIGGER:-PT6H", "END:VALARM", "END:VEVENT");
  }
  if (rows.length) { // Hinweis 30 Tage vor dem letzten Termin
    const last = new Date(rows[rows.length - 1].event_date); const warn = new Date(last.getTime() - 30 * 86400000);
    L.push("BEGIN:VEVENT", `UID:ablauf-${ymd(last)}@zuhause-paarapp`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${ymd(warn)}`, `DTEND;VALUE=DATE:${ymd(new Date(warn.getTime() + 86400000))}`,
      `SUMMARY:${esc("⚠️ Abfallkalender läuft aus – neue Termine einspielen")}`,
      `DESCRIPTION:${esc("Neue Termine auf awg-info.de als ICS herunterladen und in der Zuhause-App unter ⚙️ → Abfallkalender aktualisieren hochladen.")}`,
      "TRANSP:TRANSPARENT", "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc("Abfallkalender läuft aus")}`, "TRIGGER:PT9H", "END:VALARM", "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return new Response(L.map(fold).join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  });
});
