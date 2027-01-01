let lang = "en";
let CAT = "Duplicate";
const CATS = ["Duplicate", "Duplicado"];
const t = (en, es) => (lang === "es" ? es : en);
async function detectLang(ctx) {
  let code = "";
  try { code = (await ctx.call("app.info"))?.language || ""; } catch { }
  if (!code) try { code = Intl.DateTimeFormat().resolvedOptions().locale; } catch { }
  lang = String(code).toLowerCase().startsWith("es") ? "es" : "en";
}

const STORE_NAMES = { steam: "Steam", epic: "Epic Games", gog: "GOG", nile: "Amazon", itch: "Itchio", battlenet: "Battle.net",
  ea: "EA app", ubisoft: "Ubisoft Connect", rockstar: "Rockstar Games", xbox: "Xbox", zoom: "Zoom Platform" };
const ALL_STORES = Object.keys(STORE_NAMES);
const allStores = (present) => [...new Set([...present, ...ALL_STORES])];
const storeId = (st) => ({ legendary: "epic", amazon: "nile" })[st] || st || "otra";
const STORE_ICONS = { steam: "brand-steam", epic: "brand-epic-games", gog: "brand-gog" };
const label = (st) => {
  st = storeId(String(st).toLowerCase());
  if (st === "otra") return t("Other", "Otra");
  const n = STORE_NAMES[String(st).toLowerCase()] || String(st);
  return n.charAt(0).toUpperCase() + n.slice(1);
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const DEFAULT_OPTS = { preferInstalled: true, stripEditions: false, variants: true };

let cache = null;

const TRIAL_WORDS = [
  "prologue", "prologo", "prólogo", "demo", "free demo", "prologue demo", "teaser", "preview",
  "playtest", "alpha", "beta", "open alpha", "closed alpha", "open beta", "closed beta",
  "technical test", "network test", "stress test", "test server", "test branch",
  "public test", "public test server", "public test realm", "ptr", "pts",
  "experimental", "experimental server", "trial", "free trial", "free weekend",
  "friend's pass", "friend’s pass",
];
const EDITION_RAW = [
  /\s*[:\-–—]\s*[^:\-–—]+ edition$/i,
  / game of the year edition$/i,
  / [^ ]+ edition$/i,
];
const EDITION =
  /(?: (?:game of the year|goty|definitive|complete|enhanced|remastered|remaster|deluxe|ultimate|legendary|premium|special|anniversary|gold|standard|director s cut)(?: edition)?)+$/;
const roman = (n) => "x".repeat(Math.floor(n / 10)) +
  ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix"][n % 10];
const isNumber = (w) => /^\d+$/.test(w) || /^(?=[ivx])x{0,3}(ix|iv|v?i{0,3})$/.test(w);

function norm(title, stripEditions) {
  let t = String(title || "").replace(/[™®©]/g, "").trim();
  if (stripEditions) for (const re of EDITION_RAW) t = t.replace(re, "") || t;
  t = t
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ");
  if (stripEditions) t = t.replace(/\s+/g, " ").trim().replace(EDITION, "");
  t = t.replace(/\b([1-9]|[12]\d|3\d)\b/g, (_, n) => roman(Number(n)));
  return t.replace(/\s+/g, " ").trim().replace(/^the /, "");
}

function trialRegex(extra) {
  const words = [...TRIAL_WORDS, ...extra]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?:\\s*[:\\-–—]\\s*|\\s+|\\s*[([]\\s*)(${words.join("|")})\\s*[)\\]]?\\s*$`, "i");
}

const AMBIGUOUS = new Set(["trial", "preview", "alpha", "beta"]);

function stripTrial(title, re) {
  let t = String(title || "").replace(/[™®©]/g, "").trim();
  let trial = false;
  while (re.test(t)) {
    const m = t.match(re);
    if (AMBIGUOUS.has(m[1].toLowerCase()) && !/^\s*[:\-–—([]/.test(m[0])) break;
    const cut = t.replace(re, "").trim();
    if (!cut || /^the$/i.test(cut)) break;
    t = cut; trial = true;
  }
  return { base: t, trial };
}

async function loadGames(ctx) {
  const all = new Map();
  let offset = 0, cursor = null;
  for (let n = 0; n < 500; n++) {
    const args = { limit: 500, offset };
    if (cursor) args.cursor = cursor;
    const r = await ctx.call("games.query", args);
    const arr = Array.isArray(r) ? r : r?.games ?? r?.items ?? [];
    let added = 0;
    for (const g of arr) if (g && !all.has(g.key)) { all.set(g.key, g); added++; }
    cursor = Array.isArray(r) ? null : r?.next_cursor ?? r?.cursor ?? r?.next ?? null;
    offset += arr.length;
    if (!arr.length || !added) break;
  }
  return [...all.values()];
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
let t0 = 0;
async function pace() {
  if (now() - t0 > 15) { await tick(); t0 = now(); }
}

async function scan(ctx, opts, savedPriority, words, mode, same) {
  const re = trialRegex(words);
  const games = (await loadGames(ctx)).filter((g) => !g.hidden);
  t0 = now();
  const parent = new Array(games.length);
  const find = (i) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const seen = new Map();
  const info = new Array(games.length), names = new Array(games.length);
  for (let i = 0; i < games.length; i++) parent[i] = i;
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    info[i] = opts.variants ? stripTrial(g.title, re) : { base: String(g.title || ""), trial: false };
    const n = (names[i] = norm(info[i].base, opts.stripEditions));
    if (n) { const k = "t:" + n; if (seen.has(k)) union(seen.get(k), i); else seen.set(k, i); }
    if (g.steamAppId) { const k = "s:" + g.steamAppId; if (seen.has(k)) union(seen.get(k), i); else seen.set(k, i); }
    if (i % 10 === 0) await pace();
  }
  const attach = new Map(), baseOf = new Map();
  const confirmed = new Set();
  for (let i = 0; i < games.length; i++) if (same[games[i].key] === true) confirmed.add(find(i));
  if (mode === "agresivo" || confirmed.size) {
    for (let i = 0; i < games.length; i++) {
      const w = names[i].split(" ");
      for (let k = 1; k < w.length; k++) {
        const j = seen.get("t:" + w.slice(0, k).join(" "));
        if (j === undefined || find(j) === find(i)) continue;
        if (isNumber(w[k])) continue;
        if (mode !== "agresivo" && !confirmed.has(find(i))) continue;
        attach.set(find(i), find(j));
        baseOf.set(find(i), games[j].key);
        break;
      }
      if (i % 10 === 0) await pace();
    }
  }
  const byRoot = new Map();
  const counts = {};
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    const own = find(i);
    let r = own;
    const visited = new Set();
    while (attach.has(r) && !visited.has(r)) { visited.add(r); r = find(attach.get(r)); }
    if (!byRoot.has(r)) byRoot.set(r, []);
    byRoot.get(r).push({
      key: g.key, title: g.title, store: storeId(g.store),
      installed: !!g.installed, playtimeMins: g.playtimeMins || 0, steamAppId: g.steamAppId || undefined,
      trial: info[i].trial, doubt: r !== own, sub: r !== own ? own : undefined, of: r !== own ? baseOf.get(own) : undefined,
    });
    counts[storeId(g.store)] = (counts[storeId(g.store)] || 0) + 1;
    if (i % 10 === 0) await pace();
  }
  const groups = [];
  for (const arr of byRoot.values()) {
    if (arr.length < 2) continue;
    arr.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    const main = arr.find((x) => !x.doubt && !x.trial) || arr.find((x) => !x.doubt) || arr[0];
    groups.push({ id: main.key, title: String(main.title || ""), games: arr });
    if (groups.length % 10 === 0) await pace();
  }
  await pace();
  const buckets = new Map();
  for (const g of groups) {
    const c = g.title.toLowerCase().charAt(0);
    if (!buckets.has(c)) buckets.set(c, []);
    buckets.get(c).push(g);
  }
  const sorted = [];
  for (const c of [...buckets.keys()].sort()) {
    const b = buckets.get(c);
    b.sort((x, y) => { const p = x.title.toLowerCase(), q = y.title.toLowerCase(); return p < q ? -1 : p > q ? 1 : 0; });
    for (const g of b) sorted.push(g);
    await pace();
  }
  groups.length = 0;
  for (const g of sorted) groups.push(g);
  const stores = Object.keys(counts);
  const priority = mergePriority(savedPriority, allStores(stores));
  cache = { groups, stores, total: games.length, counts, time: Date.now(), mode };
  return priority;
}

function clusters(g, same) {
  const yes = new Set(g.games.filter((x) => x.doubt && same[x.key] === true).map((x) => x.sub));
  const map = new Map();
  for (const x of g.games) {
    const k = x.doubt && !yes.has(x.sub) ? x.sub : "main";
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(x);
  }
  return [...map].map(([k, games]) => (k === "main"
    ? { id: g.id, title: g.title, games }
    : { id: games[0].key, title: String(games[0].title || ""), games }));
}

function separate(c, apart) {
  const together = c.games.filter((x) => !apart[x.key]);
  return [
    ...(together.length ? [{ ...c, games: together }] : []),
    ...c.games.filter((x) => apart[x.key]).map((x) => ({ id: x.key, title: String(x.title || ""), games: [x], apart: true })),
  ];
}

function pickWinner(games, priority, opts) {
  const rank = (s) => { const i = priority.indexOf(s); return i < 0 ? 999 : i; };
  const sorted = [...games].sort((a, b) =>
    Number(!!a.trial) - Number(!!b.trial) ||
    (opts.preferInstalled ? Number(b.installed) - Number(a.installed) : 0) ||
    rank(a.store) - rank(b.store) ||
    b.playtimeMins - a.playtimeMins);
  return sorted[0]?.key;
}

function winnerOf(g, decisions, priority, opts) {
  const d = decisions[g.id];
  return d && g.games.some((x) => x.key === d) ? d : pickWinner(g.games, priority, opts);
}

const MAX_REQUESTS = 32;

async function request(ctx, net, args) {
  net.used++;
  const r = await ctx.call("http.request", args);
  if (r.status !== 200) throw Object.assign(new Error("HTTP " + r.status), { status: r.status });
  return JSON.parse(r.body);
}
const plain = (title) => String(title || "").replace(/[™®©"\\]/g, "").trim();

let igdbToken = null;
async function igdbAuth(ctx, net) {
  const get = async (op, key) => { try { return sval(await ctx.call(op, { key }), ""); } catch { return ""; } };
  const id = String(await get("settings.get", "igdbClientId") || "").trim();
  const secret = String(await get("settings.getSecret", "igdbClientSecret") || "").trim();
  if (!id || !secret) return null;
  if (igdbToken?.id === id && igdbToken.secret === secret && Date.now() < igdbToken.until) return igdbToken.headers;
  const r = await request(ctx, net, { method: "POST", url: `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials` });
  const headers = { "Client-ID": id, Authorization: "Bearer " + r.access_token };
  igdbToken = { id, secret, headers, until: Date.now() + Math.max(0, (r.expires_in || 0) - 300) * 1000 };
  return headers;
}

const SOURCES = [
  ["Steam", async (ctx, net, title, is) => {
    const r = await request(ctx, net, { url: `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=us` });
    return (r.items || []).filter((x) => is(x.name)).map((x) => x.id);
  }],
  ["GOG", async (ctx, net, title, is) => {
    const r = await request(ctx, net, { url: `https://catalog.gog.com/v1/catalog?query=like:${encodeURIComponent(title)}&limit=10` });
    return (r.products || []).filter((x) => is(x.title)).map((x) => x.id);
  }],
  ["IGDB", async (ctx, net, title, is, auth) => {
    const r = await request(ctx, net, { method: "POST", url: "https://api.igdb.com/v4/games", headers: auth, body: `search "${title}"; fields name,alternative_names.name; limit 10;` });
    return (Array.isArray(r) ? r : []).filter((x) => is(x.name) || (x.alternative_names || []).some((n) => is(n.name))).map((x) => x.id);
  }],
  ["Wikidata", async (ctx, net, title, is) => {
    const r = await request(ctx, net, { url: `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(title)}&language=en&uselang=en&type=item&limit=10&format=json` });
    return (r.search || [])
      .filter((x) => /video game|expansion|downloadable content/i.test(x.description || "") && (is(x.label) || is(x.match?.text)))
      .map((x) => x.id);
  }],
];

