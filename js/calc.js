// 純計算函式：不碰畫面、不碰網路，方便測試。後端 gas/Code.gs 的 normalize_ 有相同規則。

/** 四捨五入到整數，.5 往絕對值較大的方向進位。 */
export function round(n) {
  return n === 0 ? 0 : Math.sign(n) * Math.floor(Math.abs(n) + 0.5 + 1e-7) || 0;
}

/** 台灣時間（固定 UTC+8，不受手機時區影響）。 */
export function stamp(now = Date.now()) {
  return new Date(Number(now) + 8 * 3600e3).toISOString().replace('Z', '+08:00');
}
export function today(now = Date.now()) {
  return stamp(now).slice(0, 10);
}

/** 移動日期。unit 為 day／month／year；月底遇到較短的月份會改用當月最後一天。 */
export function shift(date, unit, n) {
  const [y, m, d] = date.split('-').map(Number);
  if (unit === 'day') return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  const months = y * 12 + (m - 1) + (unit === 'year' ? 12 * n : n);
  const ny = Math.floor(months / 12), nm = months % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ny, nm, Math.min(d, last))).toISOString().slice(0, 10);
}
export function weekday(date) {
  return '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
}

/** 計算「120+35-20」。最後多按的符號會忽略；開頭可以是負號（退款）。 */
export function evaluate(expr) {
  const parts = String(expr).match(/[+-]?\d+(\.\d*)?|[+-]?\.\d+/g) || [];
  return Math.round(parts.reduce((sum, p) => sum + Number(p), 0) * 100) / 100;
}

/** 按下一個鍵之後的算式。 */
export function press(expr, key, decimals = false) {
  if (key === 'back') return expr.slice(0, -1);
  if (key === '+' || key === '-') {
    if (expr === '' || expr === '-') return key === '-' ? '-' : expr;
    return expr.replace(/[+\-.]$/, '') + key;
  }
  const term = expr.match(/[\d.]*$/)[0];
  if (key === '.') return !decimals || term.includes('.') ? expr : expr + (term ? '.' : '0.');
  let next = term + key;
  if (!next.includes('.')) next = next.replace(/^0+(?=\d)/, '');
  if (next.replace('.', '').length > 10 || /\.\d{3,}$/.test(next)) return expr;
  return expr.slice(0, expr.length - term.length) + next;
}

export function autoFee(twd, rate) {
  return round(twd * rate);
}

/** 由輸入內容算出完整的一筆，套用收入／私帳的固定規則。 */
export function complete(t) {
  const x = { ...t };
  if (x['類型'] === '收入') x['帳本'] = '私帳';
  if (x['帳本'] === '私帳') { x['付款人'] = '我'; x['我的比例'] = 1; x['結算月份'] = ''; }
  if (x['幣別'] === 'TWD') x['匯率'] = 1;
  x['台幣金額'] = round(x['原幣金額'] * x['匯率']);
  x['海外手續費'] = round(x['海外手續費'] || 0);
  x['總額'] = x['台幣金額'] + x['海外手續費'];
  return x;
}

/** 每筆負擔，保留小數。 */
export function myShare(t) { return t['總額'] * t['我的比例']; }
export function partnerShare(t) { return t['總額'] - myShare(t); }

/* 代墊：先幫別人付、之後會收回的錢。記私帳，不算進支出；子類「還款」記負數，其他子類都是墊付（店家退款也是負數）。 */
export const ADVANCE = '代墊', REPAY = '還款', ADVANCE_SUBS = ['墊付', REPAY];
export const isAdvance = t => t['類型'] === '支出' && t['帳本'] === '私帳' && t['大類'] === ADVANCE;
/** paid 墊付總額、back 已還（正數）、left 還沒收回。 */
export function advances(list) {
  let paid = 0, back = 0;
  for (const t of list) if (isAdvance(t)) t['子類'] === REPAY ? back -= t['總額'] : paid += t['總額'];
  return { paid, back, left: paid - back };
}
/** 旅程合計：all 是整趟實際花掉的錢，含墊付、不扣還款；mine 是我的負擔，不含代墊。 */
export function tripSum(list) {
  const own = list.filter(t => t['類型'] === '支出' && !isAdvance(t)), adv = advances(list);
  return { ...adv, all: own.reduce((s, t) => s + t['總額'], 0) + adv.paid, mine: own.reduce((s, t) => s + mineOf(t), 0) };
}

