// Ordnet Einkaufsartikel den Prospekt-Angeboten zu. Grundsatz: lieber kein Treffer als ein falscher.
export const norm = (s) => String(s ?? "").toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const SOFT = new Set("frisch frische frischer frisches natur bio gross grosse grosser klein kleine packung pack packungen flasche flaschen dose dosen beutel glas becher stuck kiste kasten kg g ml l liter x und oder der die das ein eine etwas fur".split(" "));
// Schreibweisen des Haushalts → Begriffe im Prospekt
const SYN = {
  mozzi: ["mozzarella"], mozarella: ["mozzarella"], borata: ["burrata"], burata: ["burrata"], karotte: ["karotte", "mohre"], mohre: ["mohre", "karotte"],
  hack: ["hackfleisch"], hackfleisch: ["hackfleisch"], klopapier: ["toilettenpapier"], sprudel: ["mineralwasser"], wasser: ["mineralwasser"], cola: ["cola", "cocacola"],
  spulmaschinentab: ["geschirrreinigertab", "spulmaschinentab", "geschirrspultab", "spultab"], spultab: ["geschirrreinigertab", "spulmaschinentab", "geschirrspultab", "spultab"],
  zewa: ["kuchenrolle", "kuchentuch"], semmel: ["brotchen", "semmel"], brotchen: ["brotchen", "semmel"], kase: ["kase"], pommes: ["pommes"],
};
// Wörter, die zwar auf den Begriff enden, aber etwas anderes sind
const NICHT = {
  milch: ["buttermilch", "kokosmilch", "scheuermilch", "folgemilch", "kondensmilch", "sonnenmilch", "anfangsmilch", "reinigungsmilch", "mandelmilch", "kaffeemilch", "mullermilch", "erdbeermilch", "bananenmilch", "schokomilch", "alpenmilch", "kakaomilch"], apfel: ["granatapfel"], kartoffel: ["susskartoffel"],
  butter: ["erdnussbutter", "krauterbutter", "kauterbutter", "truffelbutter", "knoblauchbutter", "kakaobutter", "bodybutter", "sheabutter"], kase: ["leberkase"], cola: ["happycola"], bohne: ["kaffeebohne"], nudel: ["schupfnudel"], eis: ["reis"],
  reis: ["milchreis"], ei: ["brei", "wachtelei"], birne: ["gluhbirne"], salz: ["badesalz", "spulsalz", "regeneriersalz"], wein: ["schwein"],
  salat: ["fleischsalat", "thunfischsalat", "kartoffelsalat", "nudelsalat", "heringssalat", "krautsalat", "eiersalat"], gurke: ["gewurzgurke", "essiggurke"],
};
// Titel, die beim jeweiligen Artikel ausscheiden
const NICHT_TITEL = { tomate: /getrocknet|passiert|gehackt|geschalt|stuckig|polpa|mark\b|ketchup|sauce|suppe|gnocchi|pesto/, butter: /rama|krauter|truffel|keks|toast/, milch: /geschmack|kakao|schoko/,
  mozzarella: /stick|stange|snack|nugget|tolle rolle|back/, mozzi: /stick|stange|snack|nugget|tolle rolle|back/, banane: /getreide|brei|chips|getrocknet/, apfel: /saft|mus|strudel|schorle|chips/, cola: /whisk|rum\b|bacardi|havana|jack|vodka|wodka|mixery|bier|fruchtgummi|energy|eis\b/,
  kartoffel: /chips|puree|salat|gratin|ecken|knodel|puffer|snack/, hackfleisch: /sauce|pizza/, hack: /sauce|pizza/, ei: /likor|nudel|salat|schoko/, brot: /mehr pizza|pizza|aufstrich|chips|backmischung/, mohre: /saft|brei/, karotte: /saft|brei/, ananas: /saft|dose|eis\b/, skyr: /drink|riegel/, olivenol: /spray|margarine/, monster: /jam|spiel|lego|truck|puppe|high|wheels/, nudel: /terrine|suppe|snack|salat/,
  lachs: /kasseler|schinken/, salami: /chips|pizza/, hahnchen: /raclette|wurst/, kase: /chips|stangli/, paprika: /chips/, zwiebel: /chips|ringe/ };
