import * as C from './calc.js';
import * as DB from './db.js';
import { sync, post, pullInbox, validUrl, ERRORS } from './sync.js';
import { icon } from './icons.js';
import { setupManage } from './manage.js';

const VERSION = '1.11.0'; // 與 sw.js 相同
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => C.round(n).toLocaleString('en-US').replace('-', '−');
const EMPTY_FILTER = { book: '', payer: '', big: '', trip: '', pay: '', from: '', to: '' };

const S = {
  cfg: null, meta: null, tx: [], recs: [], last: {}, lastSync: 0, skipped: 0,
  tab: 'list', mode: 'day', date: C.today(), q: '', filter: { ...EMPTY_FILTER }, filterOpen: false, limit: 300,
  order: {}, months: {}, month: C.today().slice(0, 7), statBy: 'mine', statMode: 'month', sort: 'date', drill: [],
  form: null, busy: false, error: '', detail: '', update: false,
};

/* ---------- 資料 ---------- */

async function reload() {
  const [recs, meta, lastSync, skipped, gone, status, inbox, inboxSkip] = await Promise.all([DB.all(), ...['meta', 'lastSync', 'skipped', 'gone', 'status', 'inbox', 'inboxSkip'].map(DB.get)]);
  Object.assign(S, { recs, meta, lastSync, skipped, status: status || {}, inbox: inbox || { rows: [] }, inboxSkip: inboxSkip || [], known: new Set([...recs.map(x => x.id), ...(gone || [])]), months: {}, tx: [] });
  for (const [k, order] of Object.entries(S.order)) if (S.meta?.[k]) S.meta[k] = C.withOrder(S.meta[k], order); // 還沒存完的排序先照畫面上的
  for (const { id, d } of recs) {
    if (id.startsWith('m:')) S.months[d['結算月份']] = d;
    else if (!d['已刪除']) S.tx.push(d);
  }
}
const waiting = () => S.recs.filter(r => r.p).length;
const partner = () => S.meta?.partner || '對方';
const PAID = () => partner() + '先付', DUE = () => partner() + '應轉'; // 月結表的欄位名稱
const isSettled = m => S.months[m]?.['狀態'] === '已結';
const monthRow = m => S.months[m] || { '結算月份': m, '公帳合計': 0, [PAID()]: 0, '調整金額': 0, '調整原因': '', [DUE()]: 0, '實際轉帳': 0, '轉帳日': '', '狀態': '未結', '更新時間': '' };
const monthItem = d => ({ id: 'm:' + d['結算月份'], d: { ...d, '更新時間': C.stamp() } });
const monthName = m => `${Number(m.slice(0, 4))} 年 ${Number(m.slice(5))} 月`;
const byOrder = (a, b) => a['排序'] - b['排序'];
const cats = () => [...(S.meta?.['類別'] || [])].sort(byOrder);
const pays = () => [...(S.meta?.['付款方式'] || [])].sort(byOrder);
const trips = () => S.meta?.['旅程'] || [];

