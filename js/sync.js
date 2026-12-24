import * as DB from './db.js';

const BATCH = 100;
const isMonth = r => r.id.startsWith('m:');
export const ERRORS = {
  auth: '金鑰不正確，請到「更多」重新輸入',
  network: '連不上網路，稍後會自動重試',
  busy: '後端忙碌中，稍後會自動重試',
  old: '後端還是舊版，請先更新 Apps Script',
  action: '後端還是舊版，請先更新 Apps Script',
  changed: '試算表剛才有變動，已重新載入，請再改一次',
  pending: '還有未同步的資料，請先等同步完成',
  reply: '後端回應異常，請檢查網址或部署設定',
};

export function validUrl(u) {
  if (/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(u)) return true;
  return ['localhost', '127.0.0.1'].includes(location.hostname) && u.startsWith(location.origin + '/');
}

export async function post(cfg, body) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 60000);
  let res, text;
  try {
    // text/plain 可避免瀏覽器送出 Apps Script 不支援的預檢請求
    res = await fetch(cfg.url, {
      method: 'POST', credentials: 'omit', signal: stop.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, key: cfg.key }),
    });
    text = await res.text();
  } catch { throw new Error('network'); } finally { clearTimeout(timer); }
  let out;
  try { out = JSON.parse(text); } catch { throw new Error('reply'); }
  if (!out.ok) throw Object.assign(new Error(out.error || 'reply'), { detail: out.message });
  return out;
}

let running = null, again = false, saving = null;

/** 送出未同步資料並取回最新內容。同時間只跑一個；執行中再呼叫會在結束後補跑一次。 */
export function sync() {
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await saving?.catch(() => {}); await once(); } while (again); } finally { running = null; }
  })();
  return running;
}

/** 手機目前的內容雜湊；parts 是各月份的雜湊，後端只回傳不同的月份。 */
const known = async () => { const hash = await DB.get('hash') || ''; return { hash, parts: hash && await DB.get('parts') || {} }; };

async function once() {
  const cfg = await DB.get('cfg');
  if (!cfg) return;
  const tried = new Set();
  for (;;) {
    const waiting = (await DB.pending()).filter(r => !tried.has(r.id));
    const batch = waiting.slice(0, BATCH);
    batch.forEach(r => tried.add(r.id));
    const out = await post(cfg, {
      action: 'sync', ...await known(),
      changes: batch.filter(r => !isMonth(r)).map(r => r.d), months: batch.filter(isMonth).map(r => r.d),
    });
    const results = [...out.results, ...(out.monthResults || []).map(r => ({ ...r, id: 'm:' + r.id }))];
    await DB.ack(batch, results);
    if (!out.monthResults) { if (out.data) await DB.applyPull(out.data, ''); throw new Error('old'); }
    if (out.status) await DB.set('status', out.status);
    const stale = results.some(r => r.status === 'stale');
    if (out.data) await DB.applyPull(out.data, out.hash);
    else if (stale) await DB.set('hash', '');
    if (waiting.length <= BATCH && !(stale && !out.data)) break;
  }
  await DB.set('lastSync', Date.now());
}

/** 讀取收件匣，並送出按過「略過」的編號。後端是舊版時當作沒有收件匣。 */
export async function pullInbox() {
  const cfg = await DB.get('cfg'), skip = await DB.get('inboxSkip') || [];
  if (!cfg) return;
  let out;
  try { out = await post(cfg, { action: 'inbox', skip }); } catch (e) {
    if (e.message !== 'action') throw e;
    out = { off: true, rows: [] };
  }
  await DB.set('inbox', out);
  if (!out.off && skip.length) await DB.set('inboxSkip', (await DB.get('inboxSkip') || []).filter(id => !skip.includes(id)));
}

/** 讀取某一期帳單；marks 是「不用記」的變更。 */
export const pullBills = async (month, marks = []) => post(await DB.get('cfg'), { action: 'bills', month, marks });

/** 修改類別、付款方式、旅程、固定收支。需要連線；先把手機上的資料送完再改。 */
export async function saveTable(table, base, rows, rename) {
  const cfg = await DB.get('cfg');
  if ((await DB.pending()).length) await sync();
  if ((await DB.pending()).length) throw new Error('pending');
  while (running) await running.catch(() => {}); // 和同步輪流，較舊的內容才不會蓋掉剛存好的
  saving = (async () => {
    const out = await post(cfg, { action: 'table', table, base, rows, rename, parts: (await known()).parts });
    await DB.applyPull(out.data, out.hash);
  })();
  try { await saving; } catch (e) {
    saving = null;
    if (e.message === 'changed') { await DB.set('hash', ''); await sync(); }
    throw e;
  } finally { saving = null; }
}
