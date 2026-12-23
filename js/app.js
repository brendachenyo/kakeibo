import * as C from './calc.js';
import * as DB from './db.js';
import { sync, post, validUrl, ERRORS } from './sync.js';
import { icon } from './icons.js';

const VERSION = '1.0.0'; // 與 sw.js 相同
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => C.round(n).toLocaleString('en-US').replace('-', '−');
const EMPTY_FILTER = { book: '', payer: '', big: '', trip: '', pay: '', from: '', to: '' };

const S = {
  cfg: null, meta: null, tx: [], recs: [], last: {}, lastSync: 0, skipped: 0,
  tab: 'list', mode: 'month', date: C.today(), q: '', filter: { ...EMPTY_FILTER }, filterOpen: false, limit: 300,
  form: null, busy: false, error: '', detail: '', update: false,
};

/* ---------- 資料 ---------- */

async function reload() {
  const [recs, meta, lastSync, skipped] = await Promise.all([DB.all(), DB.get('meta'), DB.get('lastSync'), DB.get('skipped')]);
  Object.assign(S, { recs, meta, lastSync, skipped, tx: recs.map(r => r.d).filter(t => !t['已刪除']) });
}
const waiting = () => S.recs.filter(r => r.p).length;
const partner = () => S.meta?.partner || '對方';
const byOrder = (a, b) => a['排序'] - b['排序'];
const cats = () => [...(S.meta?.['類別'] || [])].sort(byOrder);
const pays = () => [...(S.meta?.['付款方式'] || [])].sort(byOrder);
const trips = () => S.meta?.['旅程'] || [];

async function runSync(manual) {
  if (!S.cfg) return;
  S.busy = true; paintPill();
  try {
    await sync();
    S.error = S.detail = '';
    if (manual) toast('已同步');
  } catch (e) {
    S.error = ERRORS[e.message] || '同步失敗：' + (e.detail || e.message);
    if (manual) toast(S.error);
  }
  S.busy = false;
  await reload();
  // 正在輸入時不重畫底下的畫面，以免打斷搜尋或表單
  if (document.activeElement?.closest?.('#app input, #app select')) paintPill(); else render();
}

/* ---------- 共用畫面 ---------- */

function pillText() {
  const n = waiting();
  if (n) return { c: S.error ? 'wait err' : 'wait', t: `未同步 ${n} 筆` };
  if (S.error) return { c: 'err', t: '同步失敗' };
  return { c: '', t: S.busy ? '同步中' : '已同步' };
}
const pill = () => { const p = pillText(); return `<button class="pill ${p.c}" data-a="pill"><i></i><span>${p.t}</span></button>`; };
function paintPill() { document.querySelectorAll('.pill').forEach(el => { el.outerHTML = pill(); }); }

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
function confirmBox(title, text, yes) {
  return new Promise(done => {
    $('#modal').innerHTML = `<div class="shade"><div class="sheet" role="alertdialog" aria-label="${esc(title)}"><div class="bar"><h2>${esc(title)}</h2></div>
      <p style="padding:4px 6px">${esc(text)}</p><button class="btn danger" data-m="1">${esc(yes)}</button><button class="btn alt" data-m="">取消</button></div></div>`;
    $('#modal').onclick = e => {
      const b = e.target.closest('[data-m]');
      if (!b && !e.target.classList.contains('shade')) return;
      $('#modal').innerHTML = ''; done(!!b?.dataset.m);
    };
  });
}
const options = (list, now, blank) => (blank === undefined ? '' : `<option value="">${esc(blank)}</option>`) +
  list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}"${String(v) === String(now) ? ' selected' : ''}>${esc(t)}</option>`; }).join('');
const seg = (action, items, now) => `<div class="seg">${items.map(([v, t]) =>
  `<button data-a="${action}" data-v="${esc(v)}" class="${v === now ? 'on' : ''}" aria-pressed="${v === now}">${esc(t)}</button>`).join('')}</div>`;

/* ---------- 主畫面 ---------- */

const TABS = [['list', '明細', 'list'], ['stats', '統計', 'chart'], ['add', '記一筆', 'plus'], ['shared', '公帳', 'people'], ['more', '更多', 'more']];

function render() {
  if (!S.cfg || !S.meta) { $('#app').innerHTML = connectView(); return; }
  const keep = $('main')?.dataset.tab === S.tab ? $('main').scrollTop : 0;
  const body = { list: listView, more: moreView, stats: soonView, shared: soonView }[S.tab]();
  $('#app').innerHTML = `<header class="head"><h1>${TABS.find(t => t[0] === S.tab)[1]}</h1>${pill()}</header>
    <main data-tab="${S.tab}">${body}</main>
    <nav>${TABS.map(([k, t, i]) => `<button data-a="tab" data-v="${k}" class="${k === 'add' ? 'add' : k === S.tab ? 'on' : ''}">${icon(i)}${t}</button>`).join('')}</nav>`;
  $('main').scrollTop = keep;
}
const soonView = () => `<div class="empty"><p>這一頁在第二階段開放</p><p class="small">現在先記帳，資料之後會直接用來計算。</p></div>`;