/** 收件匣讀取失敗不影響記帳的同步狀態，只在收件匣的位置顯示原因。 */
let inboxAt = 0;
async function checkInbox(now) {
  if (!now && !S.inboxSkip.length && Date.now() - inboxAt < 60000) return false;
  inboxAt = Date.now();
  try { await pullInbox(); S.inboxError = ''; } catch (e) { S.inboxError = ERRORS[e.message] || e.detail || e.message; }
  return true;
}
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
  await refreshView();
  if (!S.error) checkInbox(manual).then(read => read && refreshView()).catch(() => {}); // 在背景讀，不讓「已同步」和其他動作等收件匣
}
async function refreshView() {
  await reload();
  // 正在輸入時不重畫底下的畫面，以免打斷搜尋或表單
  if (document.activeElement?.closest?.('#app input, #app select')) paintPill(); else { render(); if (S.drill.length && !S.form && $('#drill') && !$('#drill input:focus')) paintDrill(); }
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
function confirmBox(title, text, yes, style = 'danger', no = '取消') {
  return new Promise(done => {
    $('#modal').innerHTML = `<div class="shade"><div class="sheet" role="alertdialog" aria-label="${esc(title)}"><div class="bar"><h2>${esc(title)}</h2></div>
      <p style="padding:4px 6px">${esc(text)}</p><button class="btn ${style}" data-m="1">${esc(yes)}</button><button class="btn alt" data-m="">${esc(no)}</button></div></div>`;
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
  const body = { list: listView, more: moreView, stats: statsView, shared: sharedView }[S.tab]();
  $('#app').innerHTML = `<header class="head"><h1>${TABS.find(t => t[0] === S.tab)[1]}</h1>${pill()}</header>
    <main data-tab="${S.tab}">${body}</main>
    <nav>${TABS.map(([k, t, i]) => `<button data-a="tab" data-v="${k}" class="${k === 'add' ? 'add' : k === S.tab ? 'on' : ''}">${icon(i)}${t}</button>`).join('')}</nav>`;
  $('main').scrollTop = keep;
}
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
  const f = S.filter, text = S.q.trim().toLowerCase(), range = f.from || f.to;
  const q = /^[\d,，.−-]+$/.test(text) ? text.replace(/[,，]/g, '').replace('−', '-') : text; // 金額可以照畫面上的「1,234」輸入
  const head = q ? '' : S.date.slice(0, PERIOD[S.mode]); // 搜尋時找全部期間
  return S.tx.filter(t =>
    (range ? (!f.from || t['日期'] >= f.from) && (!f.to || t['日期'] <= f.to) : t['日期'].startsWith(head)) &&
    (!f.book || t['帳本'] === f.book) && (!f.payer || t['付款人'] === f.payer) && (!f.big || t['大類'] === f.big) &&
    (!f.trip || t['旅程'] === f.trip) && (!f.pay || t['付款方式'] === f.pay) &&
    (!q || [t['名稱'], t['備註'], t['大類'], t['子類'], t['旅程'], t['總額']].join('\n').toLowerCase().includes(q)),
  ).sort(newest);
}
function periodLabel() {
  const [y, m, d] = S.date.split('-').map(Number);
  return S.mode === 'day' ? `${y}/${m}/${d}（${C.weekday(S.date)}）` : S.mode === 'month' ? `${y} 年 ${m} 月` : `${y} 年`;
}
/** 期間列。搜尋或指定日期時不看上面選的期間，所以改成文字說明。 */
function periodView() {
  const f = S.filter, note = text => `<div class="period"><span class="mute small" style="padding:12px 4px">${esc(text)}</span></div>`;
  if (f.from || f.to) return note(`${f.from || '最早'} 到 ${f.to || '最新'}`);
  if (S.q.trim()) return note('搜尋全部期間');
  return S.mode === 'all' ? '' : `<div class="period"><button data-a="move" data-v="-1" aria-label="上一期">${icon('left')}</button>
      ${pickButton('list', periodLabel())}<button data-a="move" data-v="1" aria-label="下一期">${icon('right')}</button></div>`;
}
const filterCount = () => Object.values(S.filter).filter(Boolean).length;
/** 只更新明細和期間列，不重畫輸入中的欄位。 */
function paintResult() {
  S.limit = 300;
  $('#period').innerHTML = periodView(); $('#result').innerHTML = resultView();
  $('[data-a=filter]').classList.toggle('on', filterCount() > 0);
}
function listView() {
  const f = S.filter, names = k => [...new Set(S.tx.map(t => t[k]).filter(Boolean))];
  const lists = {
    big: [...new Set([...cats().map(c => c['大類']), ...names('大類')])], pay: [...new Set([...pays().map(p => p['名稱']), ...names('付款方式')])],
    trip: [...new Set([...trips().map(t => t['名稱']), ...names('旅程')])],
  };
  for (const [k, list] of Object.entries(lists)) if (f[k] && !list.includes(f[k])) f[k] = ''; // 篩選的項目被改名或刪除
  return `${inboxView()}${dueView()}${seg('mode', [['day', '日'], ['month', '月'], ['year', '年'], ['all', '全部']], S.mode)}
    <div id="period">${periodView()}</div>
    <div class="search"><input id="q" type="search" enterkeyhint="search" placeholder="搜尋名稱、備註、類別、金額" aria-label="搜尋" value="${esc(S.q)}">
      <button class="icon-btn ${filterCount() ? 'on' : ''}" data-a="filter" aria-label="篩選" aria-expanded="${S.filterOpen}">${icon('filter')}</button></div>
    ${S.filterOpen ? `<div class="card"><div class="two">
      <label class="field"><span>帳本</span><select data-f="book">${options(['公帳', '私帳'], f.book, '全部')}</select></label>
      <label class="field"><span>付款人</span><select data-f="payer">${options(['我', partner()], f.payer, '全部')}</select></label>
      <label class="field"><span>類別</span><select data-f="big">${options(lists.big, f.big, '全部')}</select></label>
      <label class="field"><span>付款方式</span><select data-f="pay">${options(lists.pay, f.pay, '全部')}</select></label>
      <label class="field"><span>開始日期</span><input type="date" data-f="from" value="${f.from}"></label>
      <label class="field"><span>結束日期</span><input type="date" data-f="to" value="${f.to}"></label></div>
      <label class="field"><span>旅程</span><select data-f="trip">${options(lists.trip, f.trip, '全部')}</select></label>
      <button class="btn alt" data-a="clear">清除篩選</button></div>` : ''}
    <div id="result">${resultView()}</div>`;
}
const colorOf = c => /^#[0-9a-f]{3,8}$/i.test(c?.['顏色']) ? c['顏色'] : '#7b7f86';
const badge = c => `<span class="badge" style="background:${colorOf(c)}">${icon(c?.['圖示'], 22)}</span>`;
const newest = (a, b) => a['日期'] !== b['日期'] ? (a['日期'] < b['日期'] ? 1 : -1) : a['建立時間'] < b['建立時間'] ? 1 : -1;
/** 依目前選的排序：日期新到舊，或金額大到小（退款是負數，排最後）。 */
const sorted = (list, amount = t => t['總額']) => [...list].sort((a, b) => (S.sort === 'amount' && amount(b) - amount(a)) || newest(a, b));
const sortView = n => `<div class="day sort"><span>明細 ${n} 筆</span>${n > 1 ? seg('sort', [['date', '按日期'], ['amount', '按金額']], S.sort) : ''}</div>`;
/** 交易列。mine 為真時顯示我的負擔，否則顯示總額。 */
function rowsView(list, { mine = false, date = false } = {}) {
  const wait = new Set(S.recs.filter(r => r.p).map(r => r.id));
  const look = new Map(cats().map(c => [c['大類'], c]));
  return `<div class="rows">${list.map(t => {
    const inc = t['類型'] === '收入', part = mine && t['帳本'] === '公帳';
    const info = [date && t['日期'].slice(5).replace('-', '/'), t['名稱'] && (t['子類'] || t['大類']), inc ? '' : t['帳本'], t['付款人'] !== '我' && t['付款人'] + '付', t['付款方式'], t['旅程']].filter(Boolean);
    const note = wait.has(t.id) ? '未同步' : part ? '總額 ' + money(t['總額']) : t['幣別'] === 'USD' ? 'USD ' + t['原幣金額'] : t['海外手續費'] ? '含手續費 ' + money(t['海外手續費']) : '';
    return `<button class="row" data-a="edit" data-v="${esc(t.id)}">${badge(look.get(t['大類']))}
      <span class="mid"><span>${esc(t['名稱'] || t['子類'] || t['大類'])}</span><span class="mute small">${esc(info.join('・'))}</span></span>
      <span class="amt num ${inc ? 'in' : ''}">${inc && t['總額'] > 0 ? '+' : ''}${money(part ? C.myShare(t) : t['總額'])}<small>${esc(note)}</small></span></button>`;
  }).join('')}</div>`;
}
/** 其他 AI 寫進收件匣、等待確認的帳。 */
function inboxView() {
  const lists = { cats: cats(), pays: pays(), trips: trips(), partner: partner() };
  S.box = S.inbox.rows.filter(r => !S.known.has(r['編號']) && !S.inboxSkip.includes(r['編號'])).map(r => ({ ...C.inboxTx(r, lists), row: r }));
  if (!S.box.length) return S.inboxError ? `<p class="bad small" style="padding:0 4px 10px">收件匣讀取失敗：${esc(S.inboxError)}</p>` : '';
  return `<div class="card" id="inbox" style="margin:0 0 14px"><h2>收件匣待確認 ${S.box.length} 筆</h2>${S.box.slice(0, 20).map(({ t, problems, row }, i) => {
    const info = [t['日期'].replaceAll('-', '/'), t['類型'] === '收入' ? '收入' : t['帳本'], t['付款人'] !== '我' && t['付款人'] + '付', [t['大類'], t['子類']].filter(Boolean).join('＞'), t['付款方式'], t['旅程'], t['備註'], row['來源'] && row['來源'] + ' 記的'].filter(Boolean);
    return `<div class="due-row"><div class="line"><span>${esc(t['名稱'] || t['子類'] || t['大類'] || '沒有名稱')}<br><span class="mute small">${esc(info.join('・'))}</span></span><b class="num ${t['類型'] === '收入' ? 'in' : ''}">${money(t['總額'])}</b></div>
    ${problems.length ? `<p class="bad small" style="margin:0 0 10px">${esc(problems.join('、'))}，請按「修改」。</p>` : ''}
    <div class="three"><button class="btn alt" data-a="boxskip" data-v="${i}">略過</button><button class="btn alt" data-a="boxedit" data-v="${i}">修改</button><button class="btn" data-a="boxok" data-v="${i}" ${problems.length ? 'disabled' : ''}>入帳</button></div></div>`;
  }).join('')}${S.box.length > 20 ? `<p class="mute small">先顯示 20 筆，處理完會出現其他的。</p>` : ''}</div>`;
}
/** 到期、等待確認的固定收支。 */
function dueView() {
  S.due = C.dueList(S.meta['固定收支'] || [], S.known, C.today());
  if (!S.due.length) return '';
  return `<div class="card" style="margin:0 0 14px"><h2>待確認的固定收支</h2>${S.due.slice(0, 20).map((x, i) => `<div class="due-row"><div class="line"><span>${esc(x.rule['名稱'])}<br><span class="mute small">${x.date.replaceAll('-', '/')}・${esc(x.rule['類型'] === '收入' ? '收入' : x.rule['帳本'])}</span></span><b class="num">${money(x.rule['金額'])}</b></div>
    <div class="three"><button class="btn alt" data-a="dueskip" data-v="${i}">略過</button><button class="btn alt" data-a="dueedit" data-v="${i}">改金額</button><button class="btn" data-a="dueok" data-v="${i}">入帳</button></div></div>`).join('')}</div>`;
}
function resultView() {
  const list = visible(), sum = C.sums(list);
  let html = `<div class="totals" style="margin-top:12px"><div><span class="mute small">支出</span><b class="num">${money(sum.out)}</b></div>
    <div><span class="mute small">收入</span><b class="num in">${money(sum.income)}</b></div><div><span class="mute small">筆數</span><b class="num">${list.length}</b></div></div>
    <p class="mute small" style="padding:6px 4px 0">支出以整筆總額計算，公帳還沒有對分。</p>${list.some(C.isAdvance) ? `<p class="small adv" style="padding:6px 4px 0">代墊 <b class="num">${money(sum.advance)}</b>，不算進支出。</p>` : ''}`;
  if (!list.length) return html + `<div class="empty"><p>這段期間沒有紀錄</p></div>`;
  const daily = new Map();
  list.forEach(t => daily.has(t['日期']) ? daily.get(t['日期']).push(t) : daily.set(t['日期'], [t]));
  let shown = 0;
  for (const [day, items] of daily) {
    if (shown >= S.limit) break;
    shown += items.length;
    const s = C.sums(items);
    html += `<div class="day num"><span>${day.replaceAll('-', '/')}（${C.weekday(day)}）</span><span>${s.income ? `收 ${money(s.income)}　` : ''}支 ${money(s.out)}${items.some(C.isAdvance) ? `　代墊 ${money(s.advance)}` : ''}</span></div>${rowsView(items)}`;
  }
  if (shown < list.length) html += `<button class="btn alt" data-a="limit">再顯示 ${Math.min(300, list.length - shown)} 筆</button>`;
  return html;
}

/* ---------- 統計 ---------- */

const exact = n => (Math.round(n * 100) / 100).toLocaleString('en-US').replace('-', '−');
const periodName = () => S.statMode === 'year' ? `${S.date.slice(0, 4)} 年` : monthName(S.date.slice(0, 7));
const inPeriod = t => t['日期'].startsWith(S.date.slice(0, PERIOD[S.statMode]));

function statsView() {
  const mine = S.statBy === 'mine', list = S.tx.filter(inPeriod);
  const out = list.filter(t => t['類型'] === '支出' && !C.isAdvance(t) && (mine || t['帳本'] === '公帳'));
  const adv = C.advances(S.tx).left;
  const amount = mine ? C.mineOf : t => t['總額'];
  const groups = C.group(out, mine ? C.lineOf : t => t['大類'], amount);
  const spent = groups.reduce((s, g) => s + g.sum, 0), income = C.sums(list).income;
  S.names = groups.map(g => g.name);
  return `${seg('statby', [['mine', '我的花費'], ['all', '家庭全部']], S.statBy)}
    <div style="height:8px"></div>${seg('statmode', [['month', '月'], ['year', '年']], S.statMode)}
    <div class="period"><button data-a="statmove" data-v="-1" aria-label="上一期">${icon('left')}</button>${pickButton('stats', periodName())}<button data-a="statmove" data-v="1" aria-label="下一期">${icon('right')}</button></div>
    ${mine ? `<div class="totals"><button data-a="stat" data-v="income"><span class="mute small">收入</span><b class="num in">${money(income)}</b></button>
      <button data-a="stat" data-v="out"><span class="mute small">支出</span><b class="num">${money(spent)}</b></button>
      <button data-a="stat" data-v="net"><span class="mute small">結餘</span><b class="num ${income < spent ? 'bad' : ''}">${money(income - spent)}</b></button></div>
      <p class="mute small" style="padding:6px 4px">公帳只算我負擔的部分。旅遊以外的公帳合併成「${C.SHARED_LINE}」。</p>
      ${adv ? `<div class="card" style="padding:4px 16px;margin:4px 0 10px"><button class="line" data-a="advance"><span>代墊未收回<br><span class="mute small">到目前為止的全部，不算進支出</span></span><b class="num">${money(adv)}</b></button></div>` : ''}`
    : `<div class="totals" style="grid-template-columns:1fr"><button data-a="stat" data-v="out"><span class="mute small">公帳全額</span><b class="num">${money(spent)}</b></button></div>
      <p class="mute small" style="padding:6px 4px">依付款日期統計；結算金額請看「公帳」。</p>`}
    ${groupsView(groups, spent, 'line') || '<div class="empty"><p>這段期間沒有支出</p></div>'}`;
}
/** 類別排行。橫條長度是占最大一項的比例；退款造成的負數不畫。 */
function groupsView(groups, sum, action) {
  if (!groups.length) return '';
  const look = new Map(cats().map(c => [c['大類'], c])), top = Math.max(...groups.map(g => g.sum), 1);
  const plain = action === 'deeper' && S.drill.at(-1)?.by === '子類';
  return `<div class="rows">${groups.map((g, i) => {
    const c = g.name === C.SHARED_LINE ? { '圖示': 'people', '顏色': '#22655a' } : look.get(g.name);
    return `<button class="row" data-a="${action}" data-v="${i}">${plain ? '' : badge(c)}<span class="mid"><span>${esc(g.name || '（無子類）')}</span>
      <span class="track"><i style="width:${Math.max(0, g.sum / top * 100).toFixed(1)}%;background:${plain ? 'var(--main)' : colorOf(c)}"></i></span></span>
      <span class="amt num">${money(g.sum)}<small>${sum > 0 && g.sum >= 0 ? (g.sum / sum * 100).toFixed(1) + '%' : ''}</small></span></button>`;
  }).join('')}</div>`;
}

/* 點數字後看到的組成交易。每層：title、pick 取得交易、mine 是否用我的負擔、by 再依哪一欄分組、when 正在看的年月 */
let shown = null; // 畫面上的細項頁
/** 離開或重畫細項頁之前，記住捲動位置。 */
const keepTop = () => { const el = $('#drill > div:last-child'); if (el && shown) shown.top = el.scrollTop; };
function openDrill(d) { S.drill.push(d); paintDrill(); }
const amountOf = d => t => (d.net && t['類型'] === '支出' ? -1 : 1) * (d.mine ? C.mineOf(t) : t['總額']);
const keyOf = by => by === 'line' ? C.lineOf : t => t[by];
function paintDrill() {
  keepTop();
  shown = S.drill.at(-1);
  if (shown.view) paintPage(); else paintList();
  $('#drill > div:last-child').scrollTop = shown.top || 0;
}
function paintList() {
  const d = S.drill.at(-1), list = sorted(d.pick(), d.mine ? C.mineOf : undefined), amount = amountOf(d);
  const sum = list.reduce((s, t) => s + amount(t), 0);
  const groups = d.by ? C.group(list, keyOf(d.by), amount) : [];
  d.names = groups.map(g => g.name);
  $('#layer').innerHTML = `<section class="entry" id="drill" role="dialog" aria-label="${esc(d.title)}"><div class="bar"><button class="icon-btn" data-a="back" aria-label="返回">${icon('left')}</button><div style="text-align:center;min-width:0;padding:4px 0 8px"><h1 style="font-size:18px">${esc(d.title)}</h1>${d.when ? `<div class="mute small when">${d.when}</div>` : ''}</div><span style="width:44px"></span></div>
    <div style="flex:1;overflow-y:auto;padding:0 4px 24px"><div class="totals" style="grid-template-columns:1fr 1fr"><div><span class="mute small">${d.label || (d.net ? '結餘' : d.mine ? '我的部分' : '總額')}</span><b class="num">${money(sum)}</b></div><div><span class="mute small">筆數</span><b class="num">${list.length}</b></div></div>
    <div style="height:12px"></div>${groups.length > 1 || d.by === '大類' ? groupsView(groups, sum, 'deeper') + '<div style="height:12px"></div>' : ''}
    ${list.length ? sortView(list.length) + rowsView(list, { mine: d.mine, date: true }) : '<div class="empty"><p>沒有交易</p></div>'}</div></section>`;
}

/** 「更多」裡的各個頁面，和點數字的頁面共用返回順序。 */
function paintPage() {
  const d = S.drill.at(-1);
  $('#layer').innerHTML = `<section class="entry" id="drill" role="dialog" aria-label="${esc(d.title)}"><div class="bar"><button class="icon-btn" data-a="back" aria-label="返回">${icon('left')}</button><h1 style="font-size:18px">${esc(d.title)}</h1>
    ${d.button ? `<button data-a="${d.button[0]}" style="color:var(--main);font-weight:600;padding:0 10px">${d.button[1]}</button>` : '<span style="width:44px"></span>'}</div>
    <div class="page">${d.view()}</div></section>`;
}

/* ---------- 公帳 ---------- */

/** 該月結算數字。已結的月份一律用月結表存下來的數字。 */
function settlement(m) {
  const row = monthRow(m), list = C.inMonth(S.tx, m), live = C.settle(list, row['調整金額']);
  if (!isSettled(m)) return { ...live, row, list, done: false, changed: false };
  const [all, paid, due] = [row['公帳合計'], row[PAID()], row[DUE()]];
  const changed = live.all !== all || live.paid !== paid || live.due !== due;
  return { all, paid, due, mine: all - paid, adjust: row['調整金額'], burden: changed ? due + paid - row['調整金額'] : live.burden, row, list, done: true, changed };
}
const direction = due => due > 0 ? `${partner()}轉給我` : due < 0 ? `我轉給${partner()}` : '不用轉帳';

function sharedView() {
  const m = S.month, x = settlement(m), p = esc(partner());
  const line = (label, value, action, v = '') => `<${action ? `button data-a="${action}" data-v="${v}"` : 'div'} class="line"><span>${label}</span><b class="num">${value}</b></${action ? 'button' : 'div'}>`;
  const paidDate = x.row['轉帳日'], gap = Math.abs(x.due) - Math.abs(x.row['實際轉帳']);
  return `<div class="period"><button data-a="month" data-v="-1" aria-label="上個月">${icon('left')}</button>${pickButton('shared', monthName(m))}<button data-a="month" data-v="1" aria-label="下個月">${icon('right')}</button></div>
    <div class="card due" style="margin-top:0"><p class="mute">${esc(direction(x.due))}<span class="tag">${x.done ? '已結' : '未結'}</span></p><b class="num">${money(Math.abs(x.due))}</b>
      ${x.done ? `<p class="small mute">${paidDate ? `實際轉帳 ${money(Math.abs(x.row['實際轉帳']))}，${esc(paidDate.replaceAll('-', '/'))}` : '還沒登記轉帳'}</p>${paidDate && gap ? `<p class="small bad">和應轉金額差 ${money(Math.abs(gap))}，不會自動帶到下個月。</p>` : ''}` : ''}</div>
    <div class="card" style="padding:4px 16px">${line('公帳合計', money(x.all), 'part', 'all')}${line('我付的', money(x.mine), 'part', 'mine')}${line(p + '先付的', money(x.paid), 'part', 'paid')}
      ${line('調整' + (x.done ? '' : '（點這裡修改）'), exact(x.adjust), x.done ? '' : 'adjust')}
      ${x.row['調整原因'] ? `<p class="small mute" style="padding-bottom:10px;white-space:pre-wrap">${esc(x.row['調整原因'])}</p>` : ''}</div>
    <p class="mute small" style="padding:8px 4px 0">${p}負擔 ${exact(x.burden)} − ${p}先付 ${x.paid < 0 ? `(${exact(x.paid)})` : exact(x.paid)}${x.adjust ? ` ${x.adjust > 0 ? '+' : '−'} 調整 ${exact(Math.abs(x.adjust))}` : ''} = ${exact(x.burden - x.paid + x.adjust)}</p>
    ${x.changed ? '<p class="small" style="padding:6px 4px 0">結算後有修改過這個月的公帳。上面是結算當時的數字，差額已放進後面的月份。</p>' : ''}
    <div class="two"><button class="btn alt" data-a="summary">複製摘要</button><button class="btn" data-a="settle">${x.done ? '修改轉帳紀錄' : '結算這個月'}</button></div>
    ${sortView(x.list.length)}
    ${x.list.length ? rowsView(sorted(x.list), { date: true }) : '<div class="empty"><p>這個月沒有公帳</p></div>'}
    ${x.done ? '<button class="btn danger" data-a="reopen">取消結算</button>' : ''}`;
}

function summaryText(m) {
  const x = settlement(m), p = partner();
  const name = t => `${t['日期'].slice(5).replace('-', '/')} ${t['名稱'] || t['子類'] || t['大類']} ${money(t['總額'])}`;
  const big = [...x.list].filter(t => t['總額'] > 0).sort((a, b) => b['總額'] - a['總額']).slice(0, 5), paid = x.list.filter(t => t['付款人'] !== '我').sort(newest).reverse();
  return [`${monthName(m)}公帳`, `合計 ${money(x.all)}`, '',
    ...(big.length ? ['大筆項目', ...big.map(name), ''] : []), ...(paid.length ? [`${p}先付的項目`, ...paid.map(name), ''] : []),
    '計算', `${p}負擔 ${exact(x.burden)}`, `減掉${p}先付 ${exact(x.paid)}`, ...(x.adjust ? [`調整 ${exact(x.adjust)}（${x.row['調整原因']}）`] : []), '',
    x.due ? `${direction(x.due)} ${money(Math.abs(x.due))}` : '這個月不用轉帳'].join('\n');
}
const sheet = (title, body) => { keepTop(); $('#layer').innerHTML = `<div class="shade" data-a="close"><div class="sheet" data-a="noop"><div class="bar"><h2>${title}</h2><button data-a="close">取消</button></div>${body}<p id="s-msg" class="bad small" role="alert" style="margin-top:10px"></p></div></div>`; };
const say = t => { $('#s-msg').textContent = t; };

/* ---------- 選日期、月份、年份 ---------- */

const pickButton = (from, text) => `<button data-a="pick" data-v="${from}" aria-label="${text}，點一下可以選擇" style="gap:4px;padding:0 12px">${text}${icon('chev', 16)}</button>`;
function paintPick() {
  const { unit, view, date, now } = S.pick, y = Number(date.slice(0, 4)), ym = date.slice(0, 7), today = C.today(), size = PERIOD[view];
  const cell = (v, text, more = '') => `<button data-a="pickset" data-v="${v}" class="${v === now.slice(0, size) ? 'on' : ''} ${v === today.slice(0, size) ? 'now' : ''} ${more}" ${v === now.slice(0, size) ? 'aria-current="date"' : ''}>${text}</button>`;
  let cells;
  if (view === 'day') {
    const used = new Set(S.tx.filter(t => t['日期'].startsWith(ym)).map(t => t['日期']));
    const days = Number(C.shift(C.shift(ym + '-01', 'month', 1), 'day', -1).slice(8));
    cells = [...'日一二三四五六'].map(d => `<span class="mute small">${d}</span>`).join('') + '<span></span>'.repeat(new Date(ym + '-01T00:00:00Z').getUTCDay())
      + Array.from({ length: days }, (_, i) => { const v = `${ym}-${String(i + 1).padStart(2, '0')}`; return cell(v, i + 1, used.has(v) ? 'used' : ''); }).join('');
  } else if (view === 'month') cells = Array.from({ length: 12 }, (_, i) => cell(`${date.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`, `${i + 1} 月`)).join('');
  else {
    const years = [Number(today.slice(0, 4)), Number(now.slice(0, 4)), ...S.tx.map(t => Number(t['日期'].slice(0, 4)))].filter(Boolean);
    const last = years.reduce((a, b) => Math.max(a, b)), first = years.reduce((a, b) => Math.min(a, b));
    cells = Array.from({ length: last - first + 1 }, (_, i) => cell(String(last - i), `${last - i} 年`)).join('');
  }
  const arrow = (v, i, t) => `<button data-a="pickmove" data-v="${v}" aria-label="${t}">${icon(i)}</button>`, step = view === 'day' ? '月' : '年';
  sheet({ day: '選擇日期', month: '選擇月份', year: '選擇年份' }[view], `${view === 'year' ? '' : `<div class="period">${arrow(-1, 'left', '上一' + step)}
      <button data-a="pickview" data-v="${view === 'day' ? 'month' : 'year'}" style="gap:4px;padding:0 12px">${view === 'day' ? monthName(ym) : y + ' 年'}${icon('chev', 16)}</button>${arrow(1, 'right', '下一' + step)}</div>`}
    <div class="cal ${view}">${cells}</div>${view === 'day' ? '<p class="mute small" style="margin-top:8px;text-align:center">日期下方有圓點，表示那天有記帳</p>' : ''}
    <button class="btn alt" data-a="pickset" data-v="${today.slice(0, PERIOD[unit])}">${{ day: '回到今天', month: '回到這個月', year: '回到今年' }[unit]}</button>`);
}

function settleSheet() {
  const x = settlement(S.month), blank = x.done && !x.row['轉帳日'];
  sheet(x.done ? '修改轉帳紀錄' : `結算 ${monthName(S.month)}`, `<p style="padding:4px 6px">${esc(direction(x.due))} <b class="num">${money(Math.abs(x.due))}</b></p>
    ${!x.done && S.month >= C.today().slice(0, 7) ? '<p class="bad small" style="padding:4px 6px">這個月還沒過完，結算後金額會鎖定。</p>' : ''}
    <div class="two"><label class="field"><span>實際轉帳金額</span><input id="s-amount" inputmode="numeric" value="${x.done && !blank ? Math.abs(x.row['實際轉帳']) : Math.abs(x.due)}"></label>
    <label class="field"><span>轉帳日</span><input id="s-date" type="date" value="${x.done && !blank ? x.row['轉帳日'] : C.today()}"></label></div>
    <button class="btn" data-a="dosettle" data-v="1">${x.done ? '儲存' : '登記轉帳並結算'}</button>
    ${x.done ? '' : '<button class="btn alt" data-a="dosettle" data-v="">先結算，之後再登記轉帳</button>'}`);
}
async function doSettle(withTransfer) {
  const x = settlement(S.month), row = { ...x.row };
  if (withTransfer) {
    const n = number($('#s-amount').value), date = $('#s-date').value;
    if (!(n >= 0)) return say('請輸入正確的金額');
    if (!date) return say('請選轉帳日');
    row['實際轉帳'] = C.round(n) * (x.due < 0 ? -1 : 1) || 0; row['轉帳日'] = date;
  }
  if (!x.done) Object.assign(row, { '公帳合計': x.all, [PAID()]: x.paid, [DUE()]: x.due, '狀態': '已結' });
  await commit([monthItem(row)], x.done ? '已儲存' : '已結算');
}
function adjustSheet() {
  const row = monthRow(S.month), n = row['調整金額'];
  sheet('調整金額', `<label class="field"><span>方向</span><select id="a-sign">${options([['1', `${partner()}多轉給我`], ['-1', `${partner()}少轉給我`]], n < 0 ? '-1' : '1')}</select></label>
    <label class="field"><span>金額</span><input id="a-amount" inputmode="decimal" value="${Math.abs(n) || ''}"></label>
    <label class="field"><span>原因（必填）</span><textarea id="a-reason" rows="3" maxlength="2000">${esc(row['調整原因'])}</textarea></label><button class="btn" data-a="doadjust">儲存</button>`);
}
async function doAdjust() {
  const n = $('#a-amount').value.trim() === '' ? 0 : number($('#a-amount').value), reason = $('#a-reason').value.trim();
  if (!(n >= 0)) return say('請輸入正確的金額');
  if (n && !reason) return say('請填調整原因');
  await commit([monthItem({ ...monthRow(S.month), '調整金額': n * Number($('#a-sign').value) || 0, '調整原因': reason })], '已調整');
}
async function reopen() {
  const x = settlement(S.month);
  if (x.changed || Object.values(S.months).some(r => r['調整原因'].includes(`補 ${S.month}：`))) return toast('結算後的修改已算進其他月份，不能取消結算');
  if (!await confirmBox('取消結算？', `${monthName(S.month)}會變回未結，金額會重新跟著公帳變動。轉帳紀錄會清除。`, '取消結算')) return;
  await commit([monthItem({ ...x.row, '公帳合計': 0, [PAID()]: 0, [DUE()]: 0, '實際轉帳': 0, '轉帳日': '', '狀態': '未結' })], '已取消結算');
}
/** 寫入本機、更新畫面、送出同步。 */
async function commit(items, text) {
  try { await DB.save(...items); } catch (e) { toast('沒有存成功：' + (e.message || e)); return false; }
  const before = S.tx;
  await reload(); closeLayer(); render(); toast(text); runSync(); capRemind(before);
  return true;
}
/** 存檔後，信用卡刷卡額剛跨過回饋上限的 80% 或滿額時提醒。 */
async function capRemind(before) {
  const caps = S.meta?.['回饋上限'], after = S.tx;
  if (!caps?.length) return;
  const seen = await DB.get('capSeen') || [], list = C.capAlerts(caps, before, after, C.today(), seen);
  if (!list.length) return;
  await DB.set('capSeen', [...seen, ...list.map(x => x.key)].slice(-60));
  for (const x of list) {
    const full = x.level === 100, next = C.shift(x.to, 'day', 1);
    const go = await confirmBox(full ? '回饋上限已滿' : '快到回饋上限了', `「${x.cap['付款方式']}」這一期已刷 ${money(x.used)}，${full ? `超過上限 ${money(x.max)} 的部分可能沒有加碼回饋` : `上限 ${money(x.max)}，還剩 ${money(x.left)}`}。${Number(next.slice(5, 7))}/${Number(next.slice(8))} 重新計算。`, '看各卡額度', '', '知道了');
    if (go && !S.form) { act.caps(); return; }
  }
}
/** 同一天已有同金額的帳就先提醒。回傳 true 表示可以存。 */
async function askSame(t, old) {
  const same = C.sameAs(S.tx, t, old);
  if (!same.length) return true;
  const list = same.slice(0, 3).map(x => `「${x['名稱'] || x['子類'] || x['大類']}」（${x['帳本']}，${x['付款人']}付）`).join('、');
  return confirmBox('可能重複了', `${t['日期'].replaceAll('-', '/')} 已經有${same.length > 1 ? ` ${same.length} 筆` : '一筆'} ${money(t['總額'])}：${list}。確定要再存這一筆嗎？`, '不是重複，儲存', '', '回去看看');
}
/** 新增、修改、刪除碰到已結月份時先提醒。回傳要一起寫入的項目；按取消則回傳 null。 */
const askPay = async (d, old) => d['類型'] !== '支出' || d['付款人'] !== '我' || d['付款方式'] || old && !old['付款方式']
  || confirmBox('沒有選付款方式', '之後核對信用卡帳單時，會找不到這一筆。', '不記付款方式，直接儲存', '', '回去選');
/** 用準備好的內容打開「記一筆」，不影響下次的預設值。stay 為真時，存完留在原本的頁面。 */
function openDraft(t, stay = false) {
  S.form = { t, isNew: true, fixed: true, stay, expr: String(t['原幣金額'] || ''), ...feeState(t), lastPay: t['付款方式'] || pays().find(p => p['啟用'])?.['名稱'] || '', autoTrip: '', skipTrip: true, more: false };
  openEntry();
}
async function guard(old, now) {
  const c = C.lockedChange(old, now, isSettled), items = [];
  if (!c) return now ? [{ id: now.id, d: now }] : [];
  const next = now && { ...now, '結算月份': c.month };
  if (!c.silent) {
    const more = c.adjust > 0 ? '多' : '少';
    const text = [`${monthName(c.locked)}已經結算，結算金額不會改變。`,
      !old || !isSettled(old['結算月份']) || old['帳本'] !== '公帳' ? `這一筆會算進 ${monthName(c.month)}的公帳。`
        : c.adjust ? `差額會放進 ${monthName(c.target)}：${partner()}${more}轉給我 ${exact(Math.abs(c.adjust))}。` : ''].join('');
    if (!await confirmBox('這個月已經結算', text, '繼續', '')) return null;
    if (c.adjust) {
      const row = monthRow(c.target), t = now || old;
      const why = `補 ${c.locked}：${now ? '修改' : '刪除'} ${t['名稱'] || t['子類'] || t['大類']}（${c.adjust > 0 ? '+' : '−'}${exact(Math.abs(c.adjust))}）`;
      items.push(monthItem({ ...row, '調整金額': Math.round((row['調整金額'] + c.adjust) * 1e4) / 1e4, '調整原因': [row['調整原因'], why].filter(Boolean).join('\n').slice(-2000) }));
    }
  }
  if (next) items.unshift({ id: next.id, d: next });
  return items;
}

/* ---------- 更多 ---------- */

function moreView() {
  const n = waiting(), bad = S.recs.filter(r => r.err);
  const time = S.lastSync ? C.stamp(S.lastSync).slice(0, 16).replace('T', ' ') : '尚未同步';
  return `${S.update ? '<div class="card"><h2>有新版本</h2><p>未同步的資料會保留。</p><button class="btn" data-a="refresh">更新</button></div>' : ''}
    <div class="card"><h2>同步狀態</h2><p>未同步：<b class="num">${n}</b> 筆</p><p>上次同步：<span class="num">${time}</span></p>
      ${S.error ? `<p class="bad">${esc(S.error)}</p>` : ''}${S.skipped ? `<p class="bad">試算表有 ${S.skipped} 列沒有 id 或 id 重複，沒有載入。</p>` : ''}
      ${bad.map(r => `<p class="bad">「${esc(r.d['名稱'] || r.d['大類'] || '月結')}」${esc(r.d['日期'] || r.d['結算月份'])} 無法寫入：${esc(r.err)}。請修改後再儲存。</p>`).join('')}
      <button class="btn" data-a="sync" ${S.busy ? 'disabled' : ''}>${S.busy ? '同步中⋯' : '立即同步'}</button>
      <button class="btn alt" data-a="reset" ${n || S.busy ? 'disabled' : ''}>清除本機資料並重新下載</button>
      ${n ? '<p class="mute small">有未同步資料時不能清除。</p>' : ''}</div>
    <div class="card" style="padding:4px 16px">${[['trips', 'plane', '旅程'], ['rules', 'repeat', '固定收支'], ['cats', 'list', '類別'], ['pays', 'card', '付款方式'], ...(S.meta?.['回饋上限'] ? [['caps', 'back', '信用卡回饋上限']] : []), ['bills', 'card', '帳單對帳'], ['recon', 'search', '信用卡核對'], ['export', 'export', '匯出 CSV']]
    .map(([a, i, t]) => `<button class="line" data-a="${a}"><span class="menu">${icon(i, 20)}${t}</span>${icon('right', 18)}</button>`).join('')}</div>
    <div class="card"><h2>自動工作</h2><p>固定收支上次執行：<span class="num">${esc(S.status.daily || '尚未執行')}</span></p><p>上次備份試算表：<span class="num">${esc(S.status.backup || '尚未備份')}</span></p>
      ${S.status.daily && S.status.daily < C.shift(C.today(), 'day', -2) ? '<p class="bad">每天的自動工作已經超過兩天沒有執行，請到 Apps Script 重新執行 setup。</p>' : ''}</div>
    <div class="card"><h2>不要記的項目</h2><p>以下項目會造成重複計算：</p><p>繳信用卡費、自己帳戶之間轉帳、買賣股票、${esc(partner())}的月結轉帳。</p>
      <p class="mute small">退款：輸入金額時先按「−」。海外刷卡：在記一筆的「更多」打開「加海外手續費」。</p>
      <p class="mute small">幫別人先付的錢：類別選「代墊」，子類「墊付」；收到還款時選「還款」並記負數。代墊不算進支出。</p></div>
    <div class="card"><h2>資料與金鑰</h2><p>資料都存在你的 Google 試算表。</p>
      ${/^https:\/\/docs\.google\.com\//.test(S.meta.url) ? `<a class="btn alt" href="${esc(S.meta.url)}" target="_blank" rel="noopener">打開試算表</a>` : ''}
      <button class="btn alt" data-a="rekey">更換金鑰</button></div>
    <p class="mute small" style="text-align:center;padding:20px">版本 ${VERSION}</p>`;
}

/* ---------- 記一筆 ---------- */

function newForm(from, refund = false) {
  const date = C.today();
  const active = pays().filter(p => p['啟用']);
  if (!cats().some(c => c['啟用'] && c['類型'] === '支出' && c['大類'] === S.last.big)) S.last.big = '';
  const pay = active.some(p => p['名稱'] === S.last.pay) ? S.last.pay : active[0]?.['名稱'] || '';
  const t = from
    ? { ...from, '日期': date, '結算月份': from['帳本'] === '公帳' ? date.slice(0, 7) : '', '固定規則 id': '' }
    : {
      '日期': date, '類型': '支出', '帳本': S.last.book || '私帳', '付款人': '我', '大類': S.last.big || cats().find(c => c['類型'] === '支出' && c['啟用'])?.['大類'] || '',
      '子類': '', '旅程': '', '名稱': '', '幣別': 'TWD', '匯率': 1, '海外手續費': 0, '我的比例': 0.5, '付款方式': pay, '結算月份': '', '固定規則 id': '', '備註': '',
    };
  if (from && t['付款方式'] && !active.some(p => p['名稱'] === t['付款方式'])) t['付款方式'] = ''; // 停用的付款方式不沿用，存檔時會提醒重選
  t.id = C.uuid();
  t['建立時間'] = '';
  S.form = { t, isNew: true, expr: from ? String(from['原幣金額']) : '', ...feeState(t), lastPay: pay, autoTrip: '', skipTrip: !!from, more: false, refund };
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
    if (!['旅遊', C.ADVANCE].includes(t['大類'])) { t['大類'] = '旅遊'; t['子類'] = ''; }
  } else if (!hit && f.autoTrip) undoTrip();
}
function undoTrip() {
  const f = S.form;
  if (f.t['旅程'] === f.autoTrip) f.t['旅程'] = '';
  if (f.t['大類'] === '旅遊' && f.before[0] !== '旅遊') [f.t['大類'], f.t['子類']] = f.before; // 自己選了別的類別就保留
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
function closeLayer() {
  S.form = null;
  if (S.drill.length) paintDrill(); else $('#layer').innerHTML = '';
}

function paintEntry() {
  keepTop();
  const f = S.form, t = f.t, inc = t['類型'] === '收入', shared = t['帳本'] === '公帳';
  const left = $('#bigs')?.scrollLeft;
  const usable = cats().filter(c => c['類型'] === t['類型'] && (c['啟用'] || c['大類'] === t['大類'] && c['子類'] === t['子類']));
  const bigs = [...new Map(usable.map(c => [c['大類'], c])).values()];
  const subs = usable.filter(c => c['大類'] === t['大類'] && c['子類']);
  const usual = f.isNew && !inc ? usualList() : [];
  const payList = pays().filter(p => p['啟用'] || p['名稱'] === t['付款方式']).map(p => p['名稱']);
  if (t['付款方式'] && !payList.includes(t['付款方式'])) payList.push(t['付款方式']);
  const d = t['日期'] === C.today() ? '今天' : t['日期'] === C.shift(C.today(), 'day', -1) ? '昨天' : t['日期'].slice(5).replace('-', '/');
  const extra = [f.fee && !inc, t['備註'], t['旅程'] && !f.autoTrip, t['幣別'] !== 'TWD', shared && t['我的比例'] !== 0.5].filter(Boolean).length;
  $('#layer').innerHTML = `<section class="entry" role="dialog" aria-label="${f.refund ? '記退款' : f.isNew ? '記一筆' : '修改'}">
    <div class="bar"><div class="side"><button class="icon-btn" data-a="close" aria-label="關閉">${icon('close')}</button></div>
      ${seg('type', [['支出', '支出'], ['收入', '收入']], t['類型'])}
      <div class="side">${f.isNew ? pill() : `<button class="icon-btn" data-a="copy" aria-label="複製一筆">${icon('copy')}</button><button class="icon-btn bad" data-a="delete" aria-label="刪除">${icon('trash')}</button>`}</div></div>
    <div class="money"><span class="mute">${t['幣別'] === 'TWD' ? 'NT$' : 'US$'}</span><b class="num" id="amt"></b></div>
    <div class="sum small mute num" id="sum"></div>
    <div class="name"><input data-t="名稱" maxlength="200" enterkeyhint="done" placeholder="名稱（可空白）" aria-label="名稱" value="${esc(t['名稱'])}">
      ${inc ? '' : seg('book', [['私帳', '私帳'], ['公帳', '公帳']], t['帳本'])}</div>
    ${f.autoTrip ? `<div class="trip"><span>旅程：${esc(f.autoTrip)}</span><button data-a="untrip">不是旅程花費</button></div>` : ''}
    ${usual.length ? `<div class="scroll" aria-label="常用">${usual.map((x, i) => `<button class="chip" data-a="usual" data-v="${i}">${esc(!f.fixed && x['名稱'] || x['子類'] || x['大類'])}<span class="mute small">${esc(x['帳本'])}</span></button>`).join('')}</div>` : ''}
    <div class="scroll" id="bigs">${bigs.map(c => `<button class="big ${c['大類'] === t['大類'] ? 'on' : ''}" data-a="big" data-v="${esc(c['大類'])}" aria-pressed="${c['大類'] === t['大類']}">
      <span class="badge" style="background:${/^#[0-9a-f]{3,8}$/i.test(c['顏色']) ? c['顏色'] : '#7b7f86'}">${icon(c['圖示'], 22)}</span>${esc(c['大類'])}</button>`).join('')}</div>
    <div class="subs">${subs.map(c => `<button class="chip ${c['子類'] === t['子類'] ? 'on' : ''}" data-a="sub" data-v="${esc(c['子類'])}" aria-pressed="${c['子類'] === t['子類']}">${esc(c['子類'])}</button>`).join('')}</div>
    ${!f.isNew && C.canRefund(t) ? `<div class="opts"><button class="chip" data-a="refund">從這筆記退款</button></div>` : ''}
    <div class="opts"><label class="chip">${icon('calendar', 18)}<span>${d}</span><input class="over" type="date" data-t="日期" aria-label="日期" value="${t['日期']}" required></label>
      ${shared ? `<button class="chip" data-a="payer" aria-label="付款人，按一下切換">${icon('people', 18)}<span>${esc(t['付款人'])}付</span></button>` : ''}
      <label class="chip pay">${icon('card', 18)}<span>${esc(t['付款方式'] || '付款方式')}</span><select class="over" data-t="付款方式" aria-label="${inc ? '入帳方式' : '付款方式'}">${options(payList, t['付款方式'], '不記付款方式')}</select></label>
      <button class="chip ${extra ? 'on' : ''}" data-a="more">更多${extra ? ' ' + extra : ''}</button></div>
    <div class="pad">${['7', '8', '9', 'back', '4', '5', '6', '+', '1', '2', '3', '-', t['幣別'] === 'TWD' ? '00' : '.', '0'].map(k =>
    `<button data-a="key" data-v="${k}" class="${'back+-'.includes(k) ? 'op' : ''}" aria-label="${{ back: '刪除一個字', '+': '加', '-': '減' }[k] || k}">${k === 'back' ? icon('back2') : k === '-' ? '−' : k}</button>`).join('')}
      <button class="save" data-a="save" style="grid-column:span 2">${f.refund ? '儲存退款' : f.isNew ? '儲存' : '儲存修改'}</button></div>
    ${f.more ? extraView() : ''}</section>`;
  if (left !== undefined) $('#bigs').scrollLeft = left;
  else $('#bigs .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  paintSum();
}

/** 常用組合。補記帳單、收件匣、固定收支時（fixed）只用來選帳本和類別，所以相同的只留一個。 */
function usualList() {
  const { t, fixed } = S.form, on = new Set(cats().filter(c => c['啟用'] && c['類型'] === '支出').map(c => `${c['大類']}＞${c['子類']}`));
  const list = C.frequent(S.tx, 200).filter(x => on.has(`${x['大類']}＞${x['子類']}`) && (!t['旅程'] || x['大類'] === '旅遊')).slice(0, 8); // 停用的類別不列
  const key = x => JSON.stringify([x['帳本'], x['大類'], x['子類']]);
  return fixed ? [...new Map(list.map(x => [key(x), x])).values()] : list;
}
function extraView() {
  const f = S.form, t = f.t, inc = t['類型'] === '收入', shared = t['帳本'] === '公帳', d = draft();
  return `<div class="shade" data-a="less"><div class="sheet" data-a="noop"><div class="bar"><h2>更多</h2><button data-a="less">完成</button></div>
    <label class="field"><span>備註</span><textarea data-t="備註" rows="2" maxlength="1000">${esc(t['備註'])}</textarea></label>
    ${inc ? '' : `<label class="field"><span>旅程</span><select data-t="旅程">${options([...new Set([...trips().map(x => x['名稱']), t['旅程']].filter(Boolean))], t['旅程'], '不屬於旅程')}</select></label>
    <button class="switch" role="switch" aria-checked="${f.fee}" data-a="fee"><span>加海外手續費</span><i></i></button>
    ${f.fee ? `<label class="field"><span>手續費（台幣，可修改）</span><input id="fee" type="text" inputmode="numeric" value="${d['海外手續費']}"></label>` : ''}`}
    ${shared ? `<div class="two"><label class="field"><span>我的分攤（%）</span><input id="ratio" type="text" inputmode="decimal" value="${esc(f.badRatio ?? +(t['我的比例'] * 100).toFixed(4))}"></label>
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
  if (C.isAdvance(d) && d['子類'] === C.REPAY && d['總額'] > 0) return toast('還款要記負數，請先按「−」再輸入金額');
  if (d['幣別'] === 'USD' && f.t['匯率'] === 1) return toast('請到「更多」填匯率');
  if (f.refund && d['類型'] === '支出' && d['總額'] > 0) return toast('退款要記負數，請先按「−」再輸入金額');
  saving = true;
  try {
    const old = f.isNew ? null : S.tx.find(x => x.id === d.id);
    if (!await askPay(d, old)) return;
    if (!await askSame(d, old)) return;
    const now = C.stamp();
    const t = { ...d, '建立時間': d['建立時間'] || now, '更新時間': now, '已刪除': false };
    const items = await guard(old, t);
    if (!items) return;
    await DB.save(...items);
    const before = S.tx;
    if (f.isNew && !f.fixed && !f.refund && d['類型'] === '支出' && !C.isAdvance(d)) { // 代墊不常記，不當成下次的預設
      S.last = { book: d['帳本'], pay: d['付款方式'] || f.lastPay, big: f.autoTrip ? S.last.big : d['大類'] };
      await DB.set('last', S.last);
    }
    if (f.isNew && !f.stay) { S.drill = []; S.tab = 'list'; S.date = d['日期']; S.filter = { ...EMPTY_FILTER }; S.q = ''; } // 清掉篩選，才看得到剛記的這一筆
    await reload();
    closeLayer(); render();
    toast(f.refund ? '已記下退款' : f.isNew ? '已記下' : '已修改');
    runSync(); capRemind(before);
  } catch (e) { toast('沒有存成功：' + (e.message || e)); } finally { saving = false; }
}
async function removeForm() {
  const t = S.tx.find(x => x.id === S.form.t.id);
  if (!t || !await confirmBox('刪除這一筆？', `${t['日期']}　${t['名稱'] || t['子類'] || t['大類']}　${money(t['總額'])}`, '刪除')) return;
  try {
    const extra = await guard(t, null);
    if (!extra) return;
    await DB.save({ id: t.id, d: { ...t, '更新時間': C.stamp(), '已刪除': true } }, ...extra);
    await reload(); closeLayer(); render(); toast('已刪除'); runSync();
  } catch (e) { toast('沒有刪除成功：' + (e.message || e)); }
}
const dirty = () => S.form && JSON.stringify([S.form.t, S.form.expr, S.form.fee, S.form.feeManual]) !== S.form.origin;

/* ---------- 操作 ---------- */

/** 給「入帳」用：待確認清單處理完一筆，下一筆會補到同一個位置。處理中和剛處理完的半秒內不接受再按，避免連點時多入帳一筆。略過會先詢問，不需要。 */
let handling = false, handledAt = -1e9;
const single = fn => async v => {
  if (handling || performance.now() - handledAt < 500) return;
  handling = true;
  try { await fn(v); } finally { handling = false; handledAt = performance.now(); }
};

const act = {
  ...setupManage({ S, $, C, esc, money, exact, options, seg, sheet, say, badge, colorOf, rowsView, newest, openDrill, paintDrill, closeLayer, render, reload, toast, confirmBox, cats, pays, trips, partner, number, openDraft, byOrder, inUse: (k, v) => S.tx.some(t => t[k] === v) }),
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
  pick: v => {
    const date = v === 'shared' ? S.month + '-01' : S.date, unit = v === 'shared' ? 'month' : v === 'stats' ? S.statMode : S.mode;
    S.pick = { from: v, unit, view: unit, date, now: date }; paintPick();
  },
  pickview: v => { S.pick.view = v; paintPick(); },
  pickmove: v => { S.pick.date = C.shift(S.pick.date, S.pick.view === 'day' ? 'month' : 'year', Number(v)); paintPick(); },
  pickset: v => {
    const p = S.pick;
    if (v.length < PERIOD[p.unit]) { // 選了年或月，再往下選
      p.date = `${v}${p.date.slice(v.length, 7)}-01`; p.view = v.length === 4 ? 'month' : 'day'; return paintPick();
    }
    if (p.from === 'shared') S.month = v.slice(0, 7);
    else { // 只選月或年時保留原本的日，較短的月份用最後一天
      const months = (Number(v.slice(0, 4)) - Number(S.date.slice(0, 4))) * 12 + (v.length > 4 ? Number(v.slice(5, 7)) - Number(S.date.slice(5, 7)) : 0);
      S.date = v.length === 10 ? v : C.shift(S.date, 'month', months);
    }
    S.limit = 300; closeLayer(); render();
  },
  filter: () => { S.filterOpen = !S.filterOpen; render(); },
  clear: () => { S.filter = { ...EMPTY_FILTER }; S.q = ''; render(); },
  limit: () => { S.limit += 300; $('#result').innerHTML = resultView(); },
  edit: v => { editForm(v); },
  close: async () => { if (dirty() && !await confirmBox('放棄輸入的內容？', '這一筆還沒有儲存。', '放棄')) return; closeLayer(); },
  copy: async () => {
    if (dirty() && !await confirmBox('放棄修改的內容？', '這一筆的修改還沒有儲存，會用修改前的內容複製。', '放棄修改')) return;
    const f = S.form, t = S.tx.find(x => x.id === f?.t.id);
    if (!t) return;
    newForm(t);
    S.form.origin = JSON.stringify([S.form.t, S.form.expr, S.form.fee, S.form.feeManual]);
  },
  refund: async () => {
    if (dirty() && !await confirmBox('放棄修改的內容？', '這一筆的修改還沒有儲存，退款會用修改前的內容。', '放棄修改')) return;
    const f = S.form, t = S.tx.find(x => x.id === f?.t.id);
    if (!t) return;
    newForm(C.refundOf(t, C.today()), true);
    S.form.origin = JSON.stringify([S.form.t, S.form.expr, S.form.fee, S.form.feeManual]);
  },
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
    f.kept = null;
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
    if (t['大類'] === C.ADVANCE) return toast('代墊固定記私帳。要記公帳請先換類別');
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
  big: v => {
    const f = S.form, t = f.t, pick = ['帳本', '付款人', '我的比例', '結算月份', '付款方式'];
    if (t['大類'] !== v) {
      if (f.kept) { Object.assign(t, f.kept); f.kept = null; } // 離開代墊：恢復原本的帳本與付款方式
      t['大類'] = v; t['子類'] = '';
      if (v === C.ADVANCE && t['類型'] === '支出') {
        f.kept = Object.fromEntries(pick.map(k => [k, t[k]]));
        if (t['付款人'] !== '我') t['付款方式'] = f.lastPay;
        Object.assign(t, { '帳本': '私帳', '付款人': '我', '結算月份': '' });
      }
    }
    paintEntry();
  },
  sub: v => {
    const f = S.form, t = f.t, was = t['子類'];
    t['子類'] = v;
    if (t['大類'] === C.ADVANCE && f.isNew && was !== v) { // 還款不是刷卡，預設改成轉帳，才不會混進信用卡核對
      if (v === C.REPAY) { f.cardPay = t['付款方式']; t['付款方式'] = pays().find(p => p['類型'] === '轉帳' && p['啟用'])?.['名稱'] || ''; }
      else if (was === C.REPAY) t['付款方式'] = f.cardPay ?? t['付款方式'];
    }
    paintEntry();
  },
  usual: v => {
    const t = S.form.t, x = usualList()[v];
    if (S.form.fixed) { // 帶入的名稱、付款人與卡別都保留
      if (t['帳本'] !== x['帳本']) act.book(x['帳本']);
      if (t['帳本'] === x['帳本']) { act.big(x['大類']); t['子類'] = x['子類']; }
      return paintEntry();
    }
    S.form.kept = null;
    const now = t['付款方式'] || S.form.lastPay;
    Object.assign(t, x); t['我的比例'] = 0.5;
    if (t['付款人'] === '我' && !pays().some(p => p['啟用'] && p['名稱'] === t['付款方式'])) t['付款方式'] = now; // 舊帳沒記或已停用，用目前的
    t['結算月份'] = '';
    $('#layer').innerHTML = ''; paintEntry();
  },
  untrip: () => { undoTrip(); S.form.skipTrip = true; $('#layer').innerHTML = ''; paintEntry(); },
  more: () => { document.activeElement?.blur(); S.form.more = true; paintEntry(); },
  less: () => { if (S.form.badRatio != null) return toast('我的分攤要在 0 到 100 之間'); S.form.more = false; paintEntry(); },
  fee: () => { const f = S.form; f.fee = !f.fee; f.feeManual = null; paintEntry(); },
  save: saveForm,
  noop: () => {},
  dueok: single(async v => {
    const x = S.due[v], now = C.stamp();
    const t = { ...C.fixedTx(x.rule, x), '建立時間': now, '更新時間': now };
    if (!await askSame(t)) return;
    const items = await guard(null, t);
    if (items) await commit(items, '已入帳');
  }),
  dueedit: v => {
    const x = S.due[v], t = C.fixedTx(x.rule, x);
    openDraft(t);
  },
  boxok: single(async v => {
    const x = S.box[v], now = C.stamp();
    if (!x || x.problems.length) return;
    const t = { ...x.t, '建立時間': now, '更新時間': now };
    if (!await askPay(t) || !await askSame(t)) return;
    const items = await guard(null, t);
    if (items) await commit(items, '已入帳');
  }),
  boxedit: v => openDraft({ ...S.box[v].t }),
  boxskip: async v => {
    const { t } = S.box[v];
    if (!await confirmBox('略過這一筆？', `${t['名稱'] || t['大類']}　${money(t['總額'])}。不會入帳，也不會再出現。`, '略過')) return;
    await DB.set('inboxSkip', [...new Set([...S.inboxSkip, t.id])]);
    await reload(); render(); toast('已略過'); runSync();
  },
  dueskip: async v => {
    const x = S.due[v], now = C.stamp();
    if (!await confirmBox('略過這一期？', `${x.rule['名稱']}　${x.date.replaceAll('-', '/')}。這一期不會入帳，也不會再出現。`, '略過')) return;
    await commit([{ id: x.id, d: { ...C.fixedTx(x.rule, x), '建立時間': now, '更新時間': now, '已刪除': true } }], '已略過');
  },
  sort: v => {
    S.sort = v;
    if (S.drill.length) paintDrill(); else render();
  },
  statby: v => { S.statBy = v; render(); },
  statmode: v => { S.statMode = v; render(); },
  statmove: v => { S.date = C.shift(S.date, S.statMode, Number(v)); render(); },
  stat: v => {
    const mine = S.statBy === 'mine';
    const of = type => () => S.tx.filter(t => inPeriod(t) && !C.isAdvance(t) && (mine || t['帳本'] === '公帳') && (!type || t['類型'] === type));
    if (v === 'income') openDrill({ title: '收入', when: periodName(), pick: of('收入'), mine: true, by: '大類' });
    if (v === 'out') openDrill({ title: '支出', when: periodName(), pick: of('支出'), mine, by: mine ? 'line' : '大類' });
    if (v === 'net') openDrill({ title: '結餘', when: periodName(), pick: of(''), mine: true, net: true });
  },
  advance: () => openDrill({ title: '代墊', label: '未收回', pick: () => S.tx.filter(C.isAdvance) }),
  line: v => {
    const mine = S.statBy === 'mine', name = S.names[v], key = keyOf(mine ? 'line' : '大類');
    openDrill({ title: name, when: periodName(), mine, by: name === C.SHARED_LINE ? '大類' : '子類', pick: () => S.tx.filter(t => inPeriod(t) && t['類型'] === '支出' && !C.isAdvance(t) && (mine || t['帳本'] === '公帳') && key(t) === name) });
  },
  deeper: v => {
    const d = S.drill.at(-1), name = d.names[v], key = keyOf(d.by);
    openDrill({ title: name || '無子類', when: d.when, mine: d.mine, by: d.by === '子類' ? '' : name === C.SHARED_LINE ? '大類' : '子類', pick: () => d.pick().filter(t => key(t) === name) });
  },
  back: () => { S.drill.pop(); closeLayer(); },
  month: v => { S.month = C.shift(S.month + '-01', 'month', Number(v)).slice(0, 7); render(); },
  part: v => {
    const m = S.month;
    openDrill({ title: { all: '公帳合計', mine: '我付的', paid: partner() + '先付的' }[v], when: monthName(m), by: '大類', pick: () => C.inMonth(S.tx, m).filter(t => v === 'all' || (t['付款人'] === '我') === (v === 'mine')) });
  },
  adjust: adjustSheet,
  doadjust: doAdjust,
  settle: settleSheet,
  dosettle: doSettle,
  reopen,
  summary: async () => {
    const text = summaryText(S.month);
    try { await navigator.clipboard.writeText(text); toast('已複製，可以貼到訊息'); } catch {
      sheet('摘要', `<textarea class="copy" rows="14" readonly aria-label="摘要">${esc(text)}</textarea><p class="small mute">長按文字可以全選複製。</p>`);
    }
  },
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
  if (el.id === 'q') { S.q = el.value; paintResult(); return; }
  if (!f) return;
  if (el.dataset.t === '名稱' || el.dataset.t === '備註') f.t[el.dataset.t] = el.value;
  if (el.id === 'fee') { const n = number(el.value); f.feeManual = isNaN(n) ? null : C.round(n); paintSum(); }
  if (el.id === 'ratio') { const n = number(el.value); f.badRatio = n >= 0 && n <= 100 ? null : el.value; if (f.badRatio === null) { f.t['我的比例'] = n / 100; paintSum(); } }
  if (el.id === 'rate') { const n = number(el.value); f.t['匯率'] = n > 0 ? n : 1; paintSum(); }
});

document.addEventListener('change', e => {
  const el = e.target, f = S.form;
  if (el.dataset.f) { S.filter[el.dataset.f] = el.value; paintResult(); if (el.type !== 'date') render(); return; }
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
    if (el.value && !['旅遊', C.ADVANCE].includes(f.t['大類'])) { f.t['大類'] = '旅遊'; f.t['子類'] = ''; }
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
  if (document.visibilityState === 'hidden') { act.flushorder(); hiddenOn = C.today(); return; }
  if (S.date === hiddenOn && hiddenOn !== C.today()) { S.date = C.today(); S.mode = 'day'; } // 隔天回到 app 時跳到今天的明細
  if (S.month === hiddenOn.slice(0, 7)) S.month = C.today().slice(0, 7); // 跨月時，公帳也跟到這個月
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
  if (await DB.get('version') !== VERSION) { await DB.set('hash', ''); await DB.set('version', VERSION); } // 新版第一次開啟時完整下載
  await reload();
  render();
  runSync();
} catch (e) {
  $('#app').innerHTML = `<div class="empty"><p>無法開啟本機資料</p><p class="small">${esc(e.message || e)}</p><p class="small">請關閉 app 後重新開啟。</p></div>`;
}
