// After each step OneBag must equal the store's own cart, on every kind of store.
// Usage: node tests/browser/matrix.mjs <built extension> [style,style]
import { launch, sleep } from './firefox.mjs';
import { store, KINDS } from './stores.mjs';
const only = process.argv[3]?.split(','); const PAR = Math.max(1, Number(process.env.PAR || 6));
const b = await launch(process.argv[2]); const t0 = Date.now(); const dash = b.first;
let exitCode = 1;
try {
  const bag = (o) => dash.ev(`new Promise((res) => { const q = indexedDB.open('onebag_local_v1'); q.onsuccess = () => { const d = q.result; const g = d.transaction('items').objectStore('items').getAll(); g.onsuccess = () => { d.close(); res(g.result.filter(i => i.origin === '${o}' && !i.deletedAt && i.status==='in_bag').flatMap(i => (i.variants?.length ? i.variants : [{label: i.variantLabel ?? '', quantity: i.quantity, priceMinor: i.priceMinor}]).map(v => i.title + '|' + (v.label ?? '').replace(/^size:?\\s*/i,'').replace('Standard','') + '|' + v.quantity + '|' + v.priceMinor/100)).sort().join(', ') || '(empty)'); }; }; })`);
  const want = (s) => s.lines().map((l) => `${l.t}|${l.size}|${l.q}|${l.price}`).sort().join(', ') || '(empty)';
  async function run(kind) {
    const K = KINDS[kind]; const s = await store(kind); const out = []; const wait = K.slow ? 6500 : 5000;
    let p;
    try {
      p = await b.open();
      // Passes as soon as OneBag equals the store's cart, then checks it stays that way
      const check = async (name) => { const end = Date.now() + wait; let g; const w = want(s); do { await sleep(250); g = await bag(s.url); } while (g !== w && Date.now() < end); if (g === w) { await sleep(900); g = await bag(s.url); } out.push([name, g === w, g, w]); };
      const prod = (x) => p.goto(s.url + (K.purl ?? ((q) => `/product/${q}`))(x));
      const click = (sel) => p.ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw new Error('no ${sel.replace(/'/g, '')}');e.click()})()`).catch((e) => { if (!/navigat|context|unload|discarded|document/i.test(e.message)) throw e; });
      const settled = async (f) => { const before = want(s); await f(); const end = Date.now() + 6000; while (want(s) === before && Date.now() < end) await sleep(100); if (want(s) === before) throw new Error('store cart did not change'); await sleep(K.reload || !K.slow ? 700 : 300); };
      const add = async () => settled(async () => { await click('#add'); if (K.popup) { await sleep(2300); await p.ev(`document.querySelector('#o-'+size())?.click()`); } });
      const row = (key, sel) => `[data-k="${key}"] ${sel}`;
      const inFrame = (sel, js) => p.ev(`(()=>{const e=document.querySelector('iframe').contentDocument.querySelector(${JSON.stringify(sel)});${js}})()`);
      const setQty = async (key, q) => settled(async () => { const l = s.at(key);
        if (K.tap) { await click(row(key, '.x-qty')); await sleep(400); await click('#n' + q); await sleep(100); return click('#done'); }
        if (K.framed) return inFrame(row(key, q > l.q ? '.plus' : '.minus'), 'e.click()');
        const has = await p.ev(`!!document.querySelector('${row(key, '.plus')}')`);
        if (has && Math.abs(q - l.q) === 1) return click(row(key, q > l.q ? '.plus' : '.minus'));
        await p.ev(`(()=>{const e=document.querySelector('${row(key, 'input.qty')},${row(key, 'select.qty')}');e.value='${q}';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`).catch((e) => { if (!/navigat|context|unload|discarded|document/i.test(e.message)) throw e; });
        if (await p.ev(`!!document.querySelector('#update')`).catch(() => false)) await click('#update'); });
      const rm = async (key) => settled(async () => { if (K.framed) return inFrame(row(key, '.rm'), 'e.click()'); await click(row(key, '.rm')); if (K.confirm) { await sleep(500); await click('#yes'); } });
      if (K.listing) { await p.goto(s.url + '/'); await settled(() => click('#q-shirt')); await check('add from list'); await settled(() => click('#q-serum')); await check('add second from list'); await settled(() => click('#q-shirt')); await check('add same again'); }
      else { await prod('shirt'); await add(); await check('add'); if (K.reload) await prod('shirt'); await add(); await check('add same again'); if (K.reload) await prod('shirt'); await p.ev(`document.getElementById('sL').click()`); await add(); await check('add other size'); await prod('serum'); await add(); await check('add second product'); }
      if (K.framed) { await p.ev(`document.getElementById('f').innerHTML='<iframe src="/bagframe" width=400 height=500></iframe>'`); await sleep(1200); } else if (!K.drawer) { await p.goto(s.url + (K.cartPath ?? '/cart')); await check('open bag'); }
      await setQty('shirt-M', 3); await check('increase on store'); if (!K.framed && (await p.ev(`!!document.querySelector('.qty')`))) { await setQty('serum-', 4); await check('type/pick quantity 4'); }
      await setQty('shirt-M', 2); await check('decrease on store'); if (s.at('shirt-L')) { await rm('shirt-L'); await check('remove one size'); } await rm('shirt-M'); await check('remove product');
      if (!K.framed && !K.drawer && !K.reload) { await prod('shirt'); await p.back(); await check('Back to bag'); } if (K.framed) await sleep(500);
      await rm('serum-'); await check('remove last one');
    } catch (e) {
      const msg = String(e?.message ?? e);
      const got = /timed out after \d+ms/i.test(msg)
        ? '(skipped after timeout)'
        : await bag(s.url).catch((be) => `(bag unavailable: ${String(be?.message ?? be).slice(0, 80)})`);
      out.push(['stopped: ' + msg.slice(0, 120), false, got, want(s)]);
    } finally {
      await p?.close().catch(() => {});
      s.close();
    }
    return { kind, out, hits: s.hits };
  }
  const names = Object.keys(KINDS).filter((k) => !only || only.includes(k)); const res = []; const queue = [...names];
  await Promise.all(Array.from({ length: PAR }, async () => { while (queue.length) { const k = queue.shift(); const r = await run(k); res.push(r); } }));
  let ok = 0, all = 0; for (const k of names) { const r = res.find((x) => x.kind === k); const good = r.out.filter((x) => x[1]).length; ok += good; all += r.out.length; console.log(`${good === r.out.length ? 'PASS' : 'FAIL'} ${k} ${good}/${r.out.length}`); for (const [name, pass, g, w] of r.out) if (!pass) console.log(`     ✗ ${name}\n         OneBag: ${g}\n         store:  ${w}`); if (process.env.HITS) console.log(r.hits.join('\n')); }
  console.log(`${ok}/${all} steps, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  exitCode = ok === all && all > 0 ? 0 : 1;
} finally {
  await b.close().catch(() => {});
}
process.exit(exitCode);
