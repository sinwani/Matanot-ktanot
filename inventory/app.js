import { firebaseStore, demoStore, newId, ADMIN_EMAIL } from './store.js';
import { SELF, isKit, partsOf, qtyOf, cellOf, assemble, shopping, branchPlan } from './logic.js';
import { CATS, LOCATIONS, ITEMS, HAVE } from './seed.js';

const $ = s => document.querySelector(s);
const app = $('#app'), dlg = $('#dlg');
// כל טקסט שמגיע ממשתמש עובר כאן לפני שהוא נכנס לעמוד, כדי שלא יוכל להפוך לקוד.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';
const money = n => '₪' + Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 });
const cleanName = s => String(s || '').replace(/[^\u0000-\u05FF\u2010-\u201F]/gu, '').replace(/\s+/g, ' ').trim();

const S = { me: null, raw: {}, locations: [], items: [], stock: {}, log: [], users: [], ready: false, dataError: null };
const ui = { tab: 'stock', q: '', cat: '', missing: false, open: new Set(), shut: new Set(), auth: 'login', logLoc: '', shopBy: 'all', pq: '', stores: new Set() };
let store, unwatch = null, draft = null;

const params = new URLSearchParams(location.search);
const mode = window.INVENTORY_DEMO || params.get('demo');

// ───────── הפעלה ─────────
(async () => {
  try {
    store = mode ? demoStore({ autoLogin: mode !== 'login' }) : await firebaseStore();
  } catch (e) {
    console.error(e);
    app.innerHTML = '<p class="center">העמוד לא נטען. בדקו את החיבור לאינטרנט ורעננו.</p>';
    return;
  }
  if (mode) await demoFill();
  store.onUser(me => {
    S.me = me;
    if (me?.status === 'ok') { if (!unwatch) unwatch = store.watch(onData, onDataErr); }
    else { unwatch?.(); unwatch = null; S.ready = false; S.raw = {}; S.dataError = null; if (dlg.open) dlg.close(); }
    render();
  });
})();

function onData(name, docs) {
  S.raw[name] = docs;
  S.locations = (S.raw.locations || []).slice().sort((a, b) => a.order - b.order);
  S.items = (S.raw.items || []).filter(i => !i.archived).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  if (name === 'stock') S.stock = Object.fromEntries(docs.map(d => [d.id, d]));
  S.log = S.raw.log || []; S.users = S.raw.users || [];
  S.ready = ['locations', 'items', 'stock', 'log', 'users'].every(k => S.raw[k]);
  if (S.ready) render();
}
function onDataErr(e) { console.error(e); S.dataError = e; render(); }

const loc = id => S.locations.find(l => l.id === id);
const item = id => S.items.find(i => i.id === id);
const wh = () => S.locations.find(l => l.kind === 'warehouse');
// התו \u200F (סימן כיוון עברי, לא נראה) מונע משם באנגלית כמו TAKI לבלבל את סדר המילים במשפט.
const partLabel = (it, p) => (p.id === SELF ? it.name : `${p.name} (${it.name})`) + '\u200F';

// שמירה: מראה הודעה, ותופס תקלות במקום אחד.
async function save(op, okMsg) {
  try {
    await store.commit({ ...op, me: S.me });
    if (okMsg) toast(okMsg);
    return true;
  } catch (e) {
    console.error(e);
    toast(e.code === 'negative' ? 'אין מספיק מלאי. ייתכן שמישהו עדכן בינתיים, בדקו שוב.'
      : e.code === 'permission-denied' ? 'אין הרשאה לשמור. צריך להתחבר מחדש או לקבל אישור.'
      : 'לא נשמר. בדקו את החיבור לאינטרנט ונסו שוב.');
    return false;
  }
}
let tT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tT); tT = setTimeout(() => t.classList.remove('on'), 3500); }

