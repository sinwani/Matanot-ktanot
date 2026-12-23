// חישובי המלאי. קובץ "טהור": מקבל נתונים ומחזיר תוצאה, בלי מסך ובלי מסד נתונים.
//
// מונחים:
//   loc   - מיקום: סניף (kind:'branch') או המחסן (kind:'warehouse')
//   item  - פריט בקטלוג. אם יש לו parts הוא ערכה, וסופרים אותו לפי חלקים
//   stock - רשומה לכל זוג מיקום+פריט: { target, qty:{ מזהה חלק: כמות } }
//   target- היעד: כמה יחידות (או ערכות שלמות) אמורות להיות במיקום

export const SELF = 'self'; // המפתח של פריט פשוט, שאין לו חלקים

export const stockId = (loc, item) => `${loc}__${item}`;
export const isKit = item => !!(item.parts && item.parts.length);
export const partsOf = item => isKit(item) ? item.parts : [{ id: SELF, name: item.name, per: 1, buy: item.buy || [] }];

export function qtyOf(stock, loc, item, key) {
  return stock[stockId(loc, item)]?.qty?.[key] || 0;
}
export function targetOf(stock, loc, item) {
  return stock[stockId(loc, item)]?.target || 0;
}

// מצב פריט במיקום אחד: כמה שלמים יש, מה חסר, ומה עודף.
export function cellOf(stock, loc, item) {
  const target = targetOf(stock, loc, item.id);
  const rows = partsOf(item).map(p => {
    const have = qtyOf(stock, loc, item.id, p.id);
    const need = target * p.per;
    return { part: p, have, need, missing: Math.max(0, need - have), sets: Math.floor(have / p.per) };
  });
  const have = Math.min(...rows.map(r => r.sets));
  const missing = rows.filter(r => r.missing > 0);
  const any = rows.some(r => r.have > 0);
  return { target, rows, have, missing, any, status: missing.length ? 'miss' : (target || any ? 'ok' : 'none') };
}

// כמה ערכות שלמות אפשר להרכיב מהחלקים שבמיקום, ומה עוצר את הערכה הבאה.
export function assemble(stock, loc, item) {
  const c = cellOf(stock, loc, item);
  const next = c.have + 1;
  const blockers = c.rows
    .filter(r => r.have < next * r.part.per)
    .map(r => ({ part: r.part, missing: next * r.part.per - r.have }));
  return { sets: c.have, any: c.any, blockers };
}

// רשימת קניות: מה שחסר בכל הסניפים + היעד של המחסן, פחות מה שכבר במחסן.
export function shopping(state) {
  const { stock } = state;
  const wh = state.locations.find(l => l.kind === 'warehouse');
  const branches = state.locations.filter(l => l.kind !== 'warehouse');
  const out = [];
  for (const item of state.items) {
    const whTarget = wh ? targetOf(stock, wh.id, item.id) : 0;
    for (const p of partsOf(item)) {
      const where = [];
      let need = 0;
      for (const b of branches) {
        const miss = Math.max(0, targetOf(stock, b.id, item.id) * p.per - qtyOf(stock, b.id, item.id, p.id));
        if (miss) { need += miss; where.push({ loc: b, missing: miss }); }
      }
      const inWh = wh ? qtyOf(stock, wh.id, item.id, p.id) : 0;
      const buy = Math.max(0, need + whTarget * p.per - inWh);
      if (!need && !buy) continue;
      const options = (p.buy && p.buy.length ? p.buy : []);
      out.push({ item, part: p, need, inWh, fromWh: Math.min(need, inWh), buy, where, options });
    }
  }
  return out;
}

// תוכנית לסניף חדש: מה עובר מהמחסן ומה נשאר לקנות.
export function branchPlan(state, locId) {
  const wh = state.locations.find(l => l.kind === 'warehouse');
  const give = [], buy = [];
  for (const item of state.items) {
    for (const r of cellOf(state.stock, locId, item).rows) {
      if (!r.missing) continue;
      const g = Math.min(r.missing, wh ? qtyOf(state.stock, wh.id, item.id, r.part.id) : 0);
      if (g) give.push({ item, part: r.part, n: g });
      if (r.missing - g) buy.push({ item, part: r.part, n: r.missing - g });
    }
  }
  return { give, buy };
}

// מחיל שינויים על רשומת מלאי אחת. שינוי הוא תמיד הפרש (delta) ולא מספר סופי,
// כדי ששני מנהלים שמעדכנים יחד לא ידרסו אחד את השני.
export function applyStock(doc, changes) {
  const next = { ...doc, target: doc.target || 0, qty: { ...(doc.qty || {}) } };
  for (const c of changes) {
    if (c.target !== undefined) { next.target = c.target; continue; }
    const v = (next.qty[c.key] || 0) + c.delta;
    if (v < 0) { const e = new Error('NEGATIVE'); e.code = 'negative'; throw e; }
    next.qty[c.key] = v;
  }
  return next;
}