function connectView() {
  const home = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return `<header class="head"><h1>連接記帳資料</h1></header><main>
    ${home ? '' : '<div class="card"><p>建議先把這一頁「加入主畫面」，再從主畫面的圖示開啟並填寫。瀏覽器和主畫面圖示的資料是分開存的。</p></div>'}
    <div class="card"><p class="mute small">只需要填一次，之後會記在這支手機。</p>
    <label class="field"><span>後端網址（以 /exec 結尾）</span><input id="c-url" inputmode="url" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" value="${esc(S.cfg?.url)}"></label>
    <label class="field"><span>金鑰</span><input id="c-key" type="password" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    <p id="c-msg" class="bad small" style="margin-top:10px" role="alert">${esc(S.cfg ? S.error : '')}</p>
    <button class="btn" data-a="connect">連接</button></div></main>`;
}

async function connect() {
  const cfg = { url: $('#c-url').value.trim(), key: $('#c-key').value.trim() };
  const say = t => { const m = $('#c-msg'); if (m) m.textContent = t; };
  if (!validUrl(cfg.url)) return say('網址格式不對，應該像 https://script.google.com/macros/s/⋯/exec');
  if (cfg.key.length < 32) return say('金鑰不完整，請重新複製一次');
  const btn = $('[data-a=connect]');
  document.activeElement?.blur?.();
  btn.disabled = true; say('連接中⋯');
  try {
    await post(cfg, { action: 'ping' });
    await DB.set('cfg', cfg);
    await DB.set('hash', '');
    S.cfg = cfg;
    navigator.storage?.persist?.();
    await runSync();
    if (S.meta) { closeLayer(); toast('連接成功'); }
  } catch (e) {
    say(ERRORS[e.message] || '連接失敗：' + (e.detail || e.message));
  }
  btn.disabled = false;
}

/* ---------- 明細 ---------- */