const ZUSATZ = new Set(["light", "zero", "gerieben", "geriebener", "laktosefrei", "fettarm", "fettarme", "gemischt"]);
const KEIN_HAUSHALT = /harry potter|heimwerker|stylisch|bekleidung|feuerwerk|weihnachtsbaum/i;
const FALSCH = /haribo|fruchtgummi|shampoo|duschgel|duftkerze|seife|spielzeug|pflanze im|tiernahrung|katzen|hunde(?!rt)/;
const stem = (w) => w.length <= 3 ? w : w.replace(/(eier)$/, "ei").replace(/(?<=.{4})(en|er|n|s|e)$/, "");
const ENDUNG = ["", "e", "n", "en", "s", "er", "ern"];
const passt = (w0, begriff) => {
  const marke = w0.startsWith("="), wort = w0.replace(/=/g, "");
  const b = stem(begriff);
  const nicht = (NICHT[begriff] ?? NICHT[b] ?? []);
  for (const v of new Set([begriff, ...ENDUNG.map((e) => b + e)])) {
    if (wort === v) return true;
    if (!marke && begriff.length >= 4 && v.length >= 4 && wort.endsWith(v) && !nicht.some((n) => stem(wort).endsWith(stem(n)))) return true;
  }
  return false;
};
const schluessel = (w) => SYN[w] ?? SYN[stem(w)] ?? SYN[stem(w) + "e"] ?? [w];
// Getränke ohne Markenangabe meinen immer das Original: „Cola“ → Coca-Cola (Wunsch des Haushalts)
const ORIGINAL = { cola: "Coca-Cola", cocacola: "Coca-Cola", energy: "Red Bull", energydrink: "Red Bull", orangenlimo: "Fanta", orangenlimonade: "Fanta", zitronenlimo: "Sprite", zitronenlimonade: "Sprite" };
export function original(name) {
  const w = norm(name).split(/[^a-z0-9]+/).filter((x) => x && !/^\d/.test(x) && !SOFT.has(x));
  const kern = w.filter((x) => x !== "zero" && x !== "light"), o = ORIGINAL[kern.join("")];
  return o ? [o, ...w.filter((x) => x === "zero" || x === "light")].join(" ") : name;
}
export function suchbegriffe(name) {
  const w = norm(name).replace(/-/g, "").split(/[^a-z0-9]+/).filter((x) => x && !/^\d/.test(x) && !SOFT.has(x));
  if (!w.length) return [];
  const wege = [w.map(schluessel)];
  if (w.length > 1) wege.push([schluessel(w.join(""))]);
  return wege;
}
function titelWoerter(o) {
  if (/^mit /i.test(o.t)) return [];
  // GROSS geschriebene Marken nur als ganzes Wort werten (SALZBURGMILCH ist keine Milch); „Woll- oder“ weglassen
  let t = o.t.replace(/[^\s,]+-(?=\s|$)/g, " ").split(/(\s+|,)/).map((x) => x.length > 2 && /[A-ZÄÖÜ]/.test(x) && x === x.toUpperCase() ? `=${x}` : x).join("");
  if (o.m) t = o.m.split(/\s+/).map((x) => "=" + x).join(" ") + " | " + t;
  t = norm(t).replace(/[-–]/g, "");
  if (o.s === "Aldi Süd") t = t.split(",")[0];
  t = t.split(/ (?:mit|fur|im|in|aus|vom) /)[0];
  return t.split(/[^a-z0-9=]+/).filter((x) => x && x !== "=");
}
const LEBENSMITTEL = new Set(["Obst & Gemüse", "Kühlregal", "Fleisch & Fisch", "Vorrat", "Getränke", "Brot & Backwaren", "Tiefkühl"]);
// Günstigstes passendes Angebot je Markt
export function besteJeMarkt(treffer) {
  const by = new Map();
  for (const t of treffer) { const k = t.item.id + "|" + t.o.s; if (!by.has(k) || t.o.p < by.get(k).o.p) by.set(k, t); }
  return [...by.values()].sort((a, b) => a.o.p - b.o.p);
}
export function findeTreffer(items, katalog, heute, max = 3) {
  const aktiv = katalog.offers.filter((o) => (!o.f || o.f <= heute) && (!o.b || o.b >= heute) && !KEIN_HAUSHALT.test(o.c)).map((o) => ({ ...o, w: titelWoerter(o), dw: norm(o.d).split(/[^a-z0-9]+/), n: norm((o.m ?? "") + " " + o.t) }));
  const out = [];
  for (const roh of items) {
    const i = { ...roh, name: original(roh.name) };
    const wege = suchbegriffe(i.name); if (!wege.length) continue;
    const vegan = /vega/.test(norm(i.name));
    const raus = norm(i.name).split(/[^a-z]+/).map((x) => NICHT_TITEL[x] ?? NICHT_TITEL[stem(x)]).filter((x) => x && !x.test(norm(i.name)));
    const seen = new Set();
    const t = aktiv.filter((o) => (FALSCH.test(norm(i.name)) || !FALSCH.test(o.n)) && !raus.some((x) => x.test(o.n)) && (vegan || !/vega/.test(o.n)) &&
      !(o.kp?.includes("Drogerie") && LEBENSMITTEL.has(i.category)) && !(i.category === "Obst & Gemüse" && o.kp?.length && !o.kp.some((x) => /obst|gemuse|pilz|salat|krauter/.test(norm(x)))) && wege.some((weg) => weg.some((alt) => alt.some((b) => o.w.some((x) => passt(x, b)))) &&
        weg.every((alt) => alt.some((b) => o.w.some((x) => passt(x, b)) || (ZUSATZ.has(b) && o.dw.some((x) => x.startsWith(b.slice(0, 6))))))))
      .sort((a, b) => a.p - b.p).filter((o) => { const k = o.s + o.p + o.w.slice(0, 2).join(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, max);
    for (const o of t) out.push({ item: i, o });
  }
  return out;
}