// ───────── מסכים ─────────
function render() {
  const me = S.me;
  if (!me) return renderAuth();
  if (me.status !== 'ok') return renderWaiting();
  if (S.dataError) { app.innerHTML = `<p class="center">הנתונים לא נטענו (${esc(S.dataError.code || '')}).<br><button class="btn" data-a="reload">לנסות שוב</button> <button class="link" data-a="logout">יציאה</button></p>`; return; }
  if (!S.ready) { app.innerHTML = '<p class="center muted">טוען את המלאי...</p>'; return; }
  const pend = S.users.filter(u => u.status === 'pending').length;
  const tabs = [['stock', 'מלאי'], ['shop', 'קניות'], ['prices', 'מחירון'], ['log', 'יומן'], ['branches', 'סניפים'], ['users', 'מנהלים', pend]];
  const box = $('.tbl-box'), keep = box && [box.scrollTop, box.scrollLeft], foc = document.activeElement?.id, sel = document.activeElement?.selectionStart;
  app.innerHTML = `${store.demo ? '<div class="demo-bar">הדגמה. אפשר ללחוץ על הכול, שום דבר לא נשמר</div>' : ''}
  <header class="top"><div class="top-in"><div class="brand">המלאי של <b>מתנות קטנות</b></div><span class="small muted">${esc(me.name)}</span><button class="link small" data-a="logout">יציאה</button></div>
  <nav class="tabs">${tabs.map(([k, n, b]) => `<button class="tab ${ui.tab === k ? 'on' : ''}" data-a="tab" data-k="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${n}${b ? `<span class="badge">${b}</span>` : ''}</button>`).join('')}</nav></header>
  <main class="wrap">${S.locations.length ? { stock: vStock, shop: vShop, prices: vPrices, log: vLog, branches: vBranches, users: vUsers }[ui.tab]() : vEmpty()}</main>`;
  if (keep && $('.tbl-box')) [$('.tbl-box').scrollTop, $('.tbl-box').scrollLeft] = keep;
  if (foc && foc !== 'dlg') { const f = document.getElementById(foc); if (f && app.contains(f)) { f.focus(); try { f.setSelectionRange(sel, sel); } catch { /* לא שדה טקסט */ } } }
}

function vEmpty() {
  return `<div class="card center"><h2>המערכת ריקה</h2><p style="margin:.7rem 0 1.2rem">הטעינה הראשונית מכניסה את הקטלוג, את שלושת הסניפים ואת המחסן, ומה שיש בכל סניף לפי אתר ההשאלות. האתר עצמו לא משתנה.</p><button class="btn" data-a="seed">טעינה ראשונית</button></div>`;
}

// ── מלאי ──
function vStock() {
  return `<div class="tools"><input id="q" type="search" placeholder="חיפוש פריט או חלק" aria-label="חיפוש" value="${esc(ui.q)}">
    <select id="cat" aria-label="קטגוריה"><option value="">כל הקטגוריות</option>${CATS.map(c => `<option ${ui.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <button class="toggle" data-a="missing" aria-pressed="${ui.missing}">רק חסרים</button>
    <button class="btn" data-a="transfer">העברה</button><button class="btn ghost" data-a="new-item">פריט חדש</button></div>
    <div class="tbl-box">${tableHtml()}</div>`;
}
function tableHtml() {
  const q = ui.q.trim().toLowerCase();
  const rows = S.items.filter(it => (!ui.cat || it.cat === ui.cat) && (!q || it.name.toLowerCase().includes(q) || partsOf(it).some(p => p.name.toLowerCase().includes(q))));
  const cells = new Map(rows.map(it => [it.id, S.locations.map(l => cellOf(S.stock, l.id, it))]));
  const bad = it => cells.get(it.id).some((c, i) => S.locations[i].kind !== 'warehouse' && c.status === 'miss');
  const shown = ui.missing ? rows.filter(bad) : rows;
  const head = S.locations.map(l => {
    if (l.kind === 'warehouse') return `<th>${esc(l.name)}<small>&nbsp;</small></th>`;
    const n = S.items.filter(it => cellOf(S.stock, l.id, it).status === 'miss').length;
    return `<th>${esc(l.name)}<small class="${n ? 'bad' : ''}">${n ? `חסרים ${n}` : 'מלא'}${l.status === 'planned' ? ' · מתוכנן' : ''}</small></th>`;
  }).join('');
  let body = '';
  for (const cat of [...CATS, ...new Set(shown.map(i => i.cat).filter(c => !CATS.includes(c)))]) {
    const list = shown.filter(i => i.cat === cat); if (!list.length) continue;
    // קטגוריה סגורה מציגה רק את הכותרת. בזמן חיפוש הכול פתוח, כדי שתוצאה לא תוסתר.
    const shut = !q && ui.shut.has(cat), nBad = list.filter(bad).length;
    body += `<tr class="cat"><td colspan="${S.locations.length + 1}"><button data-a="cat" data-c="${esc(cat)}" aria-expanded="${!shut}"><i>◀</i>${esc(cat || 'בלי קטגוריה')}<small>${list.length} פריטים${nBad ? `, <b>${nBad} עם חוסר</b>` : ''}</small></button></td></tr>`;
    if (shut) continue;
    for (const it of list) {
      const kit = isKit(it), open = kit && (ui.open.has(it.id) || (q && !it.name.toLowerCase().includes(q)));
      body += `<tr class="${bad(it) ? 'bad' : ''}"><td><div class="nm">${kit ? `<button class="open" data-a="open" data-i="${it.id}" aria-expanded="${!!open}" aria-label="פירוט החלקים"><i>◀</i></button>` : ''}<button class="t" data-a="edit-item" data-i="${it.id}">${esc(it.name)}</button></div></td>
      ${S.locations.map((l, i) => cellTd(it, l, cells.get(it.id)[i])).join('')}</tr>`;
      if (open) for (const p of it.parts) body += `<tr class="sub"><td>${esc(p.name)}</td>${S.locations.map((l, i) => {
        const r = cells.get(it.id)[i].rows.find(x => x.part.id === p.id);
        return td(it, l, r.missing ? 'miss' : (r.have || r.need ? '' : 'none'), r.have || r.need ? r.have : '–', r.need ? `מתוך ${r.need}` : '');
      }).join('')}</tr>`;
    }
  }
  return `<table><thead><tr><th>פריט</th>${head}</tr></thead><tbody>${body || `<tr><td colspan="${S.locations.length + 1}" style="padding:2rem;text-align:center">${ui.missing && !q ? 'לא חסר כלום' : 'לא נמצאו פריטים'}</td></tr>`}</tbody></table>`;
}
const td = (it, l, cls, big, small) => `<td class="${l.kind === 'warehouse' ? 'wh' : ''}"><button class="cell ${cls}" data-a="cell" data-i="${it.id}" data-l="${l.id}" aria-label="${esc(it.name)}, ${esc(l.name)}: ${big === '–' ? 'אין' : big} ${esc(small)}"><b>${big}</b>${small ? `<small>${esc(small)}</small>` : ''}</button></td>`;
function cellTd(it, l, c) {
  if (c.status === 'none') return td(it, l, 'none', '–', '');
  let small = c.target ? `מתוך ${c.target}` : '';
  if (isKit(it)) {
    // ערכה שחלק ממנה קיים: אומרים כמה חלקים חסרים, ולא רק "0 מתוך 1"
    if (c.missing.length && c.any) small = c.missing.length === 1 ? 'חסר חלק אחד' : `חסרים ${c.missing.length} חלקים`;
    else if (l.kind === 'warehouse' && !c.target) small = c.rows.some(r => r.have > c.have * r.part.per) ? 'ועוד חלקים' : 'שלמות';
  }
  return td(it, l, c.status === 'miss' ? 'miss' : '', c.have, small);
}

// ── קניות ──
// שורה אחת קצרה לכל דבר: סימון "נקנה", שם וכמות. כל שאר הפרטים נפתחים בלחיצה.
const shopKey = r => r.item.id + '|' + r.part.id;
function vShop() {
  const all = shopping(S), buy = all.filter(r => r.buy), move = all.filter(r => r.fromWh);
  const name = r => partLabel(r.item, r.part);
  let list;
  if (ui.shopBy === 'store') {
    const g = new Map();
    for (const r of buy) { const k = r.options[0]?.store || ''; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
    list = [...g].sort((x, y) => (x[0] === '') - (y[0] === '') || y[1].length - x[1].length)
      .map(([k, rows]) => `<details class="store" data-store="${esc(k)}" ${ui.stores.has(k) ? 'open' : ''}><summary>${esc(k || 'לא רשום איפה קונים')}<span class="num">${rows.length}</span></summary>${rows.map(shopRow).join('')}</details>`).join('');
  } else list = buy.slice().sort((x, y) => name(x).localeCompare(name(y), 'he')).map(shopRow).join('');
  const tab = (k, n) => `<button class="tab ${ui.shopBy === k ? 'on' : ''}" data-a="shop-by" data-k="${k}" aria-pressed="${ui.shopBy === k}">${n}</button>`;
  return `<div class="shop-h">${buy.length ? `<div class="seg">${tab('all', 'רשימה אחת')}${tab('store', 'לפי חנות')}</div><button class="link small" data-a="copy-shop">העתקה</button>` : ''}</div>
  ${buy.length ? `<div class="card slim">${list}</div>` : '<div class="card center"><h3>אין מה לקנות</h3></div>'}
  ${move.length ? `<details class="card slim store" data-store="#move" ${ui.stores.has('#move') ? 'open' : ''}><summary>יש כבר במחסן, רק להעביר<span class="num">${move.length}</span></summary>${move.map(r => `<div class="sr"><button class="n" data-a="transfer" data-i="${r.item.id}" data-k="${r.part.id}" data-l="${r.where[0].loc.id}">${shopName(r)}</button><b class="num">${r.fromWh}</b></div>`).join('')}</details>` : ''}`;
}
// מחירון: טבלה פשוטה של כל המוצרים. מוצר שנמכר בכמה חנויות מקבל שורה לכל חנות.
function vPrices() {
  return `<input id="pq" type="search" placeholder="חיפוש מוצר או חנות" aria-label="חיפוש במחירון" value="${esc(ui.pq)}"><div class="tbl-box prices">${pricesHtml()}</div>`;
}
function pricesHtml() {
  const q = ui.pq.trim().toLowerCase();
  const rows = S.items.flatMap(it => partsOf(it).flatMap(p => (p.buy?.length ? p.buy : [null]).map(o => ({ r: { item: it, part: p }, o, name: partLabel(it, p) }))))
    .filter(x => !q || `${x.name} ${x.o?.store || ''} ${x.o?.product || ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return `<table><thead><tr><th>מוצר</th><th>איפה קונים</th><th>מחיר</th></tr></thead><tbody>${rows.map(({ r, o }) => { const u = safeUrl(o?.url), n = esc(o?.store || (u ? 'קישור' : '–')); return `<tr><td><button class="n" data-a="edit-item" data-i="${r.item.id}">${shopName(r)}</button></td><td>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${n}</a>` : n}</td><td class="num">${o?.price != null ? money(o.price) : '–'}</td></tr>`; }).join('') || '<tr><td colspan="3">לא נמצא</td></tr>'}</tbody></table>`;
}
const shopName = r => r.part.id === SELF ? esc(r.item.name) : `${esc(r.part.name)} <span class="kit">${esc(r.item.name.split(' - ')[0])}</span>`;
function shopRow(r) {
  return `<div class="sr"><button class="ck" data-a="bought" data-i="${r.item.id}" data-k="${r.part.id}" data-n="${r.buy}" aria-label="קניתי: ${esc(partLabel(r.item, r.part))}"></button><button class="n" data-a="shop-info" data-r="${esc(shopKey(r))}">${shopName(r)}</button><b class="num">${r.buy}</b></div>`;
}
function dShopInfo(key) {
  const r = shopping(S).find(x => shopKey(x) === key); if (!r) return;
  openDlg(esc(partLabel(r.item, r.part)), `<div class="line"><div class="grow">לקנות</div><b class="num">${r.buy}</b></div>
    ${r.where.map(w => `<div class="line"><div class="grow">חסר ב${esc(w.loc.name)}</div><b class="num">${w.missing}</b></div>`).join('')}${r.inWh ? `<div class="line"><div class="grow">יש במחסן</div><b class="num">${r.inWh}</b></div>` : ''}
    <h3 style="margin-top:.9rem">איפה קונים</h3>${r.options.map(o => `<div class="line"><div>${optHtml(o)}</div></div>`).join('') || '<p class="muted">עוד לא רשום.</p>'}`,
    `<button type="button" class="btn" data-a="bought" data-i="${r.item.id}" data-k="${r.part.id}" data-n="${r.buy}">קניתי</button><button type="button" class="btn ghost" data-a="edit-item" data-i="${r.item.id}">עריכת הפריט</button>`);
}
function optHtml(o) {
  const u = safeUrl(o.url), n = esc(o.store || 'קישור');
  return `<span class="opt">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${n}</a>` : n}${o.product ? `, ${esc(o.product)}` : ''}${o.price != null ? ` <span class="price">${money(o.price)}</span>` : ''}</span>`;
}

// ── יומן ──
function vLog() {
  const list = S.log.filter(e => !ui.logLoc || (e.locs || []).includes(ui.logLoc));
  return `<div class="tools"><h2 class="grow">יומן שינויים</h2><select id="logloc" aria-label="סינון לפי מקום"><option value="">כל המקומות</option>${S.locations.map(l => `<option value="${l.id}" ${ui.logLoc === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
  <div class="card">${list.map(e => { const d = e.at?.toDate ? e.at.toDate() : e.at; return `<div class="log"><time>${d ? `${d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })}<br>${d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : ''}</time><div><strong>${esc(e.who)}</strong><div>${esc(e.text)}</div></div></div>`; }).join('') || '<p class="center muted">עוד אין שינויים</p>'}</div>`;
}

// ── סניפים ──
function vBranches() {
  return `<div class="sum"><h2 class="grow">סניפים</h2><button class="btn" data-a="new-branch">סניף חדש</button></div>
  ${S.locations.map(l => {
    const miss = S.items.filter(it => cellOf(S.stock, l.id, it).status === 'miss').length;
    const kits = l.kind === 'warehouse' ? S.items.filter(isKit).map(it => ({ it, a: assemble(S.stock, l.id, it) })).filter(x => x.a.any) : [];
    return `<div class="card"><div class="row"><h3 class="grow">${esc(l.name)}</h3><button class="btn ghost sm" data-a="rename" data-l="${l.id}">שינוי שם</button></div>
    <p class="muted">${l.kind === 'warehouse' ? 'המחסן המרכזי' : l.status === 'planned' ? 'סניף מתוכנן, המלאי עוד לא הועבר' : miss ? `חסרים ${miss} פריטים` : 'לא חסר כלום'}</p>
    ${kits.length ? `<div style="margin-top:.6rem"><strong>ערכות שאפשר להרכיב מהמחסן</strong>${kits.map(({ it, a }) => `<div class="line"><b class="num" style="font-size:1.3rem;width:2rem;text-align:center">${a.sets}</b><div class="grow">${esc(it.name)}<span class="opt">לערכה הבאה חסר: ${a.blockers.map(b => `${esc(b.part.name)} (${b.missing})`).join(', ')}</span></div></div>`).join('')}</div>` : ''}
    ${l.status === 'planned' ? `<div class="row" style="margin-top:.7rem"><button class="btn" data-a="plan" data-l="${l.id}">התוכנית וההעברה</button><button class="btn red" data-a="cancel-branch" data-l="${l.id}">ביטול הסניף</button></div>` : ''}</div>`;
  }).join('')}`;
}

// ── מנהלים ──
function vUsers() {
  const st = { pending: 'ממתין לאישור', ok: 'מאושר', blocked: 'חסום' };
  const list = S.users.slice().sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || a.name.localeCompare(b.name, 'he'));
  return `<h2>מנהלים</h2><p class="muted" style="margin:.3rem 0 1rem">מנהל חדש נכנס לכתובת הזאת, לוחץ על "פתיחת חשבון", ומופיע כאן עד שמישהו מאשר אותו. לאשר רק מי שמכירים.</p>
  <div class="card">${list.map(u => `<div class="line"><div class="grow"><strong>${esc(u.name)}</strong><span class="opt">${esc(u.email)} · ${st[u.status] || ''}</span></div>
    ${u.status !== 'ok' ? `<button class="btn sm" data-a="user" data-u="${u.id}" data-s="ok">אישור</button>` : ''}${u.status !== 'blocked' && u.id !== S.me.uid ? `<button class="btn red sm" data-a="user" data-u="${u.id}" data-s="blocked">${u.status === 'pending' ? 'דחייה' : 'חסימה'}</button>` : ''}</div>`).join('') || '<p class="center muted">עוד אין מנהלים רשומים</p>'}</div>`;
}

// ── כניסה ──
function renderAuth() {
  const m = ui.auth;
  app.innerHTML = `<div class="login"><img src="${window.INVENTORY_LOGO || '../logo.gif'}" alt=""><h1>המלאי של מתנות קטנות</h1>
  <form class="card" id="authform" data-m="${m}">
    <h3>${{ login: 'כניסת מנהלים', register: 'פתיחת חשבון', admin: 'כניסת ניהול ראשי' }[m]}</h3>
    ${m === 'register' ? '<label class="f"><span>שם מלא</span><input name="name" required maxlength="60" autocomplete="name"></label>' : ''}
    ${m !== 'admin' ? '<label class="f"><span>אימייל</span><input name="email" type="email" required dir="ltr" autocomplete="email"></label>' : '<p class="small muted" style="margin-bottom:.6rem">הסיסמה של פאנל הניהול באתר ההשאלות</p>'}
    <label class="f"><span>סיסמה${m === 'register' ? ', לפחות 8 תווים' : ''}</span><input name="pass" type="password" required ${m === 'register' ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"'} dir="ltr"></label>
    <p class="err" role="alert"></p><button class="btn full">${m === 'register' ? 'פתיחת חשבון' : 'כניסה'}</button></form>
  <div style="text-align:center">${m === 'login' ? '<button class="link" data-a="auth" data-m="register">פתיחת חשבון</button><button class="link" data-a="reset">שכחתי סיסמה</button><button class="link" data-a="auth" data-m="admin">ניהול ראשי</button>' : '<button class="link" data-a="auth" data-m="login">חזרה לכניסה רגילה</button>'}</div></div>`;
}
function renderWaiting() {
  const t = { pending: ['החשבון נפתח', 'עכשיו צריך שמנהל קיים יאשר אותך. ברגע שיאשרו, העמוד הזה ייפתח לבד.'], blocked: ['אין גישה', 'החשבון הזה נחסם. אפשר לפנות למנהל אחר.'], error: ['לא הצלחנו לבדוק את החשבון', 'נסו לרענן את העמוד.'], nodoc: ['עוד צעד אחד', 'איך קוראים לך? השם יופיע ביומן השינויים.'] }[S.me.status];
  app.innerHTML = `<div class="login"><img src="${window.INVENTORY_LOGO || '../logo.gif'}" alt=""><div class="card center" style="padding:1.5rem"><h2>${t[0]}</h2><p style="margin:.6rem 0 1rem">${t[1]}</p>${S.me.status === 'nodoc' ? '<form id="nameform"><input name="name" required maxlength="60" aria-label="שם מלא"><button class="btn full" style="margin-top:.6rem">בקשת גישה</button></form>' : ''}<button class="link" data-a="logout">יציאה</button></div></div>`;
}

// ───────── חלונות ─────────
function openDlg(title, body, foot = '') {
  dlg.innerHTML = `<form method="dialog" novalidate><div class="d-h"><h2>${title}</h2><button type="button" class="x" data-a="close" aria-label="סגירה">✕</button></div><div class="d-b">${body}</div>${foot ? `<div class="d-f">${foot}</div>` : ''}</form>`;
  if (!dlg.open) dlg.showModal();
}
const stepper = (name, v, max = 9999, label = '') => `<div class="step"><button type="button" data-a="step" data-d="-1" aria-label="פחות">−</button><input type="number" inputmode="numeric" min="0" max="${max}" name="${name}" value="${v}" aria-label="${esc(label)}"><button type="button" data-a="step" data-d="1" aria-label="עוד">+</button></div>`;
const num = n => { const v = Math.floor(Number(dlg.querySelector(`[name="${n}"]`)?.value)); return Number.isFinite(v) && v >= 0 ? v : 0; };
let onOk = null;
const REASONS = ['נשבר', 'אבד', 'הגיע חדש', 'תיקון ספירה'];

// עדכון כמות של פריט במיקום אחד
function dCell(itId, lId) {
  const it = item(itId), l = loc(lId), c = cellOf(S.stock, lId, it), w = wh();
  const fill = l.kind === 'warehouse' || !w ? [] : c.rows.map(r => ({ r, n: Math.min(r.missing, qtyOf(S.stock, w.id, itId, r.part.id)) })).filter(x => x.n);
  const a = isKit(it) && l.kind === 'warehouse' && c.any ? assemble(S.stock, lId, it) : null;
  openDlg(`${esc(it.name)}<div class="small muted" style="font-weight:400">${esc(l.name)}</div>`, `
    ${a ? `<div class="note">אפשר להרכיב ${a.sets === 1 ? 'ערכה שלמה אחת' : `${a.sets} ערכות שלמות`}. לערכה הבאה חסר: ${a.blockers.map(b => `${esc(b.part.name)} (${b.missing})`).join(', ')}</div>` : ''}
    <h3>כמה יש</h3>
    ${c.rows.map((r, i) => `<div class="line"><div class="grow">${isKit(it) ? esc(r.part.name) : 'יחידות'}${r.need ? `<span class="opt">צריך ${r.need}${r.missing ? `, <b style="color:var(--red)">חסר ${r.missing}</b>` : ''}</span>` : ''}</div>${stepper('q' + i, r.have, 9999, r.part.name)}</div>`).join('')}
    <p style="margin-top:.8rem">מה קרה?</p><div class="chips">${REASONS.map(x => `<label><input type="radio" name="why" value="${x}"><span>${x}</span></label>`).join('')}</div>
    ${fill.length ? `<div class="note"><strong>יש במחסן:</strong> ${fill.map(x => `${esc(x.r.part.id === SELF ? it.name : x.r.part.name)} (${x.n})`).join(', ')}<br><button type="button" class="btn sm" style="margin-top:.5rem" data-a="fill" data-i="${itId}" data-l="${lId}">להשלים מהמחסן</button></div>` : ''}
    <div class="line" style="margin-top:.8rem;border-top:1px solid var(--border)"><div class="grow">${l.kind === 'warehouse' ? 'כמה לשמור תמיד במחסן' : `כמה ${isKit(it) ? 'ערכות ' : ''}צריך שיהיו כאן`}</div>${stepper('target', c.target, 99, 'יעד')}</div>`,
    '<button class="btn" value="ok">שמירה</button>');
  onOk = async () => {
    const why = dlg.querySelector('[name=why]:checked')?.value || 'עדכון', stock = [], txt = [];
    c.rows.forEach((r, i) => {
      const v = num('q' + i), delta = v - r.have; if (!delta) return;
      stock.push({ loc: lId, item: itId, key: r.part.id, delta });
      txt.push(`${partLabel(it, r.part)} מ-${r.have} ל-${v}`);
    });
    const t = num('target');
    if (t !== c.target) { stock.push({ loc: lId, item: itId, target: t }); txt.push(`הכמות הדרושה של ${it.name} מ-${c.target} ל-${t}`); }
    if (!stock.length) return true;
    return save({ stock, log: { type: 'update', locs: [lId], text: `${l.name}, ${why}: ${txt.join('; ')}` } }, 'נשמר');
  };
}

async function fillFromWh(itId, lId) {
  const it = item(itId), w = wh(), l = loc(lId), stock = [], txt = [];
  for (const r of cellOf(S.stock, lId, it).rows) {
    const n = Math.min(r.missing, qtyOf(S.stock, w.id, itId, r.part.id)); if (!n) continue;
    stock.push({ loc: w.id, item: itId, key: r.part.id, delta: -n }, { loc: lId, item: itId, key: r.part.id, delta: n });
    txt.push(`${n} ${partLabel(it, r.part)}`);
  }
  if (stock.length && await save({ stock, log: { type: 'move', locs: [w.id, lId], text: `העברה מ${w.name} ל${l.name}: ${txt.join(', ')}` } }, 'הועבר')) dlg.close();
}

// העברה בין שני מקומות
function dTransfer(p = {}) {
  draft = { item: p.i || '', key: p.k || '', from: p.from || wh()?.id, to: p.l || '', n: p.n || 1 };
  drawTransfer();
}
function drawTransfer() {
  const d = draft, it = d.item && item(d.item);
  const locOpts = sel => `<option value="">בחירה</option>${S.locations.map(l => `<option value="${l.id}" ${sel === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}`;
  const avail = !it || !d.from ? 0 : d.key ? qtyOf(S.stock, d.from, it.id, d.key) : cellOf(S.stock, d.from, it).have;
  d.n = Math.max(1, Math.min(d.n, avail || 1));
  openDlg('העברת פריט', `
    <label class="f"><span>פריט</span><select name="t-item"><option value="">בחירה</option>${CATS.map(c => `<optgroup label="${esc(c)}">${S.items.filter(i => i.cat === c).map(i => `<option value="${i.id}" ${d.item === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
    ${it && isKit(it) ? `<label class="f"><span>מה מעבירים</span><select name="t-key"><option value="">ערכה שלמה</option>${it.parts.map(x => `<option value="${x.id}" ${d.key === x.id ? 'selected' : ''}>רק ${esc(x.name)}</option>`).join('')}</select></label>` : ''}
    <div class="row" style="flex-wrap:nowrap"><label class="f grow"><span>מאיפה</span><select name="t-from">${locOpts(d.from)}</select></label><label class="f grow"><span>לאן</span><select name="t-to">${locOpts(d.to)}</select></label></div>
    ${it && d.from ? `<div class="line"><div class="grow">כמה<span class="opt">יש ב${esc(loc(d.from).name)}: ${avail}</span></div>${stepper('t-n', avail ? d.n : 0, avail, 'כמות')}</div>` : ''}<p class="err" role="alert">${d.from && d.from === d.to ? 'צריך לבחור שני מקומות שונים' : ''}</p>`,
    `<button class="btn" value="ok" ${it && avail && d.to && d.from && d.from !== d.to ? '' : 'disabled'}>העברה</button>`);
  onOk = () => {
    const n = num('t-n'); if (!n || n > avail) { toast(`אפשר להעביר עד ${avail}`); return false; }
    const parts = partsOf(it).filter(x => !d.key || x.id === d.key || x.id === SELF);
    const stock = parts.flatMap(x => { const k = d.key ? n : n * x.per; return [{ loc: d.from, item: it.id, key: x.id, delta: -k }, { loc: d.to, item: it.id, key: x.id, delta: k }]; });
    const what = d.key && d.key !== SELF ? partLabel(it, parts[0]) : it.name + '\u200F';
    return save({ stock, log: { type: 'move', locs: [d.from, d.to], text: `העברה מ${loc(d.from).name} ל${loc(d.to).name}: ${n} ${what}` } }, 'הועבר');
  };
}

function dBought(itId, key, n) {
  const it = item(itId), p = partsOf(it).find(x => x.id === key), w = wh();
  openDlg('קניתי', `<p>${esc(partLabel(it, p))}</p><div class="line"><div class="grow">כמה נקנו<span class="opt">ייכנס ל${esc(w.name)}</span></div>${stepper('b-n', n, 9999, 'כמות')}</div>`, `<button class="btn" value="ok">הוספה ל${esc(w.name)}</button>`);
  onOk = () => { const k = num('b-n'); return !k || save({ stock: [{ loc: w.id, item: itId, key, delta: k }], log: { type: 'buy', locs: [w.id], text: `נקנה ונכנס ל${w.name}: ${k} ${partLabel(it, p)}` } }, 'נכנס למחסן'); };
}

// עריכת פריט: שם, חלקים, ואיפה קונים
function dItem(id) {
  const it = id ? structuredClone(item(id)) : { name: '', cat: CATS[0], std: 1, note: '', buy: [], parts: [] };
  draft = { id, it, orig: id ? item(id) : null }; draft.it.parts ||= []; draft.it.buy ||= []; drawItem();
}
const optEd = (path, list) => `${list.map((o, i) => `<div class="opt-ed"><input data-p="${path}.${i}.store" value="${esc(o.store)}" placeholder="חנות" aria-label="חנות"><input data-p="${path}.${i}.price" type="number" step="0.01" min="0" value="${o.price ?? ''}" placeholder="מחיר" aria-label="מחיר, לא חובה"><button type="button" data-a="del-opt" data-p="${path}.${i}" aria-label="הסרת החנות">✕</button><input class="w" data-p="${path}.${i}.product" value="${esc(o.product)}" placeholder="דגם או הערה" aria-label="דגם או הערה"><input class="w" dir="ltr" type="url" data-p="${path}.${i}.url" value="${esc(o.url)}" placeholder="https://" aria-label="קישור"></div>`).join('')}<button type="button" class="link small" data-a="add-opt" data-p="${path}">הוספת מקום קנייה</button>`;
function drawItem() {
  const { it, id } = draft;
  openDlg(id ? 'פרטי הפריט' : 'פריט חדש', `
    <label class="f"><span>שם</span><input data-p="name" value="${esc(it.name)}" maxlength="120"></label>
    <div class="row" style="flex-wrap:nowrap;align-items:flex-end"><label class="f grow"><span>קטגוריה</span><select data-p="cat">${CATS.map(c => `<option ${it.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label class="f grow"><span>כמה צריך בכל סניף חדש</span><input data-p="std" type="number" min="0" max="99" value="${it.std ?? 1}"></label></div>
    <label class="f"><span>הערה</span><input data-p="note" value="${esc(it.note)}" maxlength="400"></label>
    ${it.parts.length ? '' : `<h3>איפה קונים</h3>${optEd('buy', it.buy)}`}
    <h3 style="margin-top:.8rem">חלקי הערכה</h3><p class="small muted" style="margin-bottom:.5rem">${it.parts.length ? 'המלאי נספר לפי החלקים האלה.' : 'רק אם זו ערכה. אם מוסיפים חלקים, המלאי ייספר לפי כל חלק.'}</p>
    ${it.parts.map((p, i) => `<div class="part"><div class="row" style="flex-wrap:nowrap;align-items:flex-end"><label class="f grow"><span>חלק</span><input data-p="parts.${i}.name" value="${esc(p.name)}" maxlength="80"></label><label class="f" style="width:84px"><span>כמה בערכה</span><input data-p="parts.${i}.per" type="number" min="1" max="99" value="${p.per}"></label></div>${optEd(`parts.${i}.buy`, p.buy ||= [])}<button type="button" class="link small" style="color:var(--red)" data-a="del-part" data-n="${i}">הסרת החלק</button></div>`).join('')}
    <button type="button" class="btn ghost sm" data-a="add-part">הוספת חלק</button>
    ${id ? '' : `<h3 style="margin-top:1rem">כמה צריך בכל סניף קיים</h3>${S.locations.filter(l => l.kind !== 'warehouse').map(l => `<div class="line"><div class="grow">${esc(l.name)}</div>${stepper('nt-' + l.id, 1, 99, l.name)}</div>`).join('')}`}
    <p class="err" role="alert"></p>`,
    `<button class="btn" value="ok">שמירה</button>${id ? `<button type="button" class="btn red" data-a="archive" data-i="${id}">מחיקת הפריט</button>` : ''}`);
  onOk = saveItem;
}
function setPath(o, path, v) { const k = path.split('.'), last = k.pop(); const t = k.reduce((a, x) => a[x], o); t[last] = v; }
const getPath = (o, path) => path.split('.').reduce((a, x) => a[x], o);
async function saveItem() {
  const { it, id, orig } = draft, err = m => { dlg.querySelector('.err').textContent = m; return false; };
  it.name = it.name.trim(); if (!it.name) return err('חסר שם לפריט');
  if (S.items.some(x => x.id !== id && x.name === it.name)) return err('כבר יש פריט בשם הזה');
  if (it.parts.some(p => !p.name.trim())) return err('יש חלק בלי שם');
  const badUrl = [it.buy, ...it.parts.map(p => p.buy)].flat().find(o => o.url && !safeUrl(o.url)); if (badUrl) return err('קישור צריך להתחיל ב-https://');
  const clean = l => l.filter(o => o.store?.trim() || o.url).map(o => ({ store: (o.store || '').trim(), product: (o.product || '').trim(), url: o.url || '', price: o.price === '' || o.price == null ? null : Number(o.price) }));
  const data = { name: it.name, cat: it.cat, std: Math.max(0, Math.floor(+it.std || 0)), note: it.note || '', buy: clean(it.buy), parts: it.parts.map(p => ({ id: p.id, name: p.name.trim(), per: Math.max(1, Math.floor(+p.per || 1)), buy: clean(p.buy) })) };
  const nid = id || newId(), stock = [];
  if (!id) S.locations.filter(l => l.kind !== 'warehouse').forEach(l => { const t = num('nt-' + l.id); if (t) stock.push({ loc: l.id, item: nid, target: t }); });
  else {
    // פריט שהפך לערכה: כל יחידה שהייתה נחשבת ערכה שלמה. ולהפך: ערכה שהפכה לפריט פשוט.
    // חלק שנוסף לערכה קיימת מתחיל מאפס, כי אף אחד עוד לא ספר אותו.
    if (!isKit(orig) && data.parts.length) for (const l of S.locations) { const n = qtyOf(S.stock, l.id, id, SELF); if (n) { stock.push({ loc: l.id, item: id, key: SELF, delta: -n }); data.parts.forEach(p => stock.push({ loc: l.id, item: id, key: p.id, delta: n * p.per })); } }
    if (isKit(orig) && !data.parts.length) for (const l of S.locations) { const n = cellOf(S.stock, l.id, orig).have; if (n) stock.push({ loc: l.id, item: id, key: SELF, delta: n }); orig.parts.forEach(p => { const k = qtyOf(S.stock, l.id, id, p.id); if (k) stock.push({ loc: l.id, item: id, key: p.id, delta: -k }); }); }
  }
  return save({ stock, writes: [{ col: 'items', id: nid, data }], log: { type: 'item', locs: [], text: id ? `עדכון פרטי הפריט: ${data.name}` : `פריט חדש בקטלוג: ${data.name}` } }, 'נשמר');
}

function dConfirm(title, text, btn, fn, red) { openDlg(title, `<p>${text}</p>`, `<button class="btn ${red ? 'red' : ''}" value="ok">${btn}</button><button type="button" class="btn ghost" data-a="close">ביטול</button>`); onOk = fn; }

// סניף חדש, שלב 1: שם ורשימת יעדים
function dNewBranch() {
  openDlg('סניף חדש', `<label class="f"><span>שם הסניף</span><input name="bname" maxlength="40"></label><p class="err" role="alert"></p>
    <h3>מה הסניף צריך</h3><p class="small muted">בשלב הזה שום דבר לא זז מהמחסן.</p>
    ${CATS.map(c => { const l = S.items.filter(i => i.cat === c); return l.length ? `<p style="margin-top:.8rem;color:var(--teal-dark);font-weight:700">${esc(c)}</p>${l.map(i => `<div class="line"><div class="grow">${esc(i.name)}</div>${stepper('nb-' + i.id, i.std ?? 1, 99, i.name)}</div>`).join('')}` : ''; }).join('')}`,
    '<button class="btn" value="ok">להמשיך לתוכנית</button>');
  onOk = async () => {
    const name = dlg.querySelector('[name=bname]').value.trim(), err = m => { dlg.querySelector('.err').textContent = m; dlg.querySelector('[name=bname]').focus(); return false; };
    if (!name) return err('חסר שם לסניף'); if (S.locations.some(l => l.name === name)) return err('כבר יש סניף בשם הזה');
    const id = newId(), order = Math.max(0, ...S.locations.filter(l => l.kind !== 'warehouse').map(l => l.order)) + 1;
    const targets = S.items.map(i => ({ loc: id, item: i.id, target: num('nb-' + i.id) })).filter(x => x.target);
    if (!await save({ writes: [{ col: 'locations', id, data: { name, kind: 'branch', order, status: 'planned' } }], stock: targets, log: { type: 'branch', locs: [id], text: `סניף מתוכנן חדש: ${name}` } })) return false;
    setTimeout(() => dPlan(id)); return true;
  };
}
// שלב 2: מה עובר ומה קונים. רק אישור כאן מזיז מלאי.
function dPlan(lId) {
  const l = loc(lId), { give, buy } = branchPlan(S, lId), li = a => a.map(x => `<div class="line"><b class="num" style="width:2rem;text-align:center">${x.n}</b><div class="grow">${esc(partLabel(x.item, x.part))}</div></div>`).join('');
  openDlg(`פתיחת הסניף ${esc(l.name)}`, `<h3>יעבור מהמחסן (${give.reduce((s, x) => s + x.n, 0)})</h3>${li(give) || '<p class="muted">אין במחסן כלום ממה שהסניף צריך.</p>'}<h3 style="margin-top:1rem">יישאר לקנות (${buy.reduce((s, x) => s + x.n, 0)})</h3><p class="small muted">כבר מופיע ברשימת הקניות.</p>${li(buy) || '<p class="muted">הכול יש.</p>'}`,
    `<button class="btn" value="ok">אישור, להעביר ולפתוח</button><button type="button" class="btn ghost" data-a="close">עוד לא</button>`);
  onOk = async () => {
    const w = wh(), size = 20;
    // קבוצות של 20: אם החיבור נופל באמצע, מה שכבר עבר נשאר תקין, ואפשר לאשר שוב להמשך.
    for (let i = 0; i < give.length; i += size) {
      const g = give.slice(i, i + size);
      if (!await save({ stock: g.flatMap(x => [{ loc: w.id, item: x.item.id, key: x.part.id, delta: -x.n }, { loc: lId, item: x.item.id, key: x.part.id, delta: x.n }]), log: { type: 'move', locs: [w.id, lId], text: `העברה מ${w.name} ל${l.name}: ${g.map(x => `${x.n} ${partLabel(x.item, x.part)}`).join(', ')}` } })) return false;
    }
    return save({ writes: [{ col: 'locations', id: lId, data: { status: 'active' }, merge: true }], log: { type: 'branch', locs: [lId], text: `הסניף ${l.name} נפתח` } }, 'הסניף נפתח');
  };
}

// ───────── טעינה ראשונית ─────────
async function buildSeed() {
  const items = structuredClone(ITEMS), have = structuredClone(HAVE), ids = ['mitzpe', 'eilat', 'hafetz-haim'];
  const live = await store.siteItems();
  if (live?.length) { // המצב העדכני באתר ההשאלות גובר על הרשימה השמורה
    Object.keys(have).forEach(k => have[k] = [0, 0, 0]);
    const by = new Map(items.map(i => [cleanName(i.name), i]));
    for (const x of live) {
      const n = cleanName(x.name), b = ids.indexOf(x.branch); if (!n || b < 0) continue;
      let it = by.get(n); const cat = CATS.find(c => cleanName(x.cat).includes(c));
      if (!it) { it = { id: 's' + x.id, name: n, cat: cat || CATS[0], std: 1, note: '', buy: [], parts: [] }; items.push(it); by.set(n, it); have[it.id] = [0, 0, 0]; }
      if (cat) it.cat = cat; if (x.kitWe && !it.note) it.note = `באתר: ${x.kitWe}`.slice(0, 400);
      have[it.id][b]++;
    }
  }
  const stock = [];
  for (const it of items) ids.forEach((l, i) => {
    const n = have[it.id][i], target = Math.max(n, it.std); if (!target) return;
    stock.push({ loc: l, item: it.id, target }); if (n) partsOf(it).forEach(p => stock.push({ loc: l, item: it.id, key: p.id, delta: n * p.per }));
  });
  return { items, stock };
}
async function seed(btn) {
  btn.disabled = true; btn.textContent = 'טוען...';
  let d; try { d = await buildSeed(); } catch (e) { console.error(e); toast('לא הצלחנו לקרוא את האתר. נסו שוב.'); return render(); }
  // הסניפים נכתבים אחרונים: עד שהם קיימים המסך מציע לטעון שוב, ואם נכשל באמצע מתחילים מחדש בלי כפילויות.
  const done = new Set(S.items.map(i => i.id));
  const todo = d.items.filter(i => !done.has(i.id));
  for (let i = 0; i < todo.length; i += 20) {
    const g = todo.slice(i, i + 20), gi = new Set(g.map(x => x.id));
    if (!await save({ stock: d.stock.filter(s => gi.has(s.item)), writes: g.map(({ id, ...data }) => ({ col: 'items', id, data })) })) return render();
  }
  await save({ writes: LOCATIONS.map(({ id, ...data }) => ({ col: 'locations', id, data: { ...data, status: 'active' } })), log: { type: 'seed', locs: [], text: `טעינה ראשונית: ${d.items.length} פריטים` } }, 'המלאי נטען');
}
async function demoFill() {
  const d = await buildSeed(), me = { uid: 'demo', name: 'ידידיה' };
  await store.commit({ me, stock: d.stock, writes: [...d.items.map(({ id, ...data }) => ({ col: 'items', id, data })), ...LOCATIONS.map(({ id, ...data }) => ({ col: 'locations', id, data: { ...data, status: 'active' } }))], log: { type: 'seed', locs: [], text: `טעינה ראשונית: ${d.items.length} פריטים` } });
  const k = 'k3', w = 'warehouse';
  // כמויות לדוגמה במחסן, כדי שיהיה מה לראות
  await store.commit({ me, stock: [['p1', 2], ['p2', 2], ['p3', 3], ['p6', 6], ['p7', 12], ['p8', 4]].map(([key, delta]) => ({ loc: w, item: k, key, delta })).concat([{ loc: w, item: 'i27', key: SELF, delta: 2 }, { loc: w, item: 'i31', key: SELF, delta: 1 }]), log: { type: 'buy', locs: [w], text: 'דוגמה: 12 כוסות קוקטייל ועוד חלקים נכנסו למחסן' } });
  await store.commit({ me: { uid: 'x', name: 'מנהל אילת (דוגמה)' }, stock: [{ loc: 'eilat', item: 'i25', key: SELF, delta: -1 }], log: { type: 'update', locs: ['eilat'], text: 'אילת, אבד: דאבל מ-1 ל-0' } });
}

// ───────── אירועים ─────────
const A = {
  tab: d => { ui.tab = d.k; render(); scrollTo(0, 0); },
  missing: () => { ui.missing = !ui.missing; render(); },
  open: d => { ui.open.has(d.i) ? ui.open.delete(d.i) : ui.open.add(d.i); render(); },
  cat: d => { ui.shut.has(d.c) ? ui.shut.delete(d.c) : ui.shut.add(d.c); render(); },
  cell: d => dCell(d.i, d.l), 'edit-item': d => dItem(d.i), 'new-item': () => dItem(),
  transfer: d => dTransfer({ ...d, k: d.k === SELF ? '' : d.k }), fill: (d, b) => { b.disabled = true; fillFromWh(d.i, d.l).finally(() => { b.disabled = false; }); },
  bought: d => dBought(d.i, d.k, +d.n), close: () => dlg.close(),
  step: (d, b) => { const i = b.parentNode.querySelector('input'); i.value = Math.min(+i.max || 9999, Math.max(0, (Math.floor(+i.value) || 0) + +d.d)); i.dispatchEvent(new Event('change', { bubbles: true })); },
  'add-opt': d => { getPath(draft.it, d.p).push({ store: '', product: '', url: '', price: null }); redrawItem(); },
  'del-opt': d => { const k = d.p.split('.'), i = k.pop(); getPath(draft.it, k.join('.')).splice(+i, 1); redrawItem(); },
  'add-part': () => { draft.it.parts.push({ id: newId().slice(0, 8), name: '', per: 1, buy: [] }); redrawItem(); [...dlg.querySelectorAll('[data-p$=".name"]')].pop()?.focus(); },
  'del-part': d => { draft.it.parts.splice(+d.n, 1); redrawItem(); },
  archive: d => { const it = item(d.i); dConfirm('מחיקת פריט', `${esc(it.name)} ייעלם מהטבלה בכל הסניפים ובמחסן.`, 'מחיקה', () => save({ writes: [{ col: 'items', id: d.i, data: { archived: true }, merge: true }], log: { type: 'item', locs: [], text: `נמחק מהקטלוג: ${it.name}` } }, 'נמחק'), true); },
  'new-branch': dNewBranch, plan: d => dPlan(d.l),
  'cancel-branch': d => { const l = loc(d.l); dConfirm('ביטול סניף מתוכנן', `${esc(l.name)} יוסר מהרשימה.`, 'ביטול הסניף', () => {
    // אם חלק מהמלאי כבר עבר לסניף, הוא חוזר למחסן
    const w = wh(), stock = S.items.flatMap(it => partsOf(it).flatMap(p => { const n = qtyOf(S.stock, l.id, it.id, p.id); return n ? [{ loc: l.id, item: it.id, key: p.id, delta: -n }, { loc: w.id, item: it.id, key: p.id, delta: n }] : []; }));
    return save({ stock, writes: [{ col: 'locations', id: l.id, data: null }], log: { type: 'branch', locs: [l.id], text: `הסניף המתוכנן ${l.name} בוטל` } }, 'בוטל'); }, true); },
  rename: d => { const l = loc(d.l); openDlg('שינוי שם', `<label class="f"><span>שם</span><input name="rn" maxlength="40" value="${esc(l.name)}"></label>`, '<button class="btn" value="ok">שמירה</button>'); onOk = () => { const n = dlg.querySelector('[name=rn]').value.trim(); return !n || n === l.name || save({ writes: [{ col: 'locations', id: l.id, data: { name: n }, merge: true }], log: { type: 'branch', locs: [l.id], text: `שינוי שם: ${l.name} ל${n}` } }, 'נשמר'); }; },
  user: d => { const u = S.users.find(x => x.id === d.u), go = () => save({ writes: [{ col: 'users', id: d.u, data: { status: d.s }, merge: true }], log: { type: 'user', locs: [], text: d.s === 'ok' ? `אושר מנהל: ${u.name}` : `נחסם: ${u.name}` } }, 'נשמר'); d.s === 'ok' ? go() : dConfirm('חסימה', `${esc(u.name)} לא יוכל להיכנס למערכת.`, 'חסימה', go, true); },
  'shop-by': d => { ui.shopBy = d.k; render(); }, 'shop-info': d => dShopInfo(d.r),
  seed: (d, b) => seed(b), reload: () => location.reload(), logout: () => { ui.auth = 'login'; ui.tab = 'stock'; store.logout(); },
  auth: d => { ui.auth = d.m; render(); },
  reset: async () => { const e = $('#authform [name=email]'), err = $('#authform .err'); if (!e.value || !e.checkValidity()) { err.textContent = 'כתבו קודם את האימייל'; e.focus(); return; } try { await store.reset(e.value.trim()); } catch (x) { console.error(x); } err.textContent = 'אם האימייל רשום, נשלח אליו קישור לאיפוס.'; },
  'copy-shop': async () => { const t = shopText(); try { await navigator.clipboard.writeText(t); toast('הרשימה הועתקה'); } catch { openDlg('רשימת קניות', `<textarea readonly rows="14" style="width:100%">${esc(t)}</textarea>`); } }
};
function redrawItem() { const b = dlg.scrollTop; const keep = Object.fromEntries([...dlg.querySelectorAll('[name^="nt-"]')].map(i => [i.name, i.value])); drawItem(); Object.entries(keep).forEach(([k, v]) => { dlg.querySelector(`[name="${k}"]`).value = v; }); dlg.scrollTop = b; }
function shopText() {
  const g = {}; for (const r of shopping(S).filter(r => r.buy)) (g[r.options[0]?.store || 'לא רשום איפה קונים'] ||= []).push(`${r.buy} × ${partLabel(r.item, r.part)}${r.options[0]?.price != null ? ` (${money(r.options[0].price)})` : ''}`);
  return Object.entries(g).map(([s, l]) => `*${s}*\n${l.join('\n')}`).join('\n\n');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (b && !b.disabled) { e.preventDefault(); return A[b.dataset.a]?.(b.dataset, b); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; $('.tbl-box').innerHTML = tableHtml(); }
  if (t.id === 'pq') { ui.pq = t.value; $('.tbl-box').innerHTML = pricesHtml(); }
  if (t.dataset.p && draft?.it) setPath(draft.it, t.dataset.p, t.value);
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'cat') { ui.cat = t.value; render(); }
  if (t.id === 'logloc') { ui.logLoc = t.value; render(); }
  if (t.name === 't-n') draft.n = +t.value || 1;
  const f = { 't-item': 'item', 't-key': 'key', 't-from': 'from', 't-to': 'to' }[t.name];
  if (f) { draft[f] = t.value; if (f === 'item') draft.key = ''; drawTransfer(); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.closest('dialog')) {
    const b = dlg.querySelector('[value=ok]'); if (!onOk || !b || b.disabled) return;
    b.disabled = true; const fn = onOk; const ok = await fn(); b.disabled = false;
    if (ok && onOk === fn) dlg.close();
    return;
  }
  const v = Object.fromEntries(new FormData(f));
  if (f.id === 'nameform') { try { await store.requestAccess(v.name.trim()); } catch (x) { console.error(x); toast('לא נשלח. נסו שוב.'); } return; }
  const b = f.querySelector('.btn'), err = f.querySelector('.err'); b.disabled = true; err.textContent = '';
  try {
    if (f.dataset.m === 'register') await store.register(v.name.trim(), v.email.trim().toLowerCase(), v.pass);
    else await store.login(f.dataset.m === 'admin' ? ADMIN_EMAIL : v.email.trim().toLowerCase(), v.pass);
  } catch (x) {
    console.error(x);
    err.textContent = { 'auth/email-already-in-use': 'כבר יש חשבון עם האימייל הזה. נסו להיכנס.', 'auth/weak-password': 'הסיסמה קצרה מדי.', 'auth/too-many-requests': 'יותר מדי ניסיונות. נסו שוב עוד כמה דקות.', 'auth/network-request-failed': 'אין חיבור לאינטרנט.', 'auth/operation-not-allowed': 'פתיחת חשבונות סגורה כרגע.' }[x.code] || (f.dataset.m === 'register' ? 'החשבון לא נפתח. נסו שוב.' : 'האימייל או הסיסמה לא נכונים.');
    b.disabled = false;
  }
});
// זוכר אילו חנויות פתוחות, כדי שלא ייסגרו כשהמסך מתעדכן
document.addEventListener('toggle', e => { const k = e.target.dataset?.store; if (k !== undefined) e.target.open ? ui.stores.add(k) : ui.stores.delete(k); }, true);
dlg.addEventListener('close', () => { if (dlg.open) return; onOk = null; draft = null; });