const PERIOD = { day: 10, month: 7, year: 4, all: 0 };
function visible() {
  const f = S.filter, q = S.q.trim().toLowerCase(), range = f.from || f.to;
  const head = S.date.slice(0, PERIOD[S.mode]);
  return S.tx.filter(t =>
    (range ? (!f.from || t['日期'] >= f.from) && (!f.to || t['日期'] <= f.to) : t['日期'].startsWith(head)) &&
    (!f.book || t['帳本'] === f.book) && (!f.payer || t['付款人'] === f.payer) && (!f.big || t['大類'] === f.big) &&
    (!f.trip || t['旅程'] === f.trip) && (!f.pay || t['付款方式'] === f.pay) &&
    (!q || [t['名稱'], t['備註'], t['大類'], t['子類'], t['旅程'], t['總額']].join('\n').toLowerCase().includes(q)),
  ).sort((a, b) => a['日期'] !== b['日期'] ? (a['日期'] < b['日期'] ? 1 : -1) : a['建立時間'] < b['建立時間'] ? 1 : -1);
}
function periodLabel() {
  const [y, m, d] = S.date.split('-').map(Number);
  return S.mode === 'day' ? `${y}/${m}/${d}（${C.weekday(S.date)}）` : S.mode === 'month' ? `${y} 年 ${m} 月` : `${y} 年`;
}
function listView() {
  const f = S.filter, n = Object.values(f).filter(Boolean).length, range = f.from || f.to;
  const names = k => [...new Set(S.tx.map(t => t[k]).filter(Boolean))];
  return `${seg('mode', [['day', '日'], ['month', '月'], ['year', '年'], ['all', '全部']], S.mode)}
    ${range ? `<div class="period"><span class="mute small" style="padding:12px 4px">${esc(f.from || '最早')} 到 ${esc(f.to || '最新')}</span></div>`
    : S.mode === 'all' ? '' : `<div class="period"><button data-a="move" data-v="-1" aria-label="上一期">${icon('left')}</button>
      <button data-a="now" aria-label="回到今天">${periodLabel()}</button><button data-a="move" data-v="1" aria-label="下一期">${icon('right')}</button></div>`}
    <div class="search"><input id="q" type="search" enterkeyhint="search" placeholder="搜尋名稱、備註、類別、金額" aria-label="搜尋" value="${esc(S.q)}">
      <button class="icon-btn ${n ? 'on' : ''}" data-a="filter" aria-label="篩選" aria-expanded="${S.filterOpen}">${icon('filter')}</button></div>
    ${S.filterOpen ? `<div class="card"><div class="two">
      <label class="field"><span>帳本</span><select data-f="book">${options(['公帳', '私帳'], f.book, '全部')}</select></label>
      <label class="field"><span>付款人</span><select data-f="payer">${options(['我', partner()], f.payer, '全部')}</select></label>
      <label class="field"><span>類別</span><select data-f="big">${options([...new Set([...cats().map(c => c['大類']), ...names('大類')])], f.big, '全部')}</select></label>
      <label class="field"><span>付款方式</span><select data-f="pay">${options([...new Set([...pays().map(p => p['名稱']), ...names('付款方式')])], f.pay, '全部')}</select></label>
      <label class="field"><span>開始日期</span><input type="date" data-f="from" value="${f.from}"></label>
      <label class="field"><span>結束日期</span><input type="date" data-f="to" value="${f.to}"></label></div>
      <label class="field"><span>旅程</span><select data-f="trip">${options([...new Set([...trips().map(t => t['名稱']), ...names('旅程')])], f.trip, '全部')}</select></label>
      <button class="btn alt" data-a="clear">清除篩選</button></div>` : ''}
    <div id="result">${resultView()}</div>`;
}
function resultView() {
  const list = visible(), sum = C.sums(list);
  let html = `<div class="totals" style="margin-top:12px"><div><span class="mute small">支出</span><b class="num">${money(sum.out)}</b></div>
    <div><span class="mute small">收入</span><b class="num in">${money(sum.income)}</b></div><div><span class="mute small">筆數</span><b class="num">${list.length}</b></div></div>
    <p class="mute small" style="padding:6px 4px 0">支出以整筆總額計算，公帳還沒有對分。</p>`;
  if (!list.length) return html + `<div class="empty"><p>這段期間沒有紀錄</p></div>`;
  const wait = new Set(S.recs.filter(r => r.p).map(r => r.id));
  const color = new Map(cats().map(c => [c['大類'], c]));
  const daily = new Map();
  list.forEach(t => daily.has(t['日期']) ? daily.get(t['日期']).push(t) : daily.set(t['日期'], [t]));
  let shown = 0;
  for (const [day, items] of daily) {
    if (shown >= S.limit) break;
    shown += items.length;
    const s = C.sums(items);
    html += `<div class="day num"><span>${day.replaceAll('-', '/')}（${C.weekday(day)}）</span><span>${s.income ? `收 ${money(s.income)}　` : ''}支 ${money(s.out)}</span></div><div class="rows">${items.map(t => {
      const c = color.get(t['大類']) || {}, inc = t['類型'] === '收入';
      const info = [t['名稱'] && (t['子類'] || t['大類']), inc ? '' : t['帳本'], t['付款人'] !== '我' && t['付款人'] + '付', t['付款方式'], t['旅程']].filter(Boolean);
      return `<button class="row" data-a="edit" data-v="${esc(t.id)}"><span class="badge" style="background:${/^#[0-9a-f]{3,8}$/i.test(c['顏色']) ? c['顏色'] : '#7b7f86'}">${icon(c['圖示'], 22)}</span>
        <span class="mid"><span>${esc(t['名稱'] || t['子類'] || t['大類'])}</span><span class="mute small">${esc(info.join('・'))}</span></span>
        <span class="amt num ${inc ? 'in' : ''}">${inc ? '+' : ''}${money(t['總額'])}<small>${wait.has(t.id) ? '未同步' : t['幣別'] === 'USD' ? 'USD ' + esc(t['原幣金額']) : t['海外手續費'] ? '含手續費 ' + money(t['海外手續費']) : ''}</small></span></button>`;
    }).join('')}</div>`;
  }
  if (shown < list.length) html += `<button class="btn alt" data-a="limit">再顯示 ${Math.min(300, list.length - shown)} 筆</button>`;
  return html;
}

/* ---------- 更多 ---------- */

