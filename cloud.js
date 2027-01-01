/* ربط MarqueFusion بـ Supabase: دخول المدير ومزامنة البيانات */
(function () {
  const url = window.SUPABASE_URL, key = window.SUPABASE_PUBLISHABLE_KEY || '';
  const blank = JSON.stringify({ clients: [], shoots: [], videos: [], team: [], ads: [], partners: [], tx: [], fin: {}, plans: {}, users: [] });
  const local = JSON.stringify(db);
  let sb, ready = false, snap = new Map(), timer, busy = false, again = false;
  const warn = t => { const w = $('warn'); if (w) w.textContent = t; };
  const K2 = (c, i) => JSON.stringify([c, i]);
  const count = d => (d.clients || []).length + (d.leads || []).length;

  function toRows(d) {
    const out = new Map();
    for (const [k, v] of Object.entries(d)) {
      if (Array.isArray(v) && v.every(x => x && typeof x === 'object' && x.id)) {
        out.set(K2('_arr', k), { collection: '_arr', id: k, data: {} });
        for (const x of v) {
          const data = k === 'users' ? (({ salt, hash, ...r }) => r)(x) : x;
          out.set(K2(k, String(x.id)), { collection: k, id: String(x.id), data });
        }
      } else if (v !== undefined) out.set(K2('_meta', k), { collection: '_meta', id: k, data: { v } });
    }
    return out;
  }

  async function pull() {
    let rows = [];
    for (let i = 0; ; i += 500) {
      const { data, error } = await sb.from('records').select('collection,id,data,pos').order('pos').order('collection').order('id').range(i, i + 499);
      if (error) throw error;
      rows = rows.concat(data);
      if (data.length < 500) break;
    }
    const d = JSON.parse(blank);
    rows.filter(r => r.collection === '_arr').forEach(r => { d[r.id] = []; });
    snap = new Map();
    for (const r of rows) {
      if (r.collection === '_meta') d[r.id] = r.data.v;
      else if (r.collection !== '_arr') (d[r.collection] = d[r.collection] || []).push(r.data);
      snap.set(K2(r.collection, r.id), { json: JSON.stringify(r.data), pos: r.pos, collection: r.collection, id: r.id });
    }
    return { d, n: rows.length };
  }

  async function flush() {
    if (!ready) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const now = toRows(db), up = [], del = {}, next = {};
      // ترتيب العناصر: يُحدد مرة واحدة عند الإضافة ولا يتغير
      const range = {};
      for (const s of snap.values()) {
        const r = range[s.collection] || (range[s.collection] = [s.pos, s.pos]);
        r[0] = Math.min(r[0], s.pos); r[1] = Math.max(r[1], s.pos);
      }
      const lists = {};
      for (const r of now.values()) (lists[r.collection] = lists[r.collection] || []).push(r);
      for (const [c, list] of Object.entries(lists)) {
        const first = list.findIndex(r => snap.has(K2(c, r.id)));
        const [lo, hi] = range[c] || [0, 0];
        list.forEach((r, i) => {
          const old = snap.get(K2(c, r.id)), json = JSON.stringify(r.data);
          if (old && old.json === json) return;
          const pos = old ? old.pos : first === -1 ? i : i < first ? lo - (first - i) : hi + 1 + i;
          up.push({ ...r, pos, updated_at: new Date().toISOString() });
          next[K2(c, r.id)] = { json, pos, collection: c, id: r.id };
        });
      }
      for (const [k, s] of snap) if (!now.has(k)) (del[s.collection] = del[s.collection] || []).push(s.id);
      for (let i = 0; i < up.length; i += 100) {
        const part = up.slice(i, i + 100);
        const { error } = await sb.from('records').upsert(part);
        if (error) throw error;
        part.forEach(r => snap.set(K2(r.collection, r.id), next[K2(r.collection, r.id)]));
      }
      for (const [c, ids] of Object.entries(del)) for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        const { error } = await sb.from('records').delete().eq('collection', c).in('id', part);
        if (error) throw error;
        part.forEach(id => snap.delete(K2(c, id)));
      }
      warn('');
    } catch (x) {
      warn('لم تُحفظ التغييرات في السحابة، ستعاد المحاولة');
      clearTimeout(timer); timer = setTimeout(flush, 8000);
    }
    busy = false;
    if (again) { again = false; flush(); }
  }

  const pending = () => busy || [...toRows(db)].some(([k, r]) => snap.get(k)?.json !== JSON.stringify(r.data)) || [...snap.keys()].some(k => !toRows(db).has(k));

  save = function () {
    try { localStorage.setItem(K, JSON.stringify(db)); } catch (x) {}
    clearTimeout(timer); timer = setTimeout(flush, 600);
  };

  lgShow = function (msg) {
    ready = false;
    document.querySelector('header').inert = true; $('main').inert = true; $('main').innerHTML = ''; cm();
    $('lc').innerHTML = `<div class="lgo"><img src="${LOGO}" alt="MarqueFusion"><h1>Marque<span>Fusion</span> Agency</h1></div><p class="lsub">سجّل دخولك للمتابعة</p><input id="l_u" type="email" dir="ltr" placeholder="البريد الإلكتروني" autocomplete="username"><input id="l_p" dir="ltr" type="password" placeholder="كلمة السر" autocomplete="current-password" onkeydown="if(event.key=='Enter')lgGo()"><p id="l_e" role="alert">${e(msg || '')}</p><button class="pri" id="l_b" onclick="lgGo()">دخول</button>`;
    $('lg').classList.add('on');
  };

  lgGo = async function () {
    if (!sb) return;
    $('l_b').disabled = true;
    const { data, error } = await sb.auth.signInWithPassword({ email: $('l_u').value.trim(), password: $('l_p').value });
    if (error) { $('l_e').textContent = 'تعذر الدخول: تأكد من البريد وكلمة السر والاتصال'; $('l_b').disabled = false; return; }
    await enter(data.user);
  };

  async function enter(user) {
    try {
      const { data: ok, error } = await sb.rpc('is_admin');
      if (error) throw error;
      if (!ok) { await sb.auth.signOut(); lgShow('هذا الحساب ليس مديراً (نفّذ make-admin.sql)'); return; }
      let { d, n } = await pull();
      if (!n) {
        const old = JSON.parse(local);
        if (count(old) && confirm('قاعدة البيانات فارغة. رفع بيانات هذا المتصفح (' + count(old) + ' زبون)؟')) d = old;
      }
      try { if (!localStorage.getItem(K + '_before_cloud')) localStorage.setItem(K + '_before_cloud', local); } catch (x) {}
      db = d;
      db.users = db.users || [];
      me = db.users.find(u => u.id === user.id);
      if (!me) { me = { id: user.id, name: 'المدير', user: user.email, role: 'admin' }; db.users.push(me); }
      ready = true;
      SS('sf_s', me.id);
      app();
      $('uadm').style.display = 'none'; // حسابات العمال تُضاف لاحقاً
      addImport();
      save();
    } catch (x) {
      lgShow('تعذر تحميل البيانات. تأكد أنك نفذت schema.sql');
    }
  }

  function addImport() {
    if ($('imp')) return;
    const l = document.createElement('label');
    l.id = 'imp'; l.textContent = '📥 استيراد نسخة ';
    const f = document.createElement('input');
    f.type = 'file'; f.accept = '.json';
    f.onchange = async () => {
      try {
        const o = JSON.parse(await f.files[0].text());
        if (!Array.isArray(o.clients)) throw 0;
        if (!confirm('في الملف ' + count(o) + ' زبون. تُضاف العناصر الناقصة فقط. متابعة؟')) return;
        for (const [k, v] of Object.entries(o)) {
          if (k === 'users') continue;
          if (Array.isArray(v)) {
            db[k] = db[k] || [];
            const have = new Set(db[k].map(x => x.id));
            db[k].push(...v.filter(x => x && x.id && !have.has(x.id)));
          } else if (db[k] === undefined || (typeof db[k] === 'object' && db[k] && !Object.keys(db[k]).length)) db[k] = v;
        }
        save(); render(); say('تم الاستيراد');
      } catch (x) { say('ملف غير صالح'); }
      f.value = '';
    };
    l.appendChild(f);
    $('bk').after(l);
  }

  logout = async function () {
    await flush();
    if (pending() && !confirm('هناك تغييرات لم تُحفظ في السحابة. الخروج على أي حال؟')) return;
    ready = false;
    try { callStop(1); if (CL.es) { CL.es.close(); CL.es = null; } } catch (x) {}
    await sb.auth.signOut();
    SS('sf_s', null); me = null; lgShow();
  };

  addEventListener('beforeunload', ev => { if (ready && pending()) ev.preventDefault(); });
  addEventListener('online', flush);
  // عند العودة للصفحة: جلب آخر البيانات من الأجهزة الأخرى
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !ready || pending() || $('md').classList.contains('on')) return;
    try { const { d, n } = await pull(); if (n && !pending()) { db = d; me = db.users.find(u => u.id === me.id) || me; render(); } } catch (x) {}
  });

  (async () => {
    if (!window.supabase || !key.startsWith('sb_publishable_')) {
      lgShow(window.supabase ? 'ضع مفتاح sb_publishable_ في ملف config.js' : 'تعذر تحميل مكتبة Supabase');
      return;
    }
    sb = window.supabase.createClient(url, key);
    lgShow();
    const { data } = await sb.auth.getSession();
    if (data.session) await enter(data.session.user);
  })();
})();