async function identify(ctx, net, [source, search], game, seen, auth) {
  if (source === "Steam" && game.steamAppId) return String(game.steamAppId);
  const name = norm(game.title, false);
  if (!name) return "";
  const key = source + ":" + name;
  if (seen[key] !== undefined) return seen[key];
  const query = source === "GOG" ? plain(game.title).replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60) : plain(game.title);
  let found = [];
  try { found = await search(ctx, net, query, (v) => norm(v, false) === name, auth); }
  catch (e) { if (e.status === 401) igdbToken = null; if (e.status !== 400) throw e; }
  const hits = [...new Set(found)];
  return (seen[key] = hits.length === 1 ? String(hits[0]) : "");
}

const STEP_REQUESTS = 16;
const pendingUnchecked = (s) => doubts(s).filter((d) => s.same[d.x.key] === undefined && !s.hints[d.x.key]);

async function verifyStep(ctx, s) {
  const run = s.run;
  const seen = (await sget(ctx, "lookup3")) || {};
  const net = { used: 0 };
  const fail = (name, e) => {
    run.fails[name] = e?.status === 429 ? 2 : (run.fails[name] || 0) + 1;
    run.errors[name] = e?.status === 429
      ? t("asked to slow down (429) and was skipped", "pidió esperar (429) y se dejó de consultar en esta revisión")
      : String(e?.message || e).slice(0, 150);
  };
  let auth = null;
  if (!(run.fails.IGDB >= 2)) try { auth = await igdbAuth(ctx, net); } catch (e) { fail("IGDB", e); }
  s.hints = { ...s.hints };
  let done = 0;
  for (const { g, x } of pendingUnchecked(s)) {
    const sources = SOURCES.filter(([n]) => (n !== "IGDB" || auth) && !(run.fails[n] >= 2));
    if (!sources.length || (done && net.used + sources.length * 2 > STEP_REQUESTS)) break;
    const base = g.games.find((y) => y.key === x.of) || g.games[0];
    let hint = null, answered = false;
    for (const source of sources) {
      try {
        const a = await identify(ctx, net, source, x, seen, auth);
        const b = a ? await identify(ctx, net, source, base, seen, auth) : "";
        answered = true;
        if (a && b) { hint = [a === b ? 1 : 0, source[0]]; break; }
      } catch (e) { fail(source[0], e); }
    }
    if (!answered) break;
    s.hints[x.key] = hint || [-1, ""];
    run[hint ? (hint[0] ? "same" : "diff") : "none"]++;
    done++;
  }
  await save(ctx, "lookup3", seen);
  await save(ctx, "hints", s.hints);
  return done > 0 && pendingUnchecked(s).length > 0;
}

const sourceWarning = (run) => Object.keys(run.errors).length
  ? t("Problems with some sources (the rest were still used): ", "Problemas con algunas fuentes (las demás se siguieron usando): ") + Object.entries(run.errors).map(([n, m]) => `${n}: ${m}`).join(" · ")
  : null;