/** 支出不含代墊；代墊另外放在 advance（墊付減還款）。 */
export function sums(list) {
  let out = 0, income = 0;
  for (const t of list) t['類型'] === '收入' ? income += t['總額'] : isAdvance(t) || (out += t['總額']);
  return { out, income, advance: advances(list).left };
}

/** 最近常記的組合：從最近 200 筆支出找出現兩次以上的。 */
export function frequent(list, max = 8) {
  const keys = ['帳本', '付款人', '大類', '子類', '名稱', '付款方式'];
  const map = new Map();
  [...list].filter(t => t['類型'] === '支出' && !isAdvance(t))
    .sort((a, b) => a['建立時間'] < b['建立時間'] ? 1 : -1).slice(0, 200)
    .forEach(t => {
      const k = JSON.stringify(keys.map(c => t[c]));
      if (!map.has(k)) map.set(k, { n: 0, v: Object.fromEntries(keys.map(c => [c, t[c]])) });
      map.get(k).n++;
    });
  return [...map.values()].filter(x => x.n > 1).sort((a, b) => b.n - a.n).slice(0, max).map(x => x.v);
}

/** 同一天、同類型、同總額的其他交易。修改時日期和總額都沒變就不用再提醒。 */
export function sameAs(list, t, old = null) {
  if (old && old['日期'] === t['日期'] && old['總額'] === t['總額']) return [];
  return list.filter(x => x.id !== t.id && x['日期'] === t['日期'] && x['類型'] === t['類型'] && x['總額'] === t['總額']);
}

/** 由原本的支出產生退款：沿用帳本、付款人、比例、類別、旅程與付款方式，金額變負數，不含手續費。 */
export function refundOf(t, date) {
  const name = t['名稱'] || t['子類'] || t['大類'];
  return complete({
    ...t, '日期': date, '名稱': (name.endsWith('退款') ? name : name.slice(0, 198) + '退款'), '原幣金額': -t['原幣金額'], '海外手續費': 0,
    '結算月份': t['帳本'] === '公帳' ? date.slice(0, 7) : '', '固定規則 id': '', '備註': `原本那筆：${t['日期'].replaceAll('-', '/')}`,
  });
}
export const canRefund = t => t['類型'] === '支出' && t['總額'] > 0;

export function tripOn(trips, date) {
  return trips.find(t => t['狀態'] !== '已結束' && t['開始日'] && t['結束日'] && t['開始日'] <= date && date <= t['結束日']) || null;
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}

/* ---------- 公帳月結與統計 ---------- */

const total = (list, fn) => list.reduce((s, t) => s + fn(t), 0);

/** 這一筆讓「對方應轉」增加多少：對方的負擔，減掉對方已經付的。 */
export function dueOf(t) {
  return t['帳本'] !== '公帳' ? 0 : partnerShare(t) - (t['付款人'] === '我' ? 0 : t['總額']);
}
/** 公帳月結。list 是該結算月份的公帳；due 正數表示對方轉給我。 */
export function settle(list, adjust = 0) {
  const all = total(list, t => t['總額']);
  const paid = total(list.filter(t => t['付款人'] !== '我'), t => t['總額']);
  const burden = total(list, partnerShare);
  return { all, paid, mine: all - paid, burden, adjust, due: round(burden - paid + adjust) };
}
export const inMonth = (list, month) => list.filter(t => t['帳本'] === '公帳' && t['結算月份'] === month);

/** 我真正負擔的花費，以及它在私帳統計裡屬於哪一行。 */
export const mineOf = t => t['帳本'] === '公帳' ? myShare(t) : t['總額'];
export const SHARED_LINE = '家庭公支出';
export const lineOf = t => t['帳本'] === '公帳' && t['大類'] !== '旅遊' ? SHARED_LINE : t['大類'];

/** 依 key 分組加總，金額大的在前。 */
export function group(list, key, amount) {
  const m = new Map();
  for (const t of list) m.set(key(t), (m.get(key(t)) || 0) + amount(t));
  return [...m].map(([name, sum]) => ({ name, sum })).sort((a, b) => b.sum - a.sum);
}

