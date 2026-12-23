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

export function sums(list) {
  let out = 0, income = 0;
  for (const t of list) t['類型'] === '收入' ? income += t['總額'] : out += t['總額'];
  return { out, income };
}

/** 最近常記的組合：從最近 200 筆支出找出現兩次以上的。 */
export function frequent(list, max = 8) {
  const keys = ['帳本', '付款人', '大類', '子類', '名稱', '付款方式'];
  const map = new Map();
  [...list].filter(t => t['類型'] === '支出')
    .sort((a, b) => a['建立時間'] < b['建立時間'] ? 1 : -1).slice(0, 200)
    .forEach(t => {
      const k = JSON.stringify(keys.map(c => t[c]));
      if (!map.has(k)) map.set(k, { n: 0, v: Object.fromEntries(keys.map(c => [c, t[c]])) });
      map.get(k).n++;
    });
  return [...map.values()].filter(x => x.n > 1).sort((a, b) => b.n - a.n).slice(0, max).map(x => x.v);
}

export function tripOn(trips, date) {
  return trips.find(t => t['開始日'] && t['結束日'] && t['開始日'] <= date && date <= t['結束日']) || null;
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