function runSummary(run, left) {
  const counts = t(`${run.same} same game, ${run.diff} different, ${run.none} not conclusive`, `${run.same} mismo juego, ${run.diff} diferentes y ${run.none} sin resultado claro`);
  return (left
    ? t(`Stopped. Found: ${counts}. ${left} still not checked; press "Check online" to continue. `, `Detenido. Resultado: ${counts}. Faltan ${left}; pulsa «Verificar en línea» para continuar. `)
    : t(`Finished. Found: ${counts}. `, `Terminado. Resultado: ${counts}. `)) +
    t("Matches found are listed first, doubtful ones last. Nothing changes until you confirm.", "Los encontrados salen primero y los dudosos al final. Nada cambia hasta que confirmes.");
}

async function advance(ctx, s) {
  const more = await verifyStep(ctx, s);
  s.error = sourceWarning(s.run);
  if (more) return [{ effect: "schedule", delay_ms: 500, action: "verifyStep:" + s.run.id }];
  s.notice = runSummary(s.run, pendingUnchecked(s).length);
  s.run = null;
  return [];
}

function banner(title, text, tone = "neutral") {
  return { type: "banner", title, text: String(text).slice(0, 3900), tone };
}

function statusBanner(h, answer) {
  if (answer !== undefined) return banner(
    answer ? t("Your answer: same game", "Tu respuesta: es el mismo juego") : t("Your answer: different games", "Tu respuesta: son juegos diferentes"),
    answer ? t("One copy will be tagged when you press Mark as duplicates.", "Al pulsar «Marcar como duplicados» se marcará la copia que sobra.") : t("Neither will be tagged because of this match.", "Ninguno se marcará por esta coincidencia."), "success");
  if (!h) return banner(t("Not checked yet", "Sin revisar"), t("Press \"Check online\" or answer it yourself.", "Pulsa «Verificar en línea» o respóndelo tú."));
  if (h[0] === -1) return banner(t("Checked: not conclusive", "Revisado: sin resultado claro"), t("No source recognised both titles. Compare the covers and answer it yourself.", "Ninguna fuente reconoció los dos títulos. Compara las portadas y respóndelo tú."), "warning");
  return banner(
    h[0] ? t("Suggestion: same game", "Sugerencia: es el mismo juego") : t("Suggestion: different games", "Sugerencia: son juegos diferentes"),
    h[0] ? t(`${h[1]} lists both titles as one entry. Press the button marked ★ to confirm.`, `${h[1]} tiene los dos títulos en la misma ficha. Confirma con el botón marcado con ★.`)
         : t(`${h[1]} has a separate entry for each title. Press the button marked ★ to confirm.`, `${h[1]} tiene una ficha distinta para cada título. Confirma con el botón marcado con ★.`),
    "accent");
}

async function applyMarks(ctx, losers) {
  const lose = new Set(losers);
  const changes = [];
  let marked = 0;
  t0 = now();
  for (const g of await loadGames(ctx)) {
    const has = CATS.filter((c) => (g.categories || []).includes(c));
    const other = has.filter((c) => c !== CAT);
    if (lose.has(g.key)) {
      marked++;
      if (!has.includes(CAT) || other.length) changes.push({ gameKey: g.key, addCategories: [CAT], ...(other.length ? { removeCategories: other } : {}) });
    } else if (g.hidden) {
      if (other.length) changes.push({ gameKey: g.key, addCategories: [CAT], removeCategories: other });
    } else if (has.length) changes.push({ gameKey: g.key, removeCategories: has });
    await pace();
  }
  for (let i = 0; i < changes.length; i += 200)
    await ctx.call("games.applyBatch", { changes: changes.slice(i, i + 200) });
  return marked;
}

async function hideDetected(ctx, losers) {
  const lose = new Set(losers);
  const games = await loadGames(ctx);
  const keys = games.filter((g) => !g.hidden && lose.has(g.key)).map((g) => g.key);
  if (!keys.length) return 0;
  const stillHidden = new Set(games.filter((g) => g.hidden).map((g) => g.key));
  const before = ((await sget(ctx, "hiddenByUs")) || []).filter((k) => stillHidden.has(k));
  await save(ctx, "hiddenByUs", [...new Set([...before, ...keys])]);
  for (let i = 0; i < keys.length; i += 200)
    await ctx.call("games.applyBatch", { changes: keys.slice(i, i + 200).map((gameKey) => ({ gameKey, hidden: true })) });
  return keys.length;
}

async function resetAll(ctx, s) {
  const games = await loadGames(ctx);
  const tagged = games.filter((g) => (g.categories || []).some((c) => CATS.includes(c)));
  const changes = tagged.map((g) => ({ gameKey: g.key, removeCategories: CATS, ...(g.hidden ? { hidden: false } : {}) }));
  const ours = new Set((await sget(ctx, "hiddenByUs")) || []);
  const done = new Set(tagged.map((g) => g.key));
  const others = games.filter((g) => g.hidden && !done.has(g.key) && (s.unhideAll || ours.has(g.key)));
  for (const g of others) changes.push({ gameKey: g.key, hidden: false });
  for (let i = 0; i < changes.length; i += 200)
    await ctx.call("games.applyBatch", { changes: changes.slice(i, i + 200) });
  for (const k of ["same", "apart", "decisions", "hints", "hiddenOk"]) { s[k] = {}; await save(ctx, k, {}); }
  await save(ctx, "hiddenByUs", []);
  s.unhideAll = false;
  return { n: tagged.length, shown: tagged.filter((g) => g.hidden).length + others.length };
}

const unhideHelp = () => t(
  "\"Undo and start over\" shows the hidden duplicates again. One at a time: the \"Hidden\" tab. Settings → Library → Hidden → \"Unhide all\" shows EVERY hidden game. To see hidden duplicates in your library, turn on \"Show hidden games\".",
  "«Revertir y empezar de cero» vuelve a mostrar los duplicados ocultos. Uno por uno: pestaña «Ocultos». Ajustes → Biblioteca → Ocultos → «Mostrar todos» muestra TODOS los ocultos. Para ver los duplicados ocultos en tu biblioteca, activa «Mostrar juegos ocultos».");

const HIDDEN_PAGE = 6;

function pacer() {
  let start = now();
  return async () => { if (now() - start > 8) { await tick(); start = now(); } };
}