function moreView() {
  const n = waiting(), bad = S.recs.filter(r => r.err);
  const time = S.lastSync ? C.stamp(S.lastSync).slice(0, 16).replace('T', ' ') : '尚未同步';
  return `${S.update ? '<div class="card"><h2>有新版本</h2><p>未同步的資料會保留。</p><button class="btn" data-a="refresh">更新</button></div>' : ''}
    <div class="card"><h2>同步狀態</h2><p>未同步：<b class="num">${n}</b> 筆</p><p>上次同步：<span class="num">${time}</span></p>
      ${S.error ? `<p class="bad">${esc(S.error)}</p>` : ''}${S.skipped ? `<p class="bad">試算表有 ${S.skipped} 列沒有 id 或 id 重複，沒有載入。</p>` : ''}
      ${bad.map(r => `<p class="bad">「${esc(r.d['名稱'] || r.d['大類'])}」${esc(r.d['日期'])} 無法寫入：${esc(r.err)}。請到明細修改。</p>`).join('')}
      <button class="btn" data-a="sync" ${S.busy ? 'disabled' : ''}>${S.busy ? '同步中⋯' : '立即同步'}</button>
      <button class="btn alt" data-a="reset" ${n || S.busy ? 'disabled' : ''}>清除本機資料並重新下載</button>
      ${n ? '<p class="mute small">有未同步資料時不能清除。</p>' : ''}</div>
    <div class="card"><h2>不要記的項目</h2><p>以下項目會造成重複計算：</p><p>繳信用卡費、自己帳戶之間轉帳、買賣股票、${esc(partner())}的月結轉帳。</p>
      <p class="mute small">退款：輸入金額時先按「−」。海外刷卡：在記一筆的「更多」打開「加海外手續費」。</p></div>
    <div class="card"><h2>資料與金鑰</h2><p>資料都存在你的 Google 試算表。</p>
      ${/^https:\/\/docs\.google\.com\//.test(S.meta.url) ? `<a class="btn alt" href="${esc(S.meta.url)}" target="_blank" rel="noopener">打開試算表</a>` : ''}
      <button class="btn alt" data-a="rekey">更換金鑰</button></div>
    <p class="mute small" style="text-align:center;padding:20px">版本 ${VERSION}</p>`;
}

/* ---------- 記一筆 ---------- */

function newForm(from) {
  const date = C.today();
  const active = pays().filter(p => p['啟用']);
  const pay = active.some(p => p['名稱'] === S.last.pay) ? S.last.pay : active[0]?.['名稱'] || '';
  const t = from
    ? { ...from, '日期': date, '結算月份': from['帳本'] === '公帳' ? date.slice(0, 7) : '', '固定規則 id': '' }
    : {
      '日期': date, '類型': '支出', '帳本': S.last.book || '私帳', '付款人': '我', '大類': S.last.big || cats().find(c => c['類型'] === '支出' && c['啟用'])?.['大類'] || '',
      '子類': '', '旅程': '', '名稱': '', '幣別': 'TWD', '匯率': 1, '海外手續費': 0, '我的比例': 0.5, '付款方式': pay, '結算月份': '', '固定規則 id': '', '備註': '',
    };
  t.id = C.uuid();
  t['建立時間'] = '';
  S.form = { t, isNew: true, expr: from ? String(from['原幣金額']) : '', ...feeState(t), lastPay: pay, autoTrip: '', skipTrip: !!from, more: false };
  if (!from) applyTrip();
  openEntry();
}
function editForm(id) {
  const t = S.tx.find(x => x.id === id);
  if (!t) return;
  S.form = { t: { ...t }, isNew: false, expr: String(t['原幣金額']), ...feeState(t), lastPay: t['付款方式'], autoTrip: '', skipTrip: true, more: false };
  openEntry();
}
/** 手續費與自動計算的相同時視為自動，改金額會跟著重算；不同則保留手動數字。 */
function feeState(t) {
  const on = !!t['海外手續費'];
  return { fee: on, feeManual: on && t['海外手續費'] !== C.autoFee(t['台幣金額'], rateOf(t['付款方式'])) ? t['海外手續費'] : null };
}
const rateOf = name => (pays().find(p => p['名稱'] === name) || { '海外手續費率': 0.015 })['海外手續費率'];

/** 日期落在旅程期間時，自動帶入旅程與「旅遊」。 */
function applyTrip() {
  const f = S.form, t = f.t;
  if (!f.isNew || f.skipTrip || t['類型'] !== '支出') return;
  const hit = C.tripOn(trips(), t['日期']);
  if (hit && f.autoTrip !== hit['名稱']) {
    if (!f.autoTrip) f.before = [t['大類'], t['子類']];
    f.autoTrip = t['旅程'] = hit['名稱'];
    if (t['大類'] !== '旅遊') { t['大類'] = '旅遊'; t['子類'] = ''; }
  } else if (!hit && f.autoTrip) undoTrip();
}
function undoTrip() {
  const f = S.form;
  if (f.t['旅程'] === f.autoTrip) f.t['旅程'] = '';
  [f.t['大類'], f.t['子類']] = f.before;
  f.autoTrip = '';
}

/** 依目前輸入算出完整的一筆。 */
function draft() {
  const f = S.form, t = { ...f.t, '原幣金額': C.evaluate(f.expr) };
  if (t['帳本'] === '公帳' && !t['結算月份']) t['結算月份'] = t['日期'].slice(0, 7);
  t['海外手續費'] = 0;
  const base = C.complete(t);
  if (f.fee && t['類型'] === '支出') base['海外手續費'] = f.feeManual ?? C.autoFee(base['台幣金額'], rateOf(t['付款方式']));
  return C.complete(base);
}

