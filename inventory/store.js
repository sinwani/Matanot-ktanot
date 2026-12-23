// שכבת הנתונים. האפליקציה מדברת רק עם הפונקציות שכאן, ויש לה שני מימושים:
//   firebaseStore - האמיתי: Firestore (מסד הנתונים) ו-Authentication (כניסת משתמשים)
//   demoStore     - הדגמה בזיכרון הדפדפן, שום דבר לא נשמר ולא נשלח
import { applyStock, stockId } from './logic.js';

export const ADMIN_EMAIL = 'admin@matanot-ktanot.local';
export const COL = { locations: 'inv_locations', items: 'inv_items', stock: 'inv_stock', log: 'inv_log', users: 'inv_users' };
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, '').slice(0, 20);

function groupStock(changes) {
  const by = new Map();
  for (const c of changes) {
    const id = stockId(c.loc, c.item);
    if (!by.has(id)) by.set(id, { loc: c.loc, item: c.item, list: [] });
    by.get(id).list.push(c);
  }
  return by;
}

export async function firebaseStore() {
  const V = 'https://www.gstatic.com/firebasejs/10.12.0/';
  const [A, F, U] = await Promise.all([import(V + 'firebase-app.js'), import(V + 'firebase-firestore.js'), import(V + 'firebase-auth.js')]);
  // שם נפרד ('inventory') = כניסה נפרדת מהניהול של אתר ההשאלות, אף שזה אותו דומיין.
  const app = A.initializeApp({
    apiKey: 'AIzaSyC0ErwzHBOVTsuKp-rdc15lKMoZ70T93Jw',
    authDomain: 'matanot-ktanot-e6d5f.firebaseapp.com',
    projectId: 'matanot-ktanot-e6d5f',
    storageBucket: 'matanot-ktanot-e6d5f.firebasestorage.app',
    messagingSenderId: '1012453447392',
    appId: '1:1012453447392:web:5d040bc205b1a0651e6285'
  }, 'inventory');
  const db = F.getFirestore(app), auth = U.getAuth(app);
  auth.languageCode = 'he';
  let registering = false, pokeUser = () => {};

  const pendingDoc = (u, name) => F.setDoc(F.doc(db, COL.users, u.uid), { name, email: u.email, status: 'pending', at: F.serverTimestamp() });

  return {
    demo: false,
    // cb מקבל null (לא מחובר) או { uid, name, email, status, siteAdmin }
    onUser(cb) {
      let off = null, cur = null;
      const attach = () => {
        off?.(); off = null;
        if (!cur) return cb(null);
        if (cur.email === ADMIN_EMAIL) return cb({ uid: cur.uid, name: 'ניהול ראשי', email: cur.email, status: 'ok', siteAdmin: true });
        off = F.onSnapshot(F.doc(db, COL.users, cur.uid), s => {
          if (registering) return;
          cb({ uid: cur.uid, email: cur.email, name: s.data()?.name || '', status: s.exists() ? s.data().status : 'nodoc' });
        }, e => cb({ uid: cur.uid, email: cur.email, name: '', status: 'error', error: e }));
      };
      pokeUser = attach;
      U.onAuthStateChanged(auth, u => { cur = u; attach(); });
    },
    login: (email, pass) => U.signInWithEmailAndPassword(auth, email, pass),
    async register(name, email, pass) {
      registering = true;
      try { const r = await U.createUserWithEmailAndPassword(auth, email, pass); await pendingDoc(r.user, name); }
      finally { registering = false; pokeUser(); }
    },
    requestAccess: name => pendingDoc(auth.currentUser, name),
    reset: email => U.sendPasswordResetEmail(auth, email),
    logout: () => U.signOut(auth),

    // מאזין לשינויים בזמן אמת. מחזיר פונקציה שמפסיקה להאזין.
    watch(cb, onErr) {
      const part = (name, q) => F.onSnapshot(q, s => cb(name, s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }))), onErr);
      const c = k => F.collection(db, COL[k]);
      const offs = [
        part('locations', c('locations')), part('items', c('items')), part('stock', c('stock')), part('users', c('users')),
        part('log', F.query(c('log'), F.orderBy('at', 'desc'), F.limit(300)))
      ];
      return () => offs.forEach(f => f());
    },

    // פעולה אחת שלמה (transaction): או שהכול נשמר, כולל השורה ביומן, או כלום.
    async commit({ stock = [], writes = [], log, me }) {
      await F.runTransaction(db, async tx => {
        const groups = groupStock(stock), next = [];
        for (const [id, g] of groups) {
          const ref = F.doc(db, COL.stock, id), snap = await tx.get(ref);
          next.push([ref, applyStock(snap.exists() ? snap.data() : { loc: g.loc, item: g.item }, g.list)]);
        }
        next.forEach(([ref, d]) => tx.set(ref, d));
        for (const w of writes) {
          const ref = F.doc(db, COL[w.col], w.id);
          w.data === null ? tx.delete(ref) : tx.set(ref, w.data, { merge: !!w.merge });
        }
        if (log) tx.set(F.doc(F.collection(db, COL.log)), { ...log, uid: me.uid, who: me.name, at: F.serverTimestamp() });
      });
    },
    // קריאה בלבד מהקטלוג של אתר ההשאלות, לטעינה הראשונית.
    async siteItems() {
      const s = await F.getDocs(F.collection(db, 'items'));
      return s.docs.map(d => { const x = d.data(); return { id: d.id, name: x.name || '', cat: x.cat || '', branch: x.branch || 'mitzpe', kitWe: x.kitWe || '' }; });
    }
  };
}