/** 某個已結月份之後，第一個還沒結的月份。 */
export function nextOpen(month, isSettled) {
  let m = month;
  do m = shift(m + '-01', 'month', 1).slice(0, 7); while (isSettled(m));
  return m;
}

/**
 * 新增、修改、刪除會不會碰到已結月份。old／now 沒有就給 null。
 * 新的一筆落在已結月份：改算到之後第一個未結月份。
 * 已結的一筆被修改：它留在原月份，差額 adjust 放進 target 月份的調整金額。
 * 不需要處理時回傳 null。
 */
export function lockedChange(old, now, isSettled) {
  const at = t => t && t['帳本'] === '公帳' && isSettled(t['結算月份']) ? t['結算月份'] : '';
  const from = at(old);
  let to = at(now), month = now?.['帳本'] === '公帳' ? now['結算月份'] : '';
  if (from && to) month = to = from;
  else if (to) { month = nextOpen(to, isSettled); }
  const adjust = from ? (to ? dueOf(now) : 0) - dueOf(old) : 0;
  const locked = from || to;
  if (!locked || from && to && !adjust) return month && month !== now?.['結算月份'] ? { month, adjust: 0, silent: true } : null;
  return { locked, month, adjust, target: from ? nextOpen(from, isSettled) : month };
}

/* ---------- 固定收支（後端 periods_、fixedId_ 有相同規則） ---------- */