function openEntry() { document.activeElement?.blur?.(); paintEntry(); }
function closeLayer() { S.form = null; $('#layer').innerHTML = ''; }

function paintEntry() {
  const f = S.form, t = f.t, inc = t['類型'] === '收入', shared = t['帳本'] === '公帳';
  const left = $('#bigs')?.scrollLeft;
  const usable = cats().filter(c => c['類型'] === t['類型'] && (c['啟用'] || c['大類'] === t['大類'] && c['子類'] === t['子類']));
  const bigs = [...new Map(usable.map(c => [c['大類'], c])).values()];
  const subs = usable.filter(c => c['大類'] === t['大類'] && c['子類']);
  const usual = f.isNew && !inc ? C.frequent(S.tx).filter(x => !t['旅程'] || x['大類'] === '旅遊') : [];
  const payList = pays().filter(p => p['啟用'] || p['名稱'] === t['付款方式']).map(p => p['名稱']);
  if (t['付款方式'] && !payList.includes(t['付款方式'])) payList.push(t['付款方式']);
  const d = t['日期'] === C.today() ? '今天' : t['日期'] === C.shift(C.today(), 'day', -1) ? '昨天' : t['日期'].slice(5).replace('-', '/');
  const extra = [f.fee && !inc, t['備註'], t['旅程'] && !f.autoTrip, t['幣別'] !== 'TWD', shared && t['我的比例'] !== 0.5].filter(Boolean).length;
  $('#layer').innerHTML = `<section class="entry" role="dialog" aria-label="${f.isNew ? '記一筆' : '修改'}">
    <div class="bar"><div class="side"><button class="icon-btn" data-a="close" aria-label="關閉">${icon('close')}</button></div>
      ${seg('type', [['支出', '支出'], ['收入', '收入']], t['類型'])}
      <div class="side">${f.isNew ? pill() : `<button class="icon-btn" data-a="copy" aria-label="複製一筆">${icon('copy')}</button><button class="icon-btn bad" data-a="delete" aria-label="刪除">${icon('trash')}</button>`}</div></div>
    <div class="money"><span class="mute">${t['幣別'] === 'TWD' ? 'NT$' : 'US$'}</span><b class="num" id="amt"></b></div>
    <div class="sum small mute num" id="sum"></div>
    <div class="name"><input data-t="名稱" maxlength="200" enterkeyhint="done" placeholder="名稱（可空白）" aria-label="名稱" value="${esc(t['名稱'])}">
      ${inc ? '' : seg('book', [['私帳', '私帳'], ['公帳', '公帳']], t['帳本'])}</div>
    ${f.autoTrip ? `<div class="trip"><span>旅程：${esc(f.autoTrip)}</span><button data-a="untrip">不是旅程花費</button></div>` : ''}
    ${usual.length ? `<div class="scroll" aria-label="常用">${usual.map((x, i) => `<button class="chip" data-a="usual" data-v="${i}">${esc(x['名稱'] || x['子類'] || x['大類'])}<span class="mute small">${esc(x['帳本'])}</span></button>`).join('')}</div>` : ''}
    <div class="scroll" id="bigs">${bigs.map(c => `<button class="big ${c['大類'] === t['大類'] ? 'on' : ''}" data-a="big" data-v="${esc(c['大類'])}" aria-pressed="${c['大類'] === t['大類']}">
      <span class="badge" style="background:${/^#[0-9a-f]{3,8}$/i.test(c['顏色']) ? c['顏色'] : '#7b7f86'}">${icon(c['圖示'], 22)}</span>${esc(c['大類'])}</button>`).join('')}</div>
    <div class="subs">${subs.map(c => `<button class="chip ${c['子類'] === t['子類'] ? 'on' : ''}" data-a="sub" data-v="${esc(c['子類'])}" aria-pressed="${c['子類'] === t['子類']}">${esc(c['子類'])}</button>`).join('')}</div>
    <div class="opts"><label class="chip">${icon('calendar', 18)}<span>${d}</span><input class="over" type="date" data-t="日期" aria-label="日期" value="${t['日期']}" required></label>
      ${shared ? `<button class="chip" data-a="payer" aria-label="付款人，按一下切換">${icon('people', 18)}<span>${esc(t['付款人'])}付</span></button>` : ''}
      <label class="chip pay">${icon('card', 18)}<span>${esc(t['付款方式'] || '付款方式')}</span><select class="over" data-t="付款方式" aria-label="${inc ? '入帳方式' : '付款方式'}">${options(payList, t['付款方式'], '不記付款方式')}</select></label>
      <button class="chip ${extra ? 'on' : ''}" data-a="more">更多${extra ? ' ' + extra : ''}</button></div>
    <div class="pad">${['7', '8', '9', 'back', '4', '5', '6', '+', '1', '2', '3', '-', t['幣別'] === 'TWD' ? '00' : '.', '0'].map(k =>
    `<button data-a="key" data-v="${k}" class="${'back+-'.includes(k) ? 'op' : ''}" aria-label="${{ back: '刪除一個字', '+': '加', '-': '減' }[k] || k}">${k === 'back' ? icon('back2') : k === '-' ? '−' : k}</button>`).join('')}
      <button class="save" data-a="save" style="grid-column:span 2">${f.isNew ? '儲存' : '儲存修改'}</button></div>
    ${f.more ? extraView() : ''}</section>`;
  if (left !== undefined) $('#bigs').scrollLeft = left;
  else $('#bigs .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  paintSum();
}

function extraView() {
  const f = S.form, t = f.t, inc = t['類型'] === '收入', shared = t['帳本'] === '公帳', d = draft();
  return `<div class="shade" data-a="less"><div class="sheet" data-a="noop"><div class="bar"><h2>更多</h2><button data-a="less">完成</button></div>
    <label class="field"><span>備註</span><textarea data-t="備註" rows="2" maxlength="1000">${esc(t['備註'])}</textarea></label>
    ${inc ? '' : `<label class="field"><span>旅程</span><select data-t="旅程">${options([...new Set([...trips().map(x => x['名稱']), t['旅程']].filter(Boolean))], t['旅程'], '不屬於旅程')}</select></label>
    <button class="switch" role="switch" aria-checked="${f.fee}" data-a="fee"><span>加海外手續費</span><i></i></button>
    ${f.fee ? `<label class="field"><span>手續費（台幣，可修改）</span><input id="fee" type="text" inputmode="numeric" value="${d['海外手續費']}"></label>` : ''}`}
    ${shared ? `<div class="two"><label class="field"><span>我的分攤（%）</span><input id="ratio" type="text" inputmode="decimal" value="${+(t['我的比例'] * 100).toFixed(4)}"></label>
      <label class="field"><span>結算月份</span><input type="month" data-t="結算月份" value="${d['結算月份']}"></label></div>` : ''}
    <label class="field"><span>幣別</span><select data-t="幣別">${options([['TWD', '台幣 TWD'], ['USD', '美元 USD']], t['幣別'])}</select></label>
    ${t['幣別'] === 'USD' ? `<label class="field"><span>匯率（1 美元等於多少台幣）</span><input id="rate" type="text" inputmode="decimal" value="${t['匯率'] === 1 ? '' : t['匯率']}"></label>` : ''}
    </div></div>`;
}

function paintSum() {
  const f = S.form;
  if (!f) return;
  const a = $('#amt'), d = draft();
  a.textContent = (f.expr || '0').replace(/\d+(\.\d*)?/g, n => { const [i, p] = n.split('.'); return Number(i).toLocaleString('en-US') + (p === undefined ? '' : '.' + p); }).replaceAll('-', '−');
  a.className = 'num' + (a.textContent.length > 11 ? ' long' : '');
  const parts = [];
  if (/\d[+-]/.test(f.expr)) parts.push('= ' + C.evaluate(f.expr).toLocaleString('en-US').replace('-', '−'));
  if (d['幣別'] !== 'TWD') parts.push(f.t['匯率'] === 1 ? '請到「更多」填匯率' : `台幣 ${money(d['台幣金額'])}`);
  if (d['海外手續費']) parts.push(`手續費 ${money(d['海外手續費'])}，總額 ${money(d['總額'])}`);
  if (d['帳本'] === '公帳' && d['總額']) parts.push(`我負擔 ${money(C.myShare(d))}`);
  $('#sum').textContent = parts.join('　');
}

const number = v => { const s = String(v).replace(/[,，\s]/g, ''); return s !== '' && isFinite(s) ? Number(s) : NaN; };

let saving = false;
async function saveForm() {
  const f = S.form, d = draft();
  if (saving) return;
  if (!d['原幣金額']) return toast('請輸入金額');
  if (!d['大類']) return toast('請選類別');
  if (!d['子類'] && cats().some(c => c['啟用'] && c['類型'] === d['類型'] && c['大類'] === d['大類'] && c['子類'])) return toast('請選子類');
  if (d['幣別'] === 'USD' && f.t['匯率'] === 1) return toast('請到「更多」填匯率');
  saving = true;
  try {
    const now = C.stamp();
    await DB.save({ ...d, '建立時間': d['建立時間'] || now, '更新時間': now, '已刪除': false });
    if (f.isNew && d['類型'] === '支出') {
      S.last = { book: d['帳本'], pay: d['付款方式'] || f.lastPay, big: f.autoTrip ? S.last.big : d['大類'] };
      await DB.set('last', S.last);
    }
    if (f.isNew) { S.tab = 'list'; S.date = d['日期']; }
    await reload();
    closeLayer(); render();
    toast(f.isNew ? '已記下' : '已修改');
    runSync();
  } catch (e) { toast('沒有存成功：' + (e.message || e)); } finally { saving = false; }
}
async function removeForm() {
  const t = S.tx.find(x => x.id === S.form.t.id);
  if (!t || !await confirmBox('刪除這一筆？', `${t['日期']}　${t['名稱'] || t['子類'] || t['大類']}　${money(t['總額'])}`, '刪除')) return;
  try {
    await DB.save({ ...t, '更新時間': C.stamp(), '已刪除': true });
    await reload(); closeLayer(); render(); toast('已刪除'); runSync();
  } catch (e) { toast('沒有刪除成功：' + (e.message || e)); }
}
const dirty = () => S.form && JSON.stringify([S.form.t, S.form.expr, S.form.fee, S.form.feeManual]) !== S.form.origin;

/* ---------- 操作 ---------- */

const act = {
  tab: v => { if (v === 'add') return newForm(); S.tab = v; render(); },
  pill: async () => { if (S.form) return runSync(true); S.tab = 'more'; render(); },
  connect,
  sync: () => runSync(true),
  reset: async () => {
    if (!await confirmBox('清除本機資料？', '會從試算表重新下載全部資料，試算表不受影響。', '清除並重新下載')) return;
    try { await DB.clearSynced(); await reload(); render(); runSync(true); } catch (e) { toast(e.message); }
  },
  rekey: () => { $('#layer').innerHTML = `<section class="entry" style="padding-left:0;padding-right:0"><div class="bar" style="padding:0 6px"><button class="icon-btn" data-a="close" aria-label="關閉">${icon('close')}</button></div>${connectView()}</section>`; },
  refresh: () => location.reload(),
  mode: v => { S.mode = v; S.limit = 300; render(); },
  move: v => { S.date = C.shift(S.date, S.mode, Number(v)); S.limit = 300; render(); },
  now: () => { S.date = C.today(); render(); },
  filter: () => { S.filterOpen = !S.filterOpen; render(); },
  clear: () => { S.filter = { ...EMPTY_FILTER }; S.q = ''; render(); },
  limit: () => { S.limit += 300; $('#result').innerHTML = resultView(); },
  edit: v => { editForm(v); },
  close: async () => { if (dirty() && !await confirmBox('放棄輸入的內容？', '這一筆還沒有儲存。', '放棄')) return; closeLayer(); },
  copy: () => newForm(S.tx.find(x => x.id === S.form.t.id)),
  delete: removeForm,
  key: v => {
    const f = S.form;
    (v === '00' ? ['0', '0'] : [v]).forEach(k => { f.expr = C.press(f.expr, k, f.t['幣別'] !== 'TWD'); });
    paintSum();
  },
  type: v => {
    const f = S.form, t = f.t;
    if (t['類型'] === v) return;
    if (f.autoTrip) undoTrip();
    t['類型'] = v; t['子類'] = '';
    if (v === '收入') {
      Object.assign(t, { '帳本': '私帳', '付款人': '我', '旅程': '', '大類': '', '付款方式': pays().find(p => p['類型'] === '轉帳' && p['啟用'])?.['名稱'] || '' });
      f.fee = false; f.feeManual = null;
    } else {
      Object.assign(t, { '帳本': S.last.book || '私帳', '大類': S.last.big || cats().find(c => c['類型'] === '支出' && c['啟用'])?.['大類'] || '', '付款方式': f.lastPay });
      if (t['帳本'] === '公帳' && t['我的比例'] === 1) t['我的比例'] = 0.5;
      applyTrip();
    }
    $('#layer').innerHTML = ''; paintEntry();
  },
  book: v => {
    const t = S.form.t;
    if (t['帳本'] === v) return;
    t['帳本'] = v; t['我的比例'] = 0.5; t['結算月份'] = '';
    if (v === '私帳' && t['付款人'] !== '我') { t['付款人'] = '我'; t['付款方式'] = S.form.lastPay; }
    paintEntry();
  },
  payer: () => {
    const t = S.form.t, mine = t['付款人'] === '我';
    if (mine) S.form.lastPay = t['付款方式'];
    t['付款人'] = mine ? partner() : '我';
    t['付款方式'] = mine ? '' : S.form.lastPay; // 對方用哪張卡不需要記
    paintEntry();
  },
  big: v => { const t = S.form.t; if (t['大類'] !== v) { t['大類'] = v; t['子類'] = ''; } paintEntry(); },
  sub: v => { S.form.t['子類'] = v; paintEntry(); },
  usual: v => {
    const t = S.form.t, x = C.frequent(S.tx).filter(y => !t['旅程'] || y['大類'] === '旅遊')[v];
    Object.assign(t, x); t['我的比例'] = 0.5; t['結算月份'] = '';
    $('#layer').innerHTML = ''; paintEntry();
  },
  untrip: () => { undoTrip(); S.form.skipTrip = true; $('#layer').innerHTML = ''; paintEntry(); },
  more: () => { document.activeElement?.blur(); S.form.more = true; paintEntry(); },
  less: () => { S.form.more = false; paintEntry(); },
  fee: () => { const f = S.form; f.fee = !f.fee; f.feeManual = null; paintEntry(); },
  save: saveForm,
  noop: () => {},
};

document.addEventListener('click', e => {
  const over = e.target.closest('input.over');
  if (over) { try { over.showPicker(); } catch { /* 手機會自己打開 */ } return; }
  const el = e.target.closest('[data-a]');
  if (!el || el.disabled) return;
  const fresh = !S.form;
  act[el.dataset.a](el.dataset.v);
  if (S.form && (fresh || !S.form.origin)) S.form.origin = JSON.stringify([S.form.t, S.form.expr, S.form.fee, S.form.feeManual]);
});

document.addEventListener('input', e => {
  const el = e.target, f = S.form;
  if (el.id === 'q') { S.q = el.value; S.limit = 300; $('#result').innerHTML = resultView(); return; }
  if (!f) return;
  if (el.dataset.t === '名稱' || el.dataset.t === '備註') f.t[el.dataset.t] = el.value;
  if (el.id === 'fee') { const n = number(el.value); f.feeManual = isNaN(n) ? null : C.round(n); paintSum(); }
  if (el.id === 'ratio') { const n = number(el.value); if (n >= 0 && n <= 100) { f.t['我的比例'] = n / 100; paintSum(); } }
  if (el.id === 'rate') { const n = number(el.value); f.t['匯率'] = n > 0 ? n : 1; paintSum(); }
});

document.addEventListener('change', e => {
  const el = e.target, f = S.form;
  if (el.dataset.f) { S.filter[el.dataset.f] = el.value; S.limit = 300; $('#result').innerHTML = resultView(); if (el.type !== 'date') render(); return; }
  if (!f || !el.dataset.t || el.dataset.t === '名稱' || el.dataset.t === '備註') return;
  const k = el.dataset.t;
  if (k === '日期') {
    if (!el.value) return paintEntry();
    const follow = !f.t['結算月份'] || f.t['結算月份'] === f.t['日期'].slice(0, 7);
    f.t['日期'] = el.value;
    if (follow) f.t['結算月份'] = '';
    applyTrip();
  } else if (k === '幣別') {
    f.t['幣別'] = el.value; f.t['匯率'] = 1;
    if (el.value === 'TWD') f.expr = String(C.round(C.evaluate(f.expr)) || '');
  } else if (k === '旅程') {
    f.t['旅程'] = el.value;
    if (el.value && f.t['大類'] !== '旅遊') { f.t['大類'] = '旅遊'; f.t['子類'] = ''; }
    if (f.autoTrip) { f.autoTrip = ''; f.skipTrip = true; }
  } else f.t[k] = el.value;
  paintEntry();
});

document.addEventListener('keydown', e => {
  if (!S.form || S.form.more || $('#modal').innerHTML || e.target.matches('input, select, textarea')) return;
  const k = { Backspace: 'back', Enter: 'save' }[e.key] || e.key;
  if (k === 'save') { if (!e.target.matches('button')) saveForm(); } else if (/^([\d+\-.]|back)$/.test(k)) act.key(k);
});

/* ---------- 啟動與同步時機 ---------- */

let hiddenOn = C.today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenOn = C.today(); return; }
  if (S.date === hiddenOn && hiddenOn !== C.today()) S.date = C.today(); // 隔天回到 app 時跳到今天
  if (S.form && !S.form.more && hiddenOn !== C.today()) paintEntry(); // 「今天」要改顯示成日期
  runSync();
});
addEventListener('online', () => runSync());
setInterval(() => { if (document.visibilityState === 'visible' && !S.busy && waiting()) runSync(); }, 60000);

if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had) return;
    S.update = true; toast('有新版本，請到「更多」更新');
    if (S.tab === 'more') render();
  });
}

try {
  [S.cfg, S.last] = [await DB.get('cfg'), await DB.get('last') || {}];
  await reload();
  render();
  runSync();
} catch (e) {
  $('#app').innerHTML = `<div class="empty"><p>無法開啟本機資料</p><p class="small">${esc(e.message || e)}</p><p class="small">請關閉 app 後重新開啟。</p></div>`;
}