export function demoStore({ autoLogin = true } = {}) {
  const data = { locations: new Map(), items: new Map(), stock: new Map(), log: new Map(), users: new Map() };
  const accounts = new Map();
  let userCb = () => {}, watchCb = null, cur = null;
  const emit = k => watchCb?.(k, [...data[k].entries()].map(([id, d]) => ({ id, ...structuredClone(d) })).sort((a, b) => k === 'log' ? b.at - a.at : 0));
  const pushUser = () => {
    if (!cur) return userCb(null);
    if (cur.siteAdmin) return userCb({ ...cur });
    const d = data.users.get(cur.uid);
    userCb({ uid: cur.uid, email: cur.email, name: d?.name || '', status: d ? d.status : 'nodoc' });
  };
  const fail = code => { const e = new Error(code); e.code = code; throw e; };
  return {
    demo: true, data,
    onUser(cb) { userCb = cb; if (autoLogin) cur = { uid: 'demo-admin', name: 'ידידיה', email: '', status: 'ok', siteAdmin: true }; pushUser(); },
    async login(email, pass) {
      if (email === ADMIN_EMAIL) cur = { uid: 'demo-admin', name: 'ניהול ראשי', email, status: 'ok', siteAdmin: true };
      else { const a = accounts.get(email); if (!a || a.pass !== pass) fail('auth/invalid-credential'); cur = { uid: a.uid, email }; }
      pushUser();
    },
    async register(name, email, pass) {
      if (accounts.has(email)) fail('auth/email-already-in-use');
      if (pass.length < 6) fail('auth/weak-password');
      const uid = newId(); accounts.set(email, { uid, pass });
      data.users.set(uid, { name, email, status: 'pending', at: new Date() }); cur = { uid, email }; pushUser();
    },
    async requestAccess(name) { data.users.set(cur.uid, { name, email: cur.email, status: 'pending', at: new Date() }); pushUser(); },
    async reset() {},
    async logout() { cur = null; pushUser(); },
    watch(cb) { watchCb = cb; Object.keys(data).forEach(emit); return () => { watchCb = null; }; },
    async commit({ stock = [], writes = [], log, me }) {
      const next = [];
      for (const [id, g] of groupStock(stock)) next.push([id, applyStock(data.stock.get(id) || { loc: g.loc, item: g.item }, g.list)]);
      next.forEach(([id, d]) => data.stock.set(id, d));
      for (const w of writes) w.data === null ? data[w.col].delete(w.id) : data[w.col].set(w.id, w.merge ? { ...data[w.col].get(w.id), ...structuredClone(w.data) } : structuredClone(w.data));
      if (log) data.log.set(newId(), { ...log, uid: me.uid, who: me.name, at: new Date() });
      new Set([...(next.length ? ['stock'] : []), ...writes.map(w => w.col), 'log']).forEach(emit);
    },
    async siteItems() { return null; }
  };
}