/** 從開始日到 until（含）應該有的每一期。 */
export function periods(rule, until) {
  const out = [], yearly = rule['週期'] === '每年';
  const end = rule['結束日'] && rule['結束日'] < until ? rule['結束日'] : until;
  let y = Number(rule['開始日'].slice(0, 4)), m = Number((yearly ? rule['日期'] : rule['開始日'].slice(5)).slice(0, 2));
  const day = Number(yearly ? rule['日期'].slice(3) : rule['日期']);
  for (let i = 0; i < 1200; i++) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), ym = `${y}-${String(m).padStart(2, '0')}`;
    const date = `${ym}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (date > end || rule['總期數'] && out.length >= rule['總期數']) break;
    if (date >= rule['開始日']) out.push({ period: yearly ? String(y) : ym, date });
    if (yearly) y++; else if (++m > 12) { m = 1; y++; }
  }
  return out;
}
export const fixedId = (rule, period) => rule.id.slice(0, 24) + period.replace('-', '').padStart(12, '0');

export function fixedTx(rule, p) {
  return complete({
    id: fixedId(rule, p.period), '日期': p.date, '類型': rule['類型'], '帳本': rule['帳本'], '付款人': rule['付款人'], '大類': rule['大類'], '子類': rule['子類'],
    '旅程': '', '名稱': rule['名稱'], '幣別': 'TWD', '原幣金額': rule['金額'], '匯率': 1, '海外手續費': 0, '我的比例': rule['我的比例'],
    '付款方式': rule['付款方式'], '結算月份': p.date.slice(0, 7), '固定規則 id': `${rule.id}:${p.period}`, '備註': '', '建立時間': '', '更新時間': '', '已刪除': false,
  });
}
/** 已到期、還沒確認或略過的「到期確認」項目。known 是已經處理過的交易 id。 */
export function dueList(rules, known, date) {
  return rules.filter(r => r['啟用'] && r['模式'] === '到期確認')
    .flatMap(rule => periods(rule, date).map(p => ({ rule, ...p, id: fixedId(rule, p.period) })))
    .filter(x => !known.has(x.id)).sort((a, b) => a.date < b.date ? -1 : 1);
}

/* ---------- 收件匣（其他 AI 記的帳）與帳單對帳 ---------- */

/** 把收件匣的一列轉成交易。problems 是要先修改的地方；有問題的欄位留空或用安全的預設值。 */
export function inboxTx(row, { cats, pays, trips, partner }) {
  const problems = [], s = k => String(row[k] ?? '').trim();
  const m = s('日期').match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  let date = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
  if (date && (isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date)) date = '';
  if (!date) problems.push('日期不正確');
  const raw = s('金額').replace(/[,，\s]|NT\$|\$|元/g, '').replace('−', '-');
  const amount = /^-?\d+(\.\d+)?$/.test(raw) ? round(Number(raw)) : 0;
  if (!amount) problems.push(raw && raw !== '0' ? `金額「${s('金額')}」看不懂` : '沒有金額');
  const on = cats.filter(c => c['啟用']), big = s('大類'), sub = s('子類');
  const same = on.filter(c => c['大類'] === big), hit = same.find(c => c['子類'] === sub);
  const type = (hit || same[0])?.['類型'] || '支出';
  if (!same.length) problems.push(big ? `沒有「${big}」這個類別` : '沒有類別');
  else if (!hit) problems.push(sub ? `「${big}」沒有「${sub}」這個子類` : '沒有子類');
  const income = type === '收入', book = income ? '私帳' : s('帳本'), who = income ? '我' : s('付款人');
  if (!['公帳', '私帳'].includes(book)) problems.push('沒有寫公帳或私帳');
  if (!['我', partner].includes(who)) problems.push('付款人不正確');
  if (book === '私帳' && who === partner) problems.push(`${partner}付的不會是私帳`);
  if (big === ADVANCE && book === '公帳') problems.push('代墊要記私帳');
  if (big === ADVANCE && sub === REPAY && amount > 0) problems.push('還款要記負數');
  const mine = who !== partner, pay = s('付款方式'), known = pays.some(p => p['啟用'] && p['名稱'] === pay);
  if (mine && pay && !known) problems.push(`沒有「${pay}」這個付款方式`);
  const trip = s('旅程'), okTrip = trips.some(t => t['名稱'] === trip);
  if (trip && !income && !okTrip) problems.push(`沒有「${trip}」這個旅程`);
  const day = date || today();
  const t = complete({
    id: row['編號'], '日期': day, '類型': type, '帳本': book === '公帳' ? '公帳' : '私帳', '付款人': mine ? '我' : partner,
    '大類': same.length ? big : '', '子類': hit ? sub : '', '旅程': !income && okTrip ? trip : '', '名稱': s('名稱').slice(0, 200),
    '幣別': 'TWD', '原幣金額': amount, '匯率': 1, '海外手續費': 0, '我的比例': 0.5, '付款方式': mine && known ? pay : '',
    '結算月份': day.slice(0, 7), '固定規則 id': '', '備註': s('備註').slice(0, 1000), '建立時間': '', '更新時間': '', '已刪除': false,
  });
  return { t, problems };
}

/* ---------- 信用卡回饋上限 ---------- */

/** 日期所在的這一期。結帳日 0 表示曆月；結帳日 6 表示 7 日到下個月 6 日。月底較短時用當月最後一天。 */
export function capPeriod(day, date) {
  const first = date.slice(0, 7) + '-01', close = n => {
    const m = shift(first, 'month', n), last = shift(shift(m, 'month', 1), 'day', -1);
    return day && day < Number(last.slice(8)) ? m.slice(0, 8) + String(day).padStart(2, '0') : last;
  };
  const n = date <= close(0) ? 0 : 1;
  return { from: shift(close(n - 1), 'day', 1), to: close(n) };
}
export const capSkips = cap => cap['不計入'].split('\n').filter(Boolean);
/** 這一期算進上限的交易。刷卡額不含海外手續費；公帳與代墊算整筆，因為都是刷我的卡。 */
export function capList(cap, list, date) {
  const { from, to } = capPeriod(cap['結帳日'], date), skip = new Set(capSkips(cap));
  return list.filter(t => t['付款方式'] === cap['付款方式'] && t['日期'] >= from && t['日期'] <= to && t['類型'] === '支出' && t['付款人'] === '我'
    && !(isAdvance(t) && t['子類'] === REPAY) && !skip.has(t['大類']) && !skip.has(`${t['大類']}＞${t['子類']}`));
}
export function capUse(cap, list, date) {
  const used = capList(cap, list, date).reduce((s, t) => s + t['台幣金額'], 0), max = cap['上限'];
  return { ...capPeriod(cap['結帳日'], date), used, max, left: Math.max(0, max - used), level: used >= max ? 100 : used >= max * 0.8 ? 80 : 0 };
}
/** 這次存檔讓哪些卡剛好跨過 80% 或滿額。seen 是已經提醒過的，同一期同一個門檻只提醒一次。 */
export function capAlerts(caps, before, after, date, seen = []) {
  return caps.filter(c => c['啟用']).flatMap(cap => {
    const a = capUse(cap, before, date), z = capUse(cap, after, date), key = [cap['名稱'], z.from, z.level].join('|');
    return z.level > a.level && !seen.includes(key) ? [{ cap, key, ...z }] : [];
  });
}

const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const word = s => s.normalize('NFKC').toLowerCase();
/** 帳單上的卡片對應到 app 的付款方式。帳單只寫銀行時，用該銀行排序最前面的；寫了卡名卻對不上就回傳空白，讓使用者自己選。pays 要先依排序排好。 */
export function billPay(bill, pays) {
  const list = pays.filter(p => p['啟用'] && p['名稱'].startsWith(bill.bank)).map(p => p['名稱']);
  if (list.length < 2 || !bill.card || bill.card === bill.bank) return list[0] || '';
  const card = word(bill.card), hit = list.filter(n => word(n.slice(bill.bank.length)).split(/\s+/).filter(Boolean).every(w => card.includes(w)));
  return hit.length === 1 ? hit[0] : '';
}
const FEE = /手續費|國外交易服務/;
/** 銀行自己加的小項目：海外手續費與刷卡回饋。通常不會單獨記帳，對帳頁收在一起。 */
export const isBankItem = r => { const n = r.name.normalize('NFKC'); return /國外交易/.test(n) && /服務|手續/.test(n) || r.amount < 0 && /回饋/.test(n); };
/**
 * 每筆帳單各找一筆金額相同、日期相近的帳，一筆帳只能對一次。回傳「帳單 key → 交易 id」。
 * 先配日期最近、銀行相同的。美元帳的匯率是估的，差 3% 以內算相同；海外手續費另列一行時，對到那筆帳的手續費。
 */
export function matchBills(rows, list) {
  const pairs = [], fee = r => r.amount > 0 && FEE.test(r.name.normalize('NFKC'));
  if (!rows.length) return new Map();
  const dates = rows.map(r => r.date).sort(), from = shift(dates[0], 'day', -45), to = shift(dates.at(-1), 'day', 45);
  list = list.filter(t => t['日期'] >= from && t['日期'] <= to);
  const near = (a, b, p) => Math.abs(a - b) <= Math.abs(b) * p;
  for (const r of rows) for (const t of list) {
    const gap = days(r.date, t['日期']);
    if (gap > (r.amount < 0 ? 45 : 10)) continue;
    const isFee = fee(r) && t['海外手續費'] > 0 && Math.abs(t['海外手續費'] - r.amount) <= Math.max(1, r.amount * 0.03);
    const same = t['類型'] === '收入' ? -t['總額'] === r.amount : t['總額'] === r.amount || t['台幣金額'] === r.amount
      || t['幣別'] !== 'TWD' && (near(t['總額'], r.amount, 0.03) || near(t['台幣金額'], r.amount, 0.03));
    if (!isFee && !same) continue;
    pairs.push({ r, t, use: (isFee && !same ? 'fee:' : '') + t.id, score: gap + (t['付款方式'].startsWith(r.bank) ? 0 : 3) + (t['付款人'] === '我' ? 0 : 5) });
  }
  const out = new Map(), used = new Set();
  for (const { r, t, use } of pairs.sort((a, b) => a.score - b.score)) {
    if (out.has(r.key) || used.has(use)) continue;
    out.set(r.key, t.id); used.add(use);
  }
  return out;
}

/** 匯出 CSV：加 BOM 讓 Excel 正確顯示中文；像公式的文字前面加單引號。 */
export function csv(cols, list) {
  const cell = v => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return '\ufeff' + [cols, ...list.map(t => cols.map(c => t[c]))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** 排序：order 是「項目 → 排序」，只改排序欄，不在 order 裡的維持原樣。 */
const orderKey = r => JSON.stringify([r['類型'], r['大類'], r['子類'], r['名稱']]);
export const orderOf = rows => new Map(rows.map(r => [orderKey(r), r['排序']]));
export const withOrder = (rows, order) => rows.map(r => order.has(orderKey(r)) ? { ...r, '排序': order.get(orderKey(r)) } : r);