async function matchHidden(games) {
  const pause = pacer();
  const byName = new Map(), byPrefix = new Map(), byApp = new Map(), hidden = [];
  const add = (map, key, g) => { const l = map.get(key); if (!l) map.set(key, [g]); else if (l.length < 3) l.push(g); };
  const prefixes = (name) => { const w = name.split(" "); return w.slice(1).map((_, i) => w.slice(0, i + 1).join(" ")); };
  for (const g of games) {
    await pause();
    const name = norm(g.title, true);
    if (g.hidden) { hidden.push({ h: g, name }); continue; }
    if (g.steamAppId) add(byApp, g.steamAppId, g);
    if (!name) continue;
    add(byName, name, g);
    for (const p of prefixes(name)) add(byPrefix, p, g);
  }
  const all = [];
  for (const { h, name } of hidden) {
    await pause();
    let like = [...new Set([...((h.steamAppId && byApp.get(h.steamAppId)) || []), ...(byName.get(name) || [])])];
    if (!like.length && name) like = [...new Set([...(byPrefix.get(name) || []), ...prefixes(name).flatMap((p) => byName.get(p) || [])])];
    all.push({ h, name, like: like.slice(0, 3) });
  }
  await tick();
  all.sort((a, b) => Number(!a.like.length) - Number(!b.like.length) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  await tick();
  return all;
}

let hiddenList = null;
async function viewHidden(s, ctx) {
  if (!hiddenList) hiddenList = await matchHidden(await loadGames(ctx));
  const all = hiddenList;
  const reviewed = all.filter((x) => s.hiddenOk[x.h.key]).length;
  const list = all.filter((x) => !!s.hiddenOk[x.h.key] === !!s.showReviewed);
  const pages = Math.max(1, Math.ceil(list.length / HIDDEN_PAGE));
  const p = (s.page = Math.max(0, Math.min(s.page || 0, pages - 1)));
  const where = (g) => label(g.source || g.store);
  const side = (g, title) => ({ type: "card", children: [
    { type: "row", gap: "loose", wrap: true, children: [cover(g), txt(`${title}\n${g.title}\n${where(g)}`, { bold: true })] },
  ] });
  const body = [
    ...(s.notice ? [banner(t("Result", "Resultado"), s.notice, "success")] : []),
    ...(s.error ? [banner(t("Warning", "Aviso"), s.error, "warning")] : []),
    banner(t("Check your hidden games", "Revisa tus juegos ocultos"), t("Each hidden game is compared with the visible one that looks like it. If they are really different, show it again. If it is a duplicate, leave it hidden. Games locked behind a PIN only appear after you unlock them.", "Cada oculto se compara con el juego visible que se le parece. Si en realidad son diferentes, vuelve a mostrarlo. Si sí es duplicado, déjalo oculto. Los protegidos con PIN solo aparecen si antes los desbloqueas.")),
    { type: "row", wrap: true, children: [
      { type: "button", label: s.showReviewed ? t("Show pending", "Ver pendientes") : `${t("Show reviewed", "Ver ya revisados")} (${reviewed})`, action: "toggleReviewed" },
    ] },
    txt(list.length ? t(`Page ${p + 1} of ${pages} · ${list.length} games`, `Página ${p + 1} de ${pages} · ${list.length} juegos`)
      : all.length ? (s.showReviewed ? t("Nothing reviewed yet.", "Aún no has revisado ninguno.") : t("You reviewed them all.", "Ya revisaste todos."))
      : t("No hidden games found.", "No se encontraron juegos ocultos.")),
  ];
  if (pages > 1) body.push({ type: "row", children: [
    { type: "button", label: t("← Previous", "← Anterior"), action: "prevPage" },
    { type: "button", label: t("Next →", "Siguiente →"), action: "nextPage" },
  ] });
  for (const { h, like } of list.slice(p * HIDDEN_PAGE, (p + 1) * HIDDEN_PAGE)) {
    body.push(
      { type: "divider" },
      txt(like.length ? t(`Is "${h.title}" really a duplicate?`, `¿«${h.title}» de verdad es un duplicado?`) : t(`"${h.title}": no visible game looks like it`, `«${h.title}»: no hay un juego visible que se le parezca`), { bold: true, size: "lg" }),
      side(h, t("HIDDEN", "OCULTO")),
      ...like.map((g) => side(g, t("VISIBLE", "VISIBLE"))),
      { type: "row", wrap: true, children: [
        { type: "button", label: like.length ? t("They are different: show it", "Son diferentes: mostrarlo") : t("Show again", "Volver a mostrar"), action: "hidShow:" + h.key, variant: "primary" },
        s.showReviewed
          ? { type: "button", label: t("Review again", "Volver a revisar"), action: "hidUndo:" + h.key }
          : { type: "button", label: like.length ? t("It is a duplicate: keep hidden", "Sí es duplicado: dejar oculto") : t("Keep hidden", "Dejar oculto"), action: "hidKeep:" + h.key },
      ] },
    );
  }
  return page(s, t("Hidden games", "Juegos ocultos"), body);
}

async function split(groups, decisions, priority, opts, same, apart) {
  t0 = now();
  const losers = [], winners = [];
  for (let n = 0; n < groups.length; n++) {
    for (const c of clusters(groups[n], same).flatMap((c) => separate(c, apart))) {
      const w = winnerOf(c, decisions, priority, opts);
      for (const x of c.games) (x.key === w ? winners : losers).push(x.key);
    }
    if (n % 10 === 0) await pace();
  }
  return { losers, winners };
}

async function report(groups, decisions, priority, opts, same, apart) {
  t0 = now();
  const lines = [t("# Duplicate games report", "# Reporte de juegos duplicados"), "", `${t("Store priority", "Prioridad de tiendas")}: ${priority.map(label).join(" > ")}`, ""];
  for (let n = 0; n < groups.length; n++) {
    for (const c of clusters(groups[n], same).flatMap((c) => separate(c, apart))) {
      if (c.apart) continue;
      const pending = c.games.every((x) => x.doubt) && same[c.games[0].key] === undefined;
      const w = winnerOf(c, decisions, priority, opts);
      lines.push(`## ${c.title}${pending ? t(" (possible, unconfirmed)", " (posible, sin confirmar)") : ""}`);
      for (const x of c.games)
        lines.push(`- ${x.key === w ? t("**KEEP**", "**CONSERVAR**") : t("mark", "marcar")} — ${x.title} — ${label(x.store)}${x.installed ? t(" (installed)", " (instalado)") : ""}, ${Math.round(x.playtimeMins / 60)} h`);
      lines.push("");
    }
    if (n % 10 === 0) await pace();
  }
  return lines.join("\n");
}

const CHUNK = 300;
const sval = (r, d) => (r && typeof r === "object" && "value" in r ? r.value ?? d : r ?? d);
const sget = async (ctx, k) => { try { return sval(await ctx.call("storage.get", { key: k }), null); } catch { return null; } };

async function saveCache(ctx) {
  try {
    const { groups, stores, total, counts, time, mode } = cache;
    const n = Math.ceil(groups.length / CHUNK);
    for (let i = 0; i < n; i++)
      await ctx.call("storage.set", { key: "cache:" + i, value: groups.slice(i * CHUNK, (i + 1) * CHUNK) });
    await ctx.call("storage.set", { key: "cache:meta", value: { v: 8, stores, total, counts, time, mode, n } });
  } catch (e) { }
}

async function loadCache(ctx) {
  const meta = await sget(ctx, "cache:meta");
  if (!meta || meta.v !== 8 || !Number.isFinite(meta.n)) return false;
  const groups = [];
  for (let i = 0; i < meta.n; i++) {
    const part = await sget(ctx, "cache:" + i);
    if (!Array.isArray(part)) return false;
    for (const g of part) groups.push(g);
  }
  cache = { groups, stores: meta.stores, total: meta.total, counts: meta.counts, time: meta.time, mode: meta.mode };
  return true;
}

const mergePriority = (saved, stores) => [
  ...saved.filter((st) => stores.includes(st)),
  ...stores.filter((st) => !saved.includes(st)),
];

async function load(ctx) {
  const get = async (k, d) => { try { return (await ctx.call("storage.get", { key: k })) ?? d; } catch { return d; } };
  const val = (r, d) => (r && typeof r === "object" && "value" in r ? r.value ?? d : r ?? d);
  return {
    priority: val(await get("priority", []), []),
    opts: { ...DEFAULT_OPTS, ...(val(await get("opts", {}), {})) },
    decisions: val(await get("decisions", {}), {}),
    same: val(await get("same", {}), {}),
    apart: val(await get("apart", {}), {}),
    hints: val(await get("hints", {}), {}),
    hiddenOk: val(await get("hiddenOk", {}), {}),
    words: val(await get("words", []), []),
    mode: val(await get("mode", "normal"), "normal"),
  };
}
const save = (ctx, k, v) => ctx.call("storage.set", { key: k, value: v });

function parseOrder(text, current) {
  const out = [];
  for (const raw of String(text || "").split(/[,;>\n]+/)) {
    const t = raw.trim().toLowerCase();
    if (!t) continue;
    let hit = null;
    if (/^\d+$/.test(t)) hit = current[Number(t) - 1];
    else {
      hit = current.find((x) => x.toLowerCase() === t || label(x).toLowerCase() === t);
      if (!hit) { const m = current.filter((x) => x.toLowerCase().startsWith(t) || label(x).toLowerCase().startsWith(t)); if (m.length === 1) hit = m[0]; }
    }
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return [...out, ...current.filter((x) => !out.includes(x))];
}

const txt = (text, extra = {}) => ({ type: "text", text: String(text).slice(0, 3900), ...extra });

function when(v) {
  try { return new Date(v).toLocaleString(lang === "es" ? "es-MX" : "en-US", { dateStyle: "short", timeStyle: "short" }); } catch { return "—"; }
}

const realGroups = (s) => cache.groups.flatMap((g) => clusters(g, s.same)).filter((c) => c.games.length > 1);

let doubtMemo = null;
function doubts() {
  if (doubtMemo?.groups === cache.groups) return doubtMemo.list;
  const out = [];
  for (const g of cache.groups) {
    const seen = new Set();
    for (const x of g.games) if (x.doubt && !seen.has(x.sub)) { seen.add(x.sub); out.push({ g, x }); }
  }
  doubtMemo = { groups: cache.groups, list: out };
  return out;
}

function nav(s) {
  const item = (view, label) => ({ type: "button", label, action: view, ...(s.view === view ? { variant: "primary" } : {}) });
  return [
    { type: "row", wrap: true, children: [
      item("home", t("Home", "Inicio")),
      { type: "button", label: t("Scan: Normal", "Analizar: Normal"), action: "scanNormal" },
      { type: "button", label: t("Scan: Aggressive", "Analizar: Agresivo"), action: "scanAggr" },
      { type: "button", label: t("Undo and start over", "Revertir y empezar de cero"), action: "reset", variant: "danger",
        confirm: s.unhideAll
          ? t(`WARNING: ALL hidden games will be shown, including ones you hid yourself. This can't be undone. The "${CAT}" category is also removed and your answers are cleared. Continue?`,
              `ATENCIÓN: se mostrarán TODOS los juegos ocultos, incluidos los que ocultaste tú. No se puede deshacer. Además se quita la categoría «${CAT}» y se borran tus respuestas. ¿Continuar?`)
          : t(`Games hidden by Doodplicate are shown again, the "${CAT}" category is removed from every game and your answers are cleared. Games locked behind a PIN must be unlocked first. Continue?`,
          `Los juegos que ocultó Doodplicate vuelven a mostrarse, se quita la categoría «${CAT}» de todos los juegos y se borran tus respuestas. Si usas PIN, desbloquea antes los ocultos. ¿Continuar?`) },
      item("hidden", t("Hidden", "Ocultos")),
      { type: "button", label: t("Scan again", "Volver a analizar"), action: "rescan" },
    ] },
    { type: "divider" },
  ];
}

const page = (s, title, body) => ({ kind: "page", title, body: [...nav(s),
  ...(s.run && s.view !== "maybe" ? [banner(t("Checking online…", "Verificando en línea…"), t("It keeps going. See the progress or stop it in \"Possible\".", "Sigue avanzando. Mira el avance o detenlo en «Posibles»."), "accent")] : []),
  ...body] });

const cover = (x) => ({ type: "image", src: "game-art:" + x.key, size: "lg", alt: x.title });
const info = (x) => `${label(x.store)}${x.installed ? t(" · installed", " · instalado") : ""} · ${Math.round(x.playtimeMins / 60)} h`;

const toggle = (s, name, text) => ({
  type: "row",
  children: [
    { type: "button", label: s.opts[name] ? t("✔ Yes", "✔ Sí") : "✖ No", action: "toggle:" + name, ...(s.opts[name] ? { variant: "primary" } : {}) },
    txt(text),
  ],
});

const lit = (on) => (on ? { variant: "primary" } : {});

function viewHome(s) {
  const total = cache?.total || 0;
  const groups = cache ? realGroups(s) : [];
  const nLose = cache ? s.nLose || 0 : 0;
  const pending = cache ? doubts(s).filter((d) => s.same[d.x.key] === undefined).length : 0;
  const actions = [
    { type: "row", wrap: true, children: [
      { type: "button", label: `${t("Mark as duplicates", "Marcar como duplicados")} (${nLose})`, action: "applyAll", variant: "primary",
        confirm: t(`${nLose} games will get the "${CAT}" category. This step hides and deletes nothing. Visible games that are no longer duplicates lose it. Continue?`, `${nLose} juegos recibirán la categoría «${CAT}». Este paso no oculta ni borra nada. Los juegos visibles que ya no sean duplicados la pierden. ¿Continuar?`) },
      { type: "button", label: t("Directly hide games", "Ocultar juegos directamente"), action: "hideDups", variant: "primary",
        confirm: t(`The extra copies detected by Doodplicate (${nLose}) will be hidden, without tagging them. The copy you keep stays visible. Nothing is deleted. Continue?`, `Se ocultarán las copias sobrantes que detectó Doodplicate (${nLose}), sin marcarlas. La copia que se queda sigue visible. No se borra nada. ¿Continuar?`) },
      { type: "button", label: t("Review one by one", "Revisar uno por uno"), action: "review" },
      { type: "button", label: `${t("Possible", "Posibles")} (${pending})`, action: "maybe" },
      { type: "button", label: t("Export report", "Exportar reporte"), action: "report" },
    ] },
    { type: "divider" },
  ];
  const body = [
    ...(s.notice ? [banner(t("Done", "Listo"), s.notice, "success")] : []),
    ...(s.error ? [banner(t("Warning", "Aviso"), s.error, "warning")] : []),
    banner(t("Steps", "Pasos"), t("1. Scan (Aggressive also finds possible matches). 2. Answer them in \"Possible\". 3. Check which copy stays in \"Review one by one\". 4. \"Mark as duplicates\" tags the other copies; \"Directly hide games\" hides them without tagging (step 4 is either one). You can reverse both with \"Undo and start over\".", "1. Analiza (Agresivo busca además posibles). 2. Respóndelos en «Posibles». 3. Revisa qué copia se queda en «Revisar uno por uno». 4. «Marcar como duplicados» marca las demás copias; «Ocultar juegos directamente» las oculta sin marcarlas (usa la que prefieras). Puedes revertir ambos con «Revertir y empezar de cero».")),
    ...actions,
    txt(cache
      ? t(`${total} games in the library (${Object.entries(cache.counts).map(([k, v]) => label(k) + ": " + v).join(", ")}) · ${groups.length} duplicate groups · ${nLose} would be tagged "${CAT}". Last scan: ${cache.mode === "agresivo" ? "Aggressive" : "Normal"}, ${when(cache.time)}.`, `${total} juegos en la biblioteca (${Object.entries(cache.counts).map(([k, v]) => label(k) + ": " + v).join(", ")}) · ${groups.length} grupos repetidos · ${nLose} se marcarían como "${CAT}". Último análisis: ${cache.mode === "agresivo" ? "Agresivo" : "Normal"}, ${when(cache.time)}.`)
      : t("Pick a scan to look for duplicates.", "Elige un análisis para buscar duplicados.")),
    txt(t("If you installed or added games since then, press \"Scan again\".", "Si instalaste o agregaste juegos después, pulsa «Volver a analizar»."), { tone: "muted" }),
    banner(t("Hidden games", "Juegos ocultos"), unhideHelp(), "warning"),
    { type: "row", children: [
      { type: "button", label: s.unhideAll ? t("✔ Yes", "✔ Sí") : "✖ No", action: "toggleUnhideAll", ...(s.unhideAll ? { variant: "danger" } : {}) },
      txt(t("\"Undo and start over\" also shows ALL hidden games (not only duplicates)", "«Revertir y empezar de cero» también muestra TODOS los ocultos (no solo duplicados)")),
    ] },
    { type: "divider" },
    txt(t("Store priority (top one is kept first)", "Prioridad de tiendas (arriba = se queda primero)")),
    ...s.priority.map((st, i) => ({
      type: "row",
      children: [
        { type: "icon", name: STORE_ICONS[st] || "gamepad" },
        txt(`${i + 1}. ${label(st)} (${cache?.counts[st] || 0})`),
        { type: "button", label: t("⤒ First", "⤒ Primero"), action: "top:" + i },
        { type: "button", label: "▲", action: "up:" + i },
        { type: "button", label: "▼", action: "down:" + i },
      ],
    })),
    txt(t("Quick order: type store names separated by commas (the start of the name or the number is enough); the rest follow in their current order.", "Orden rápido: escribe las tiendas separadas por coma (basta el inicio del nombre o el número); las que no pongas quedan después, en su orden actual.")),
    { type: "row", children: [
      { type: "textInput", name: "order", label: t("E.g.: steam, gog, epic, 5, 3", "Ej.: steam, gog, epic, 5, 3") },
      { type: "button", label: t("Apply order", "Aplicar orden"), action: "setOrder" },
      { type: "button", label: "A–Z", action: "sortAZ", ...lit(s.priority.every((st, i) => !i || label(s.priority[i - 1]).toLowerCase().localeCompare(label(st).toLowerCase()) <= 0)) },
    ] },
    { type: "divider" },
    toggle(s, "preferInstalled", t("An installed copy always wins", "Si uno está instalado, ese gana siempre")),
    toggle(s, "variants", t("Group demos, betas and test servers", "Juntar demos, betas y servidores de prueba")),
    toggle(s, "stripEditions", t("Treat Deluxe / GOTY / Definitive… as the same game", "Tratar «Deluxe / GOTY / Definitive…» como el mismo juego")),
    { type: "divider" },
    txt(`${t("Extra words for trial versions", "Palabras extra para versiones de prueba")}: ${s.words.length ? s.words.join(", ") : t("none", "ninguna")} ${t("(besides the built-in ones)", "(además de las incluidas)")}.`),
    { type: "row", children: [
      { type: "textInput", name: "words", label: t("E.g.: insider build, soundtrack", "Ej.: insider build, soundtrack") },
      { type: "button", label: t("Add and scan", "Agregar y analizar"), action: "addWords" },
      { type: "button", label: t("Clear mine", "Borrar las mías"), action: "clearWords" },
    ] },
  ];
  return page(s, "Doodplicate", body);
}

function viewReview(s) {
  const groups = realGroups(s);
  if (!groups.length) return page(s, t("Review duplicates", "Revisar duplicados"), [txt(t("No confirmed duplicate groups.", "No hay grupos repetidos confirmados."))]);
  const i = Math.max(0, Math.min(s.idx, groups.length - 1));
  const g = groups[i];
  const together = g.games.filter((x) => !s.apart[x.key]);
  const w = together.length ? winnerOf({ ...g, games: together }, s.decisions, s.priority, s.opts) : undefined;
  const allApart = !together.length;
  const body = [
    { type: "row", wrap: true, children: [
      { type: "button", label: t("← Previous", "← Anterior"), action: "prev" },
      { type: "button", label: t("Next →", "Siguiente →"), action: "next" },
      { type: "button", label: t("Mark as duplicates", "Marcar como duplicados"), action: "applyAll", confirm: t("Tag duplicates according to your choices?", "¿Marcar los duplicados según tus decisiones?"), variant: "primary" },
      txt(t(`Group ${i + 1} of ${groups.length}`, `Grupo ${i + 1} de ${groups.length}`)),
    ] },
    txt(g.title, { bold: true, size: "lg" }),
    allApart
      ? banner(t("Marked as different games", "Marcados como juegos diferentes"), t("Nothing in this group will be tagged.", "No se marcará nada de este grupo."), "success")
      : banner(t("What gets marked", "Qué se marcará"), t("The copy marked \"Kept\" stays clean; the others get the duplicate category. Change it with \"Keep this one\".", "La copia que dice «Se queda» no se marca; las demás reciben la categoría de duplicado. Cámbiala con «Quedarme con este».")),
    { type: "row", wrap: true, children: [
      allApart
        ? { type: "button", label: t("✔ Different games (undo)", "✔ Son diferentes (deshacer)"), action: "groupJoin", variant: "primary" }
        : { type: "button", label: t("They are different games", "Son diferentes"), action: "groupApart" },
    ] },
    ...g.games.map((x) => ({
      type: "card",
      children: [
        { type: "row", gap: "loose", wrap: true, children: [
          cover(x),
          txt(`${x.title}\n${info(x)}`, { bold: true, size: "lg" }),
          ...(s.apart[x.key]
            ? [{ type: "badge", text: t("Separate game", "Juego aparte") }]
            : [x.key === w
              ? { type: "badge", text: t("Kept", "Se queda"), tone: "success" }
              : { type: "button", label: t("Keep this one", "Quedarme con este"), action: "keep:" + x.key }]),
          ...(g.games.length > 2 && !allApart
            ? [s.apart[x.key]
              ? { type: "button", label: t("Put back", "Volver a juntar"), action: "join:" + x.key }
              : { type: "button", label: t("This one is different", "Este es diferente"), action: "apart:" + x.key }]
            : []),
        ] },
      ],
    })),
  ];
  return page(s, t("Review duplicates", "Revisar duplicados"), body);
}

const PER_PAGE = 4;
function viewMaybe(s) {
  const rank = (d) => { const h = s.hints[d.x.key]; return !h ? 2 : h[0] === 1 ? 0 : h[0] === 0 ? 1 : 3; };
  const list = doubts(s).filter((d) => (s.same[d.x.key] === undefined) !== !!s.answered);
  if (!s.answered) list.sort((a, b) => rank(a) - rank(b));
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const p = Math.max(0, Math.min(s.page || 0, pages - 1));
  const pending = doubts(s).filter((d) => s.same[d.x.key] === undefined);
  const unchecked = pending.filter((d) => !s.hints[d.x.key]).length;
  const suggested = pending.filter((d) => s.hints[d.x.key]?.[0] >= 0).length;
  const inconclusive = pending.filter((d) => s.hints[d.x.key]?.[0] === -1).length;
  const body = [
    banner(t("How it works", "Cómo funciona"), t("1. \"Check online\" only suggests. 2. Confirm each match, or all suggestions at once. 3. Press \"Mark as duplicates\" on Home to tag the duplicates.", "1. «Verificar en línea» solo sugiere. 2. Confirma cada posible, o todas las sugerencias a la vez. 3. Pulsa «Marcar como duplicados» en Inicio para marcar los duplicados.")),
    ...(s.notice ? [banner(t("Result", "Resultado"), s.notice, "success")] : []),
    ...(s.error ? [banner(t("Warning", "Aviso"), s.error, "warning")] : []),
    ...(s.run ? [
      { type: "progress", value: (s.run.same + s.run.diff + s.run.none) / Math.max(1, s.run.same + s.run.diff + s.run.none + unchecked),
        label: t(`Checking online: ${s.run.same + s.run.diff + s.run.none} of ${s.run.same + s.run.diff + s.run.none + unchecked}`, `Verificando en línea: ${s.run.same + s.run.diff + s.run.none} de ${s.run.same + s.run.diff + s.run.none + unchecked}`) },
      txt(t("It continues by itself. Keep this window open; you can keep answering below.", "Continúa solo. Deja esta ventana abierta; mientras, puedes ir respondiendo abajo."), { tone: "muted" }),
      { type: "row", children: [{ type: "button", label: t("Stop", "Detener"), action: "verifyStop" }] },
    ] : []),
    ...(!s.answered && pending.length ? [{ type: "row", wrap: true, children: [
      ...(unchecked && !s.run ? [{ type: "button", label: `${t("Check online", "Verificar en línea")} (${unchecked})`, action: "verify", variant: "primary" }] : []),
      ...(suggested ? [{ type: "button", label: `${t("Accept suggestions", "Aceptar sugerencias")} (${suggested})`, action: "acceptHints",
        confirm: t(`${suggested} possible matches will be answered as suggested. You can change them in "Show answered". Continue?`, `Se responderán ${suggested} posibles según la sugerencia. Puedes cambiarlos en «Ver ya respondidos». ¿Continuar?`) }] : []),
      ...(inconclusive && !s.run ? [{ type: "button", label: `${t("Retry inconclusive", "Reintentar sin resultado")} (${inconclusive})`, action: "retry" }] : []),
    ] },
    ...(unchecked && !s.run ? [txt(t("One click checks the whole list, batch by batch. Game titles are sent to Steam, GOG, IGDB (with your keys) and Wikidata.", "Un clic revisa toda la lista, por tandas. Se envían los títulos a Steam, GOG, IGDB (con tus claves) y Wikidata."), { tone: "muted" })] : [])] : []),
    txt(t("Possible duplicates: nothing is tagged until you confirm.", "Posibles duplicados: nada se marca hasta que confirmes.")),
    { type: "row", children: [{ type: "button", label: s.answered ? t("Show pending", "Ver pendientes") : t("Show answered", "Ver ya respondidos"), action: "toggleAnswered", ...lit(s.answered) },
      ...(!s.answered && list.length ? [{ type: "button", label: `${t("All are the same, unchecked", "Todos son el mismo, sin verificar")} (${list.length})`, action: "acceptAll",
        confirm: t(`All ${list.length} possible matches will be treated as the same game, including ones that may differ. You can change them in "Show answered". Continue?`, `Se tomarán los ${list.length} posibles como el mismo juego, incluidos los que quizá sean distintos. Puedes cambiarlos en «Ver ya respondidos». ¿Continuar?`) }] : [])] },
    txt(cache.mode !== "agresivo" && !s.answered ? t("To find possible matches, use \"Scan: Aggressive\" on Home.", "Para buscar posibles, usa «Analizar: Agresivo» en Inicio.") : list.length ? t(`Page ${p + 1} of ${pages} · ${list.length} total`, `Página ${p + 1} de ${pages} · ${list.length} en total`) : s.answered ? t("Nothing answered yet.", "Aún no has respondido ninguno.") : t("No pending matches.", "No quedan posibles pendientes.")),
  ];
  const cards = list.slice(p * PER_PAGE, (p + 1) * PER_PAGE).map(({ g, x }) => {
    const base = g.games.find((y) => y.key === x.of) || g.games[0];
    const v = s.same[x.key];
    return {
      type: "card",
      children: [
        txt(t(`Is "${x.title}" (${label(x.store)}) the same game as "${base.title}" (${label(base.store)})?`, `¿«${x.title}» (${label(x.store)}) es el mismo juego que «${base.title}» (${label(base.store)})?`), { bold: true, size: "lg" }),
        statusBanner(s.hints[x.key], v),
        { type: "row", gap: "loose", wrap: true, children: [cover(x), cover(base)] },
        { type: "row", wrap: true, children: [
          { type: "button", label: (v === undefined && s.hints[x.key]?.[0] === 1 ? "★ " : v === true ? "✔ " : "") + t("Same game", "Es el mismo"), action: "same:" + x.key, ...lit(v === true || (v === undefined && s.hints[x.key]?.[0] === 1)) },
          { type: "button", label: (v === undefined && s.hints[x.key]?.[0] === 0 ? "★ " : v === false ? "✔ " : "") + t("Different", "Es otro"), action: "diff:" + x.key, ...lit(v === false || (v === undefined && s.hints[x.key]?.[0] === 0)) },
        ] },
      ],
    };
  });
  if (cards.length) {
    body.push(
      { type: "row", children: [
        { type: "button", label: t("← Previous", "← Anterior"), action: "prevPage" },
        { type: "button", label: t("Next →", "Siguiente →"), action: "nextPage" },
      ] },
      ...cards,
    );
  }
  return page(s, t("Possible duplicates", "Posibles duplicados"), body);
}

export async function onCommand({ command }, ctx) {
  if (command === "open") await ctx.call("ui.openSurface", { surface: "dedupe" });
}

export async function onSurface({ surface, phase, state, msg }, ctx) {
  if (surface !== "dedupe") return {};
  let s = state?.priority ? state : { view: "home", idx: 0, ...(await load(ctx)) };
  s.same = s.same || {};
  s.apart = s.apart || {};
  s.hints = s.hints || {};
  s.hiddenOk = s.hiddenOk || {};
  s.words = s.words || [];
  const effects = [];
  const a = msg?.action || "";
  if (!a.startsWith("verifyStep:")) { s.error = null; s.notice = null; }
  await detectLang(ctx);
  CAT = t("Duplicate", "Duplicado");

  if (a === "addWords") {
    const add = String(msg?.values?.words || "").split(/[,;\n]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
    s.words = [...new Set([...s.words, ...add])];
    await save(ctx, "words", s.words);
  } else if (a === "clearWords") {
    s.words = [];
    await save(ctx, "words", s.words);
  }

  if (a === "scanNormal" || a === "scanAggr") {
    s.run = null;
    s.mode = a === "scanAggr" ? "agresivo" : "normal";
    s.page = 0; s.idx = 0;
    await save(ctx, "mode", s.mode);
  } else if (a.startsWith("toggle:")) {
    const name = a.slice(7);
    s.opts = { ...s.opts, [name]: !s.opts[name] };
    await save(ctx, "opts", s.opts);
  }

  if (a === "scanNormal" || a === "scanAggr" || a === "rescan") s.view = "home";
  if (["hidden", "reset", "applyAll", "hideDups", "rescan", "scanNormal", "scanAggr"].includes(a)) hiddenList = null;

  const rescan = ["rescan", "scanNormal", "scanAggr", "addWords", "clearWords", "toggle:variants", "toggle:stripEditions"];
  if (rescan.includes(a) || (!cache && !(await loadCache(ctx)))) {
    s.priority = await scan(ctx, s.opts, s.priority, s.words, s.mode, s.same);
    await save(ctx, "priority", s.priority);
    await saveCache(ctx);
    s.nLose = undefined;
  } else if (!s.priority.every((st) => allStores(cache.stores).includes(st)) || allStores(cache.stores).some((st) => !s.priority.includes(st))) {
    s.priority = mergePriority(s.priority, allStores(cache.stores));
    s.nLose = undefined;
  }

  if (a.startsWith("up:") || a.startsWith("down:")) {
    const i = Number(a.split(":")[1]), j = a.startsWith("up:") ? i - 1 : i + 1;
    if (j >= 0 && j < s.priority.length) {
      [s.priority[i], s.priority[j]] = [s.priority[j], s.priority[i]];
      await save(ctx, "priority", s.priority);
    }
  } else if (a.startsWith("top:")) {
    const i = Number(a.slice(4));
    if (i > 0 && i < s.priority.length) {
      s.priority = [s.priority[i], ...s.priority.filter((_, j) => j !== i)];
      await save(ctx, "priority", s.priority);
    }
  } else if (a === "sortAZ") {
    s.priority = [...s.priority].sort((x, y) => label(x).toLowerCase().localeCompare(label(y).toLowerCase()));
    await save(ctx, "priority", s.priority);
  } else if (a === "setOrder") {
    s.priority = parseOrder(msg?.values?.order, s.priority);
    await save(ctx, "priority", s.priority);
  } else if (a === "review") { s.view = "review"; }
  else if (a === "maybe") { s.view = "maybe"; }
  else if (a === "toggleAnswered") { s.answered = !s.answered; s.page = 0; }
  else if (a === "nextPage") s.page = (s.page || 0) + 1;
  else if (a === "prevPage") s.page = Math.max((s.page || 0) - 1, 0);
  else if (a === "home") s.view = "home";
  else if (a === "next") s.idx = Math.max(0, Math.min(s.idx + 1, realGroups(s).length - 1));
  else if (a === "prev") s.idx = Math.max(s.idx - 1, 0);
  else if (a.startsWith("keep:")) {
    s.decisions = { ...s.decisions, [realGroups(s)[s.idx].id]: a.slice(5) };
    await save(ctx, "decisions", s.decisions);
  } else if (a === "groupApart" || a === "groupJoin" || a.startsWith("apart:") || a.startsWith("join:")) {
    const keys = a.startsWith("group") ? realGroups(s)[s.idx].games.map((x) => x.key) : [a.slice(a.indexOf(":") + 1)];
    s.apart = { ...s.apart };
    for (const k of keys) {
      if (a === "groupApart" || a.startsWith("apart:")) s.apart[k] = true;
      else delete s.apart[k];
    }
    await save(ctx, "apart", s.apart);
    s.nLose = undefined;
  } else if (a.startsWith("same:") || a.startsWith("diff:")) {
    const d = doubts(s).find((v) => v.x.key === a.slice(5));
    const keys = d ? d.g.games.filter((x) => x.sub === d.x.sub).map((x) => x.key) : [a.slice(5)];
    s.same = { ...s.same };
    for (const k of keys) s.same[k] = a.startsWith("same:");
    await save(ctx, "same", s.same);
  } else if (a === "verify" || a === "retry") {
    if (a === "retry") {
      s.hints = Object.fromEntries(Object.entries(s.hints).filter(([, h]) => h[0] !== -1));
      const seen = (await sget(ctx, "lookup3")) || {};
      await save(ctx, "lookup3", Object.fromEntries(Object.entries(seen).filter(([, id]) => id)));
    }
    s.runId = (s.runId || 0) + 1;
    s.run = { id: s.runId, same: 0, diff: 0, none: 0, fails: {}, errors: {} };
    s.page = 0;
    effects.push(...(await advance(ctx, s)));
  } else if (a.startsWith("verifyStep:")) {
    if (s.run && a === "verifyStep:" + s.run.id) effects.push(...(await advance(ctx, s)));
  } else if (a === "verifyStop") {
    if (s.run) {
      s.notice = runSummary(s.run, pendingUnchecked(s).length);
      s.run = null;
    }
  } else if (a === "acceptHints") {
    s.same = { ...s.same };
    for (const { g, x } of doubts(s)) {
      const v = s.hints[x.key]?.[0];
      if (s.same[x.key] !== undefined || !(v >= 0)) continue;
      for (const y of g.games) if (y.sub === x.sub) s.same[y.key] = v === 1;
    }
    await save(ctx, "same", s.same);
    s.notice = t("Suggestions accepted. Review them in \"Show answered\"; to tag the duplicates, press \"Mark as duplicates\" on Home.", "Sugerencias aceptadas. Puedes revisarlas en «Ver ya respondidos»; para marcar los duplicados, pulsa «Marcar como duplicados» en Inicio.");
    s.nLose = undefined;
  } else if (a === "acceptAll") {
    s.same = { ...s.same };
    for (const { g, x } of doubts(s)) {
      if (s.same[x.key] !== undefined) continue;
      for (const y of g.games) if (y.sub === x.sub) s.same[y.key] = true;
    }
    await save(ctx, "same", s.same);
    s.nLose = undefined;
  } else if (a === "applyAll") {
    const { losers } = await split(cache.groups, s.decisions, s.priority, s.opts, s.same, s.apart);
    try {
      const n = await applyMarks(ctx, losers);
      s.notice = t(
        `${n} games are now marked "${CAT}". Nothing was hidden. To hide them, press "Directly hide games".`,
        `${n} juegos quedaron marcados como «${CAT}». No se ocultó nada. Para ocultarlos, pulsa «Ocultar juegos directamente».`);
      try { await ctx.call("ui.notify", { message: t(`Done: ${n} games marked "${CAT}".`, `Listo: ${n} juegos marcados como «${CAT}».`) }); } catch (e) { }
    } catch (e) { s.error = String(e?.message || e).slice(0, 3500); }
    s.view = "home";
  } else if (a === "toggleUnhideAll") {
    s.unhideAll = !s.unhideAll;
  } else if (a === "hideDups") {
    try {
      s.priority = await scan(ctx, s.opts, s.priority, s.words, s.mode, s.same);
      await saveCache(ctx);
      s.nLose = undefined;
      const { losers } = await split(cache.groups, s.decisions, s.priority, s.opts, s.same, s.apart);
      const n = await hideDetected(ctx, losers);
      s.notice = n
        ? t(`${n} duplicates are now hidden. Nothing was deleted. `, `${n} duplicados quedaron ocultos. No se borró nada. `) + unhideHelp()
        : t("No visible duplicates to hide.", "No hay duplicados visibles que ocultar.");
    } catch (e) { s.error = String(e?.message || e).slice(0, 500); }
    s.view = "home";
  } else if (a === "reset") {
    s.run = null;
    try {
      const { n, shown } = await resetAll(ctx, s);
      s.priority = await scan(ctx, s.opts, s.priority, s.words, s.mode, s.same);
      await saveCache(ctx);
      try { await ctx.call("ui.notify", { message: t(`Reverted: "${CAT}" removed from ${n} games, ${shown} shown again.`, `Revertido: se quitó «${CAT}» de ${n} juegos y ${shown} volvieron a mostrarse.`) }); } catch (e) { }
    } catch (e) { s.error = String(e?.message || e).slice(0, 500); }
    s.nLose = undefined; s.page = 0; s.idx = 0;
    s.view = "home";
  } else if (a === "hidden") {
    s.view = "hidden"; s.page = 0;
  } else if (a === "toggleReviewed") {
    s.showReviewed = !s.showReviewed; s.page = 0;
  } else if (a.startsWith("hidKeep:") || a.startsWith("hidUndo:")) {
    s.hiddenOk = { ...s.hiddenOk };
    const key = a.slice(a.indexOf(":") + 1);
    if (a.startsWith("hidKeep:")) s.hiddenOk[key] = true; else delete s.hiddenOk[key];
    await save(ctx, "hiddenOk", s.hiddenOk);
  } else if (a.startsWith("hidShow:")) {
    const gameKey = a.slice(a.indexOf(":") + 1);
    try {
      await ctx.call("games.applyBatch", { changes: [{ gameKey, hidden: false, removeCategories: CATS }] });
      s.apart = { ...s.apart, ...(await sget(ctx, "apart")), [gameKey]: true };
      if (hiddenList) hiddenList = hiddenList.filter((x) => x.h.key !== gameKey);
      await save(ctx, "apart", s.apart);
      await save(ctx, "hiddenByUs", ((await sget(ctx, "hiddenByUs")) || []).filter((k) => k !== gameKey));
      s.hiddenOk = { ...s.hiddenOk }; delete s.hiddenOk[gameKey];
      await save(ctx, "hiddenOk", s.hiddenOk);
      s.notice = t("The game is visible again and will not be tagged as a duplicate. Scan again to refresh the other tabs.", "El juego vuelve a verse y ya no se marcará como duplicado. Analiza de nuevo para actualizar las demás pestañas.");
      s.nLose = undefined;
    } catch (e) { s.error = String(e?.message || e).slice(0, 500); }
  } else if (a === "report") {
    await ctx.call("files.saveAs", { suggestedName: t("duplicates.md", "duplicados.md"), text: await report(cache.groups, s.decisions, s.priority, s.opts, s.same, s.apart) });
  }

  if (/^(keep:|same:|diff:)/.test(a)) s.nLose = undefined;
  if (s.view === "home" && (s.nLose === undefined || /^(up:|down:|top:|setOrder|sortAZ|toggle:|keep:|same:|diff:|applyAll|reset)/.test(a)))
    s.nLose = (await split(cache.groups, s.decisions, s.priority, s.opts, s.same, s.apart)).losers.length;
  if (s.view === "maybe") {
    const n = doubts(s).filter((d) => (s.same[d.x.key] === undefined) !== !!s.answered).length;
    s.page = Math.max(0, Math.min(s.page || 0, Math.ceil(n / PER_PAGE) - 1));
  }
  const views = { review: viewReview, maybe: viewMaybe };
  const surf = s.view === "hidden" ? await viewHidden(s, ctx) : (views[s.view] || viewHome)(s);
  return { surface: surf, state: s, effects };
}
