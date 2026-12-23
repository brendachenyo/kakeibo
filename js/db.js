// 本機資料（IndexedDB）。tx 每列：{ id, d: 交易內容, p: 1 未同步／0 已同步, seq: 本機修改次數, err: 後端退回原因 }
let opening;
function open() {
  return opening ||= new Promise((ok, no) => {
    const r = indexedDB.open('kakeibo', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('tx', { keyPath: 'id' }).createIndex('p', 'p');
      r.result.createObjectStore('kv');
    };
    r.onsuccess = () => {
      r.result.onclose = () => { opening = null; };
      ok(r.result);
    };
    r.onerror = () => { opening = null; no(r.error); };
  });
}
const ask = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** 在同一個資料庫交易裡執行；等真正寫入完成才算成功。 */
async function run(stores, mode, fn) {
  const t = (await open()).transaction(stores, mode);
  const done = new Promise((ok, no) => {
    t.oncomplete = ok;
    t.onerror = t.onabort = () => no(t.error || new Error('本機寫入失敗'));
  });
  done.catch(() => {});
  const out = await fn(t);
  await done;
  return out;
}

export const get = k => run('kv', 'readonly', t => ask(t.objectStore('kv').get(k)));
export const set = (k, v) => run('kv', 'readwrite', t => ask(t.objectStore('kv').put(v, k)));
export const all = () => run('tx', 'readonly', t => ask(t.objectStore('tx').getAll()));
export const pending = () => run('tx', 'readonly', t => ask(t.objectStore('tx').index('p').getAll(1)));

export const save = d => run('tx', 'readwrite', async t => {
  const s = t.objectStore('tx');
  const old = await ask(s.get(d.id));
  await ask(s.put({ id: d.id, d, p: 1, seq: (old?.seq || 0) + 1, err: '' }));
});

/** 後端確認收到。若送出後又改過（seq 不同），保留為未同步。 */
export const ack = (sent, results) => run('tx', 'readwrite', async t => {
  const s = t.objectStore('tx');
  for (const r of results) {
    const was = sent.find(x => x.id === r.id);
    const now = was && await ask(s.get(r.id));
    if (!now || now.seq !== was.seq) continue;
    if (r.status === 'rejected') await ask(s.put({ ...now, err: r.message || '資料有誤' }));
    else if (now.d['已刪除']) await ask(s.delete(r.id));
    else await ask(s.put({ ...now, p: 0, err: '' }));
  }
});

/** 用試算表的內容更新本機；未同步的資料一律保留。 */
export const applyPull = (data, hash) => run(['tx', 'kv'], 'readwrite', async t => {
  const s = t.objectStore('tx');
  const local = new Map((await ask(s.getAll())).map(r => [r.id, r]));
  for (const row of data.rows) {
    const d = Object.fromEntries(data.cols.map((c, i) => [c, row[i]]));
    const mine = local.get(d.id);
    local.delete(d.id);
    if (!mine?.p) await ask(s.put({ id: d.id, d, p: 0, seq: mine?.seq || 0, err: '' }));
  }
  for (const r of local.values()) if (!r.p) await ask(s.delete(r.id));
  const kv = t.objectStore('kv');
  await ask(kv.put(data.meta, 'meta'));
  await ask(kv.put(data.skipped, 'skipped'));
  await ask(kv.put(hash, 'hash'));
});

/** 清除已同步的本機資料，準備重新下載。有未同步資料時拒絕。 */
export const clearSynced = () => run(['tx', 'kv'], 'readwrite', async t => {
  const s = t.objectStore('tx');
  if (await ask(s.index('p').count(1))) throw new Error('還有未同步的資料，不能清除');
  await ask(s.clear());
  await ask(t.objectStore('kv').put('', 'hash'));
});
