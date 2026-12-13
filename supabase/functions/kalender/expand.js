// Wandelt einen iCal-Text in eine Liste von Terminen im Zeitraum [from, to) um.
// Wiederkehrende Termine (RRULE) und Ausnahmen werden aufgelöst.
export function expandIcs(ICAL, text, from, to) {
  const comp = new ICAL.Component(ICAL.parse(text));
  for (const tz of comp.getAllSubcomponents("vtimezone")) {
    try { ICAL.TimezoneService.register(tz); } catch (_) { /* schon registriert */ }
  }
  const masters = new Map(); const exceptions = [];
  for (const v of comp.getAllSubcomponents("vevent")) {
    const ev = new ICAL.Event(v);
    if (ev.isRecurrenceException()) exceptions.push(ev); else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) { const m = masters.get(ex.uid); if (m) m.relateException(ex); }
  const rangeStart = ICAL.Time.fromJSDate(from, true), rangeEnd = ICAL.Time.fromJSDate(to, true);
  const out = [];
  const push = (summary, location, start, end) => {
    const allDay = start.isDate;
    const s = allDay ? start.toString().slice(0, 10) : start.toJSDate().toISOString();
    const e = end ? (allDay ? end.toString().slice(0, 10) : end.toJSDate().toISOString()) : null;
    out.push({ title: summary || "(ohne Titel)", location: location || null, start: s, end: e, allDay });
  };
  const overlaps = (start, end) => {
    const e = end || start;
    return start.compare(rangeEnd) < 0 && e.compare(rangeStart) > 0 || (start.compare(rangeStart) >= 0 && start.compare(rangeEnd) < 0);
  };
  for (const ev of masters.values()) {
    if (ev.isRecurring()) {
      const it = ev.iterator(); let next; let guard = 0;
      while ((next = it.next()) && guard++ < 20000) {
        if (next.compare(rangeEnd) >= 0) break;
        const d = ev.getOccurrenceDetails(next);
        if (overlaps(d.startDate, d.endDate)) push(d.item.summary, d.item.location, d.startDate, d.endDate);
      }
    } else if (ev.startDate && overlaps(ev.startDate, ev.endDate)) {
      push(ev.summary, ev.location, ev.startDate, ev.endDate);
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  return out;
}
