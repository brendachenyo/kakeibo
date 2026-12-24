// 「更多」裡的管理頁：旅程、固定收支、類別、付款方式、信用卡核對、匯出。
import * as DB from './db.js';
import { saveTable, pullBills, ERRORS } from './sync.js';
import { icon, CHOICES } from './icons.js';

const COLORS = ['#d9822b', '#c79a1e', '#7d7a45', '#2f8f5b', '#1f8f8a', '#3f7fbf', '#4a72c9', '#7a5cc0', '#c2528b', '#d0607a', '#c94f4f', '#b8573a', '#8a6d4b', '#5a6f85'];

export function setupManage(app) {
  const { S, $, C, esc, money, exact, options, seg, sheet, say, badge, rowsView, newest, openDrill, paintDrill, closeLayer, render, reload, toast, confirmBox, cats, pays, trips, partner, number, openDraft } = app;
  const val = id => $('#m-' + id)?.value.trim() ?? '';
  const field = (label, id, value, attr = '') => `<label class="field"><span>${label}</span><input id="m-${id}" value="${esc(value)}" ${attr}></label>`;
  const select = (label, id, list, now, attr = '') => `<label class="field"><span>${label}</span><select id="m-${id}" ${attr}>${options(list, now)}</select></label>`;
  const ONOFF = [['1', '使用中'], ['', '停用']];
  const save = '<button class="btn" data-a="msave">儲存</button>';
  const remove = '<button class="btn danger" data-a="mdelete">刪除</button>';
  let current = null; // 目前打開的編輯視窗：{ save(), remove() }
  let busy = false;

  /** change 收到整張表的複本，回傳新的表。寫入成功後才關閉視窗。 */
  async function write(table, change, { rename, done = '已儲存', ok } = {}) {
    if (busy) return;
    busy = true;
    const btn = $('[data-a=msave]');
    if (btn) { btn.disabled = true; btn.textContent = '儲存中⋯'; }
    try {
      await flushOrder();
      const base = S.meta[table] || [];
      await saveTable(table, base, change(structuredClone(base)), rename);
      await reload(); ok?.(); closeLayer(); render(); toast(done);
    } catch (e) {
      const text = ERRORS[e.message] || e.detail || '沒有存成功：' + e.message;
      if ($('#s-msg')) say(text); else toast(text);
      if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
      if (e.message === 'changed') await reload();
    } finally { busy = false; }
  }
  let timer, flushing = null;
  const repaint = () => { if ($('#drill') && S.drill.length && !S.form && !$('#drill input:focus')) paintDrill(); };
  /** 排序先在畫面上移動，停手後才在背景存檔；連按幾下只存一次。 */
  function reorder(table, change) {
    if (busy) return;
    S.order[table] = C.orderOf(change(S.meta[table]));
    S.meta[table] = C.withOrder(S.meta[table], S.order[table]);
    repaint();
    clearTimeout(timer); timer = setTimeout(flushOrder, 700);
  }
  function flushOrder() {
    clearTimeout(timer);
    if (flushing || !Object.keys(S.order).length) return flushing;
    flushing = (async () => {
      let text = '順序已儲存';
      try {
        for (let table; (table = Object.keys(S.order)[0]);) {
          const order = S.order[table];
          const send = async () => { const base = (await DB.get('meta'))[table]; await saveTable(table, base, C.withOrder(base, order)); };
          try { await send(); } catch (e) { if (e.message !== 'changed') throw e; await send(); } // 試算表剛改過：已重新載入，再存一次
          if (S.order[table] === order) delete S.order[table]; // 存檔途中又移動過，就再存一次
        }
      } catch (e) {
        S.order = {};
        text = `順序沒有存成功，已回到原本的順序。${e.message === 'network' ? '請確認網路後再試' : ERRORS[e.message] || e.detail || e.message}`;
      }
      flushing = null;
      await reload(); render(); repaint(); toast(text);
    })();
    return flushing;
  }
  const open = (title, body, handlers) => { current = handlers; sheet(title, body); };
  const list = html => html ? `<div class="rows">${html}</div>` : '<div class="empty"><p>還沒有資料</p></div>';
  /** 排序：把第 i 個往上或往下移，再重新編號。 */
  const move = (arr, i, step) => { const a = [...arr]; [a[i], a[i + step]] = [a[i + step], a[i]]; return a; };
  const arrows = (action, i, n) => `<button class="icon-btn" data-a="${action}" data-v="${i},-1" aria-label="往上移" ${i ? '' : 'disabled'}>${icon('up', 18)}</button><button class="icon-btn" data-a="${action}" data-v="${i},1" aria-label="往下移" ${i < n - 1 ? '' : 'disabled'}>${icon('down', 18)}</button>`;

  /* ---------- 旅程 ---------- */
  const tripList = () => [...trips()].sort((a, b) => a['開始日'] < b['開始日'] ? 1 : -1);
  const tripsPage = () => list(tripList().map((t, i) => {
    const sum = C.tripSum(S.tx.filter(x => x['旅程'] === t['名稱'])).all;
    return `<button class="row" data-a="trip" data-v="${i}"><span class="mid"><span>${esc(t['名稱'])}</span><span class="mute small num">${esc(t['開始日'].replaceAll('-', '/'))} 到 ${esc(t['結束日'].replaceAll('-', '/'))}${t['狀態'] === '已結束' ? '・已結束' : ''}</span></span><span class="amt num">${money(sum)}</span></button>`;
  }).join('')) + '<p class="mute small" style="padding:8px 4px">今天落在旅程期間時，記一筆會自動帶入旅程。</p>';
  const partOf = t => C.isAdvance(t) ? C.ADVANCE : t['子類'] || t['大類'];
  function tripPage(name) {
    const all = S.tx.filter(t => t['旅程'] === name && t['類型'] === '支出').sort(newest);
    const x = C.tripSum(all), adv = all.some(C.isAdvance), groups = C.group(all.filter(t => !(C.isAdvance(t) && t['子類'] === C.REPAY)), partOf, t => t['總額']);
    return `<div class="totals" style="grid-template-columns:1fr 1fr"><div><span class="mute small">整趟總額</span><b class="num">${money(x.all)}</b></div>
      <div><span class="mute small">我的負擔</span><b class="num">${money(x.mine)}</b></div></div>
      ${adv ? `<div class="totals" id="adv" style="margin-top:10px">${[['代墊總額', x.paid], ['已還', x.back], ['未收回', x.left]].map(([k, v]) => `<button data-a="trippart" data-v="${C.ADVANCE}"><span class="mute small">${k}</span><b class="num">${money(v)}</b></button>`).join('')}</div>
      <p class="mute small" style="padding:6px 4px 10px">整趟總額包含代墊，收到還款也不會變少。我的負擔不含代墊。</p>` : ''}
      ${groups.length ? `<div class="card" style="padding:4px 16px">${groups.map(g => `<button class="line" data-a="trippart" data-v="${esc(g.name)}"><span>${esc(g.name)}</span><b class="num">${money(g.sum)}</b></button>`).join('')}</div>` : ''}
      <div style="height:12px"></div>${all.length ? rowsView(all, { date: true }) : '<div class="empty"><p>還沒有這趟旅程的花費</p></div>'}`;
  }
  function editTrip(old) {
    const t = old || { '名稱': '', '開始日': C.today(), '結束日': C.today(), '狀態': '' };
    open(old ? '修改旅程' : '新增旅程', `${field('名稱', 'name', t['名稱'], 'maxlength="100"')}<div class="two">${field('開始日', 'from', t['開始日'], 'type="date"')}${field('結束日', 'to', t['結束日'], 'type="date"')}</div>
      ${select('狀態', 'state', [['', '使用中'], ['已結束', '已結束（不再自動帶入）']], t['狀態'])}${save}${old ? remove : ''}`, {
      save: () => {
        const row = { '名稱': val('name'), '開始日': val('from'), '結束日': val('to'), '狀態': val('state') };
        if (!row['名稱']) return say('請填名稱');
        if (!row['開始日'] || !row['結束日'] || row['開始日'] > row['結束日']) return say('請檢查開始日和結束日');
        const renamed = old && old['名稱'] !== row['名稱'];
        return write('旅程', rows => old ? rows.map(x => x['名稱'] === old['名稱'] ? row : x) : [...rows, row], { rename: renamed ? { from: { '名稱': old['名稱'] }, to: { '名稱': row['名稱'] } } : null, ok: () => { const d = S.drill.at(-1); if (d.trip) d.trip = d.title = row['名稱']; } });
      },
      remove: () => write('旅程', rows => rows.filter(x => x['名稱'] !== old['名稱']), { done: '已刪除', ok: () => S.drill.pop() }),
    });
  }

  /* ---------- 付款方式 ---------- */
  const paysPage = () => list(pays().map((p, i, a) => `<div class="item ${p['啟用'] ? '' : 'off'}"><button class="row" data-a="pay" data-v="${i}"><span class="mid"><span>${esc(p['名稱'])}</span>
    <span class="mute small">${esc(p['類型'])}${p['海外手續費率'] ? `・海外手續費 ${+(p['海外手續費率'] * 100).toFixed(3)}%` : ''}${p['啟用'] ? '' : '・停用'}</span></span></button>${arrows('paymove', i, a.length)}</div>`).join(''))
    + '<p class="mute small" style="padding:8px 4px">不要填卡號或末四碼。</p>';
  function editPay(old) {
    const p = old || { '名稱': '', '類型': '信用卡', '海外手續費率': 0.015, '排序': 0, '啟用': true };
    open(old ? '修改付款方式' : '新增付款方式', `${field('名稱', 'name', p['名稱'], 'maxlength="50"')}<div class="two">${select('類型', 'type', ['信用卡', '現金', '轉帳'], p['類型'])}
      ${field('海外手續費（%）', 'rate', +(p['海外手續費率'] * 100).toFixed(4), 'inputmode="decimal"')}</div>${select('狀態', 'on', ONOFF, p['啟用'] ? '1' : '')}${save}${old ? remove : ''}`, {
      save: () => {
        const rate = number(val('rate') || '0'), name = val('name');
        if (!name) return say('請填名稱');
        if (!(rate >= 0 && rate <= 20)) return say('手續費要在 0 到 20 之間');
        const row = { '名稱': name, '類型': val('type'), '海外手續費率': +(rate / 100).toFixed(6), '排序': old ? p['排序'] : Math.max(0, ...pays().map(x => x['排序'])) + 1, '啟用': !!val('on') };
        return write('付款方式', rows => old ? rows.map(x => x['名稱'] === old['名稱'] ? row : x) : [...rows, row], { rename: old && old['名稱'] !== name ? { from: { '名稱': old['名稱'] }, to: { '名稱': name } } : null });
      },
      remove: () => write('付款方式', rows => rows.filter(x => x['名稱'] !== old['名稱']), { done: '已刪除' }),
    });
  }

  /* ---------- 信用卡回饋上限 ---------- */
  const caps = () => S.meta['回饋上限'] || [];
  const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const capBar = x => `<span class="track"><i style="width:${Math.min(100, Math.max(0, x.used / x.max * 100)).toFixed(1)}%;background:var(--${x.level ? 'bad' : 'main'})"></i></span>`;
  const capsPage = () => list(caps().map((c, i) => {
    const x = C.capUse(c, S.tx, C.today());
    return `<button class="row ${c['啟用'] ? '' : 'off'}" data-a="cap" data-v="${i}"><span class="mid"><span>${esc(c['名稱'])}</span>${capBar(x)}
      <span class="mute small num">已刷 ${money(x.used)}／${money(x.max)}${c['啟用'] ? `・${md(C.shift(x.to, 'day', 1))} 重新計算` : '・停用'}</span></span><span class="amt num">${x.level === 100 ? '已滿' : money(x.left)}<small>${x.level === 100 ? '' : '還剩'}</small></span></button>`;
  }).join('')) + '<p class="mute small" style="padding:8px 4px">刷到 80% 和滿額時，存檔後會各提醒一次。數字依記帳日期估算，銀行可能用入帳日，結帳日前後會有出入。只記自己那一份的帳會少算。</p>';
  function capPage(name) {
    const c = caps().find(x => x['名稱'] === name);
    if (!c) return '<div class="empty"><p>找不到這個上限</p></div>';
    const x = C.capUse(c, S.tx, C.today()), all = C.capList(c, S.tx, C.today()).sort(newest), skips = C.capSkips(c);
    return `<div class="totals"><div><span class="mute small">已刷</span><b class="num">${money(x.used)}</b></div><div><span class="mute small">上限</span><b class="num">${money(x.max)}</b></div><div><span class="mute small">還剩</span><b class="num">${money(x.left)}</b></div></div>
      <p class="mute small" style="padding:8px 4px 10px">${esc(c['付款方式'])}，${md(x.from)} 到 ${md(x.to)}。${skips.length ? `不算：${esc(skips.join('、'))}。` : '全部消費都算。'}不含海外手續費。</p>
      ${all.length ? rowsView(all, { date: true }) : '<div class="empty"><p>這一期還沒有消費</p></div>'}`;
  }
  let skipDraft = [];
  const skipView = () => {
    const spend = cats().filter(c => c['類型'] === '支出'), choices = [...new Set(spend.map(c => c['大類']))].flatMap(b => [[b, `${b}（整類）`], ...spend.filter(c => c['大類'] === b && c['子類']).map(c => `${b}＞${c['子類']}`)]);
    return `${skipDraft.map((s, i) => `<div class="line"><span>${esc(s)}</span><button class="icon-btn" data-a="capunskip" data-v="${i}" aria-label="移除 ${esc(s)}">${icon('close', 18)}</button></div>`).join('')}
      <label class="field"><span>不算進去的類別</span><select id="m-skip">${options(choices.filter(x => !skipDraft.includes(Array.isArray(x) ? x[0] : x)), '', '選一個加入')}</select></label>`;
  };
  document.addEventListener('change', e => { if (e.target.id === 'm-skip' && e.target.value) { skipDraft.push(e.target.value); $('#cap-skips').innerHTML = skipView(); } });
  function editCap(old) {
    const c = old || { '名稱': '', '付款方式': '', '上限': '', '結帳日': 0, '不計入': '', '啟用': true };
    skipDraft = C.capSkips(c);
    const cards = pays().filter(p => p['啟用'] && p['類型'] === '信用卡' || p['名稱'] === c['付款方式']).map(p => p['名稱']);
    open(old ? '修改回饋上限' : '新增回饋上限', `${field('名稱', 'name', c['名稱'], 'maxlength="50"')}${select('信用卡', 'pay', cards, c['付款方式'])}
      <div class="two">${field('刷卡額上限', 'max', c['上限'], 'inputmode="numeric"')}${select('重新計算', 'day', [[0, '每月 1 日'], ...Array.from({ length: 31 }, (_, i) => [i + 1, `${i + 1} 日結帳後`])], c['結帳日'])}</div>
      <div id="cap-skips">${skipView()}</div>${select('狀態', 'on', ONOFF, c['啟用'] ? '1' : '')}${save}${old ? remove : ''}`, {
      save: () => {
        const row = { '名稱': val('name'), '付款方式': val('pay'), '上限': number(val('max')), '結帳日': Number(val('day')), '不計入': skipDraft.join('\n'), '啟用': !!val('on') };
        if (!row['名稱']) return say('請填名稱');
        if (!row['付款方式']) return say('請選信用卡');
        if (!(row['上限'] > 0)) return say('請填刷卡額上限');
        if (row['名稱'] !== old?.['名稱'] && caps().some(x => x['名稱'] === row['名稱'])) return say('已經有這個名稱');
        return write('回饋上限', rows => old ? rows.map(x => x['名稱'] === old['名稱'] ? row : x) : [...rows, row], { ok: () => { const d = S.drill.at(-1); if (d.cap) d.cap = d.title = row['名稱']; } });
      },
      ask: () => ['刪除回饋上限？', `「${old['名稱']}」之後不會再提醒。交易不受影響。`],
      remove: () => write('回饋上限', rows => rows.filter(x => x['名稱'] !== old['名稱']), { done: '已刪除', ok: () => S.drill.pop() }),
    });
  }

  /* ---------- 類別 ---------- */
  let kind = '支出';
  const same = (a, b) => a['類型'] === b['類型'] && a['大類'] === b['大類'] && a['子類'] === b['子類'];
  const bigs = () => [...new Map(cats().filter(c => c['類型'] === kind).map(c => [c['大類'], c])).values()].map(c => ({ ...c, subs: cats().filter(x => x['類型'] === kind && x['大類'] === c['大類']) }));
  const catsPage = () => seg('catkind', [['支出', '支出'], ['收入', '收入']], kind) + '<div style="height:12px"></div>' + list(bigs().map((c, i, a) => {
    const on = c.subs.some(x => x['啟用']), names = c.subs.filter(x => x['啟用'] && x['子類']).map(x => x['子類']).join('、');
    return `<div class="item ${on ? '' : 'off'}"><button class="row" data-a="cat" data-v="${i}">${badge(c)}<span class="mid"><span>${esc(c['大類'])}</span><span class="mute small">${on ? esc(names) : '停用'}</span></span></button>${arrows('catmove', i, a.length)}</div>`;
  }).join('')) + (kind === '支出' && lackAdvance().length ? '<div class="card"><h2>代墊</h2><p>幫別人先付、之後會收回的錢。不算進支出，旅程頁會列出還有多少沒收回。</p><button class="btn" data-a="advancenew">新增「代墊」類別</button></div>' : '');
  const lackAdvance = () => C.ADVANCE_SUBS.filter(s => !cats().some(c => c['類型'] === '支出' && c['大類'] === C.ADVANCE && c['子類'] === s));
  const subsOf = big => cats().filter(c => c['類型'] === kind && c['大類'] === big && c['子類']);
  const catPage = big => list(subsOf(big).map((c, i, a) => `<div class="item ${c['啟用'] ? '' : 'off'}"><button class="row" data-a="subcat" data-v="${i}"><span class="mid"><span>${esc(c['子類'])}</span>${c['啟用'] ? '' : '<span class="mute small">停用</span>'}</span></button>${arrows('submove', i, a.length)}</div>`).join(''))
    + '<div class="two"><button class="btn alt" data-a="bigedit">修改大類</button><button class="btn" data-a="subnew">新增子類</button></div>';
  /** 依畫面順序重新編號；表格的列順序不變。 */
  const renumber = ordered => rows => rows.map(r => ({ ...r, '排序': ordered.findIndex(x => same(x, r)) + 1 }));
  function editBig(big) {
    const c = big ? cats().find(x => x['類型'] === kind && x['大類'] === big) : { '大類': '', '圖示': 'dots', '顏色': COLORS[0] };
    const mine = x => x['類型'] === kind && x['大類'] === big, on = big ? cats().some(x => mine(x) && x['啟用']) : true, locked = ['旅遊', C.ADVANCE].includes(big) && kind === '支出';
    open(big ? '修改大類' : '新增大類', `${field('名稱', 'name', c['大類'], 'maxlength="50"' + (locked ? ' readonly' : ''))}${locked ? '<p class="mute small">「' + esc(big) + '」用於計算，不能改名或停用。</p>' : select('狀態', 'on', ONOFF, on ? '1' : '')}
      <div class="field"><span>圖示</span><div class="picks">${CHOICES.map(k => `<label>${icon(k)}<input type="radio" name="m-icon" value="${k}" aria-label="圖示 ${k}" ${k === c['圖示'] ? 'checked' : ''}></label>`).join('')}</div></div>
      <div class="field"><span>顏色</span><div class="picks">${COLORS.map(k => `<label><i style="background:${k}"></i><input type="radio" name="m-color" value="${k}" aria-label="顏色 ${k}" ${k === c['顏色'] ? 'checked' : ''}></label>`).join('')}</div></div>${save}${big && !locked ? remove : ''}`, {
      save: () => {
        const name = val('name'), next = locked || !!val('on');
        if (!name) return say('請填名稱');
        if (name !== big && cats().some(x => x['類型'] === kind && x['大類'] === name)) return say('已經有這個大類');
        const look = { '大類': name, '圖示': $('[name=m-icon]:checked')?.value || c['圖示'], '顏色': $('[name=m-color]:checked')?.value || c['顏色'] };
        if (!big) return write('類別', rows => [...rows, { ...look, '子類': '', '類型': kind, '排序': Math.max(0, ...rows.map(x => x['排序'])) + 1, '啟用': true }]);
        const d = S.drill.at(-1);
        return write('類別', rows => rows.map(x => mine(x) ? { ...x, ...look, '啟用': next === on ? x['啟用'] : next } : x), { rename: name !== big ? { from: { '類型': kind, '大類': big }, to: { '大類': name } } : null, ok: () => { d.big = d.title = name; } });
      },
      remove: () => write('類別', rows => rows.filter(x => !mine(x)), { done: '已刪除', ok: () => S.drill.pop() }),
    });
  }
  function editSub(big, old) {
    if (old && kind === '支出' && big === C.ADVANCE && C.ADVANCE_SUBS.includes(old['子類'])) return toast(`「${old['子類']}」用於計算，不能修改`);
    open(old ? '修改子類' : '新增子類', `${field('名稱', 'name', old?.['子類'] || '', 'maxlength="50"')}${old ? select('狀態', 'on', ONOFF, old['啟用'] ? '1' : '') : ''}${save}${old ? remove : ''}`, {
      save: () => {
        const name = val('name');
        if (!name) return say('請填名稱');
        if (name !== old?.['子類'] && subsOf(big).some(x => x['子類'] === name)) return say('已經有這個子類');
        if (old) return write('類別', rows => rows.map(x => same(x, old) ? { ...x, '子類': name, '啟用': !!val('on') } : x), { rename: name !== old['子類'] ? { from: { '類型': kind, '大類': big, '子類': old['子類'] }, to: { '大類': big, '子類': name } } : null });
        const last = cats().filter(x => x['類型'] === kind && x['大類'] === big).at(-1), row = { ...last, '子類': name, '啟用': true };
        const order = cats(); order.splice(order.findIndex(x => same(x, last)) + 1, 0, row);
        return write('類別', rows => renumber(order)([...rows, row]));
      },
      // 刪掉唯一的子類時留下沒有子類的大類，不然整個大類會跟著消失
      remove: () => write('類別', rows => rows.some(x => x['類型'] === kind && x['大類'] === big && !same(x, old)) ? rows.filter(x => !same(x, old)) : rows.map(x => same(x, old) ? { ...x, '子類': '' } : x), { done: '已刪除' }),
    });
  }

  /* ---------- 固定收支 ---------- */
  const rules = () => S.meta['固定收支'] || [];
  const made = r => [...S.known].filter(id => id.startsWith(r.id.slice(0, 24))).length;
  const when = r => r['週期'] === '每月' ? `每月 ${r['日期']} 日` : `每年 ${r['日期'].replace('-', '/')}`;
  const rulesPage = () => list(rules().map((r, i) => `<button class="row ${r['啟用'] ? '' : 'off'}" data-a="rule" data-v="${i}">${badge(cats().find(c => c['大類'] === r['大類']))}<span class="mid"><span>${esc(r['名稱'])}</span>
    <span class="mute small">${esc([when(r), r['類型'] === '收入' ? '收入' : r['帳本'], r['模式'], r['啟用'] ? '' : '停用'].filter(Boolean).join('・'))}</span></span><span class="amt num ${r['類型'] === '收入' ? 'in' : ''}">${money(r['金額'])}</span></button>`).join(''))
    + '<p class="mute small" style="padding:8px 4px">修改只影響之後產生的交易，已經入帳的不會變。</p>';
  let draft = null, before = null;
  function editRule(old) {
    before = old;
    draft = old ? { ...old } : { id: C.uuid(), '名稱': '', '類型': '支出', '金額': '', '帳本': '私帳', '付款人': '我', '大類': '', '子類': '', '付款方式': pays().find(p => p['啟用'])?.['名稱'] || '', '我的比例': 0.5, '週期': '每月', '日期': String(+C.today().slice(8)), '開始日': C.today(), '結束日': '', '總期數': 0, '模式': '自動入帳', '啟用': true };
    paintRule();
  }
  /** 把畫面上的內容收回 draft。 */
  function collect() {
    const d = draft, get = (id, k, f = x => x) => { if ($('#m-' + id)) d[k] = f(val(id)); };
    get('name', '名稱'); get('type', '類型'); get('amount', '金額'); get('book', '帳本'); get('payer', '付款人'); get('pay', '付款方式');
    get('big', '大類'); get('sub', '子類');
    get('ratio', '我的比例', x => number(x) / 100); get('cycle', '週期');
    if ($('#m-month')) d['日期'] = `${val('month')}-${val('day').padStart(2, '0')}`; else get('day', '日期');
    get('from', '開始日'); get('to', '結束日'); get('count', '總期數', x => number(x || '0')); get('mode', '模式'); get('on', '啟用', Boolean);
  }
  function paintRule() {
    const d = draft, inc = d['類型'] === '收入', shared = !inc && d['帳本'] === '公帳', yearly = d['週期'] === '每年';
    const top = $('.sheet')?.scrollTop || 0, two = n => String(n).padStart(2, '0');
    const usable = cats().filter(c => c['類型'] === d['類型'] && (c['啟用'] || c['大類'] === d['大類'] && c['子類'] === d['子類']));
    const bigNames = [...new Set(usable.map(c => c['大類']))], subs = usable.filter(c => c['大類'] === d['大類'] && c['子類']).map(c => c['子類']);
    const range = (a, b, f) => Array.from({ length: b - a + 1 }, (_, i) => f(a + i));
    if (yearly && !d['日期'].includes('-')) d['日期'] = `${d['開始日'].slice(5, 7)}-${two(d['日期'])}`;
    if (!yearly && d['日期'].includes('-')) d['日期'] = String(+d['日期'].slice(3));
    open(before ? '修改固定收支' : '新增固定收支', `${field('名稱', 'name', d['名稱'], 'maxlength="100"')}
      <div class="two">${select('類型', 'type', ['支出', '收入'], d['類型'], 'data-rule')}${field('金額（台幣）', 'amount', d['金額'], 'inputmode="numeric"')}</div>
      <div class="${subs.length ? 'two' : ''}"><label class="field"><span>大類</span><select id="m-big" data-rule>${options(bigNames, d['大類'], '請選擇')}</select></label>
      ${subs.length ? `<label class="field"><span>子類</span><select id="m-sub">${options(subs, d['子類'], '請選擇')}</select></label>` : ''}</div>
      ${inc ? '' : `<div class="two">${select('帳本', 'book', ['私帳', '公帳'], d['帳本'], 'data-rule')}${shared ? select('付款人', 'payer', ['我', partner()], d['付款人'], 'data-rule') : ''}</div>`}
      <div class="two"><label class="field"><span>${inc ? '入帳方式' : '付款方式'}</span><select id="m-pay">${options([...new Set([...pays().filter(p => p['啟用']).map(p => p['名稱']), d['付款方式']].filter(Boolean))], d['付款方式'], '不記付款方式')}</select></label>
      ${shared ? field('我的分攤（%）', 'ratio', +(d['我的比例'] * 100).toFixed(4), 'inputmode="decimal"') : ''}</div>
      <div class="${yearly ? 'three' : 'two'}">${select('週期', 'cycle', ['每月', '每年'], d['週期'], 'data-rule')}${yearly ? select('月', 'month', range(1, 12, n => [two(n), n + ' 月']), d['日期'].slice(0, 2)) : ''}
      ${select('日', 'day', range(1, 31, n => [String(n), n + ' 日']), String(+(yearly ? d['日期'].slice(3) : d['日期'])))}</div><p class="mute small" style="margin-top:4px">遇到較短的月份，會改用當月最後一天。</p>
      <div class="two">${field('開始日', 'from', d['開始日'], 'type="date"')}${field('結束日（可空白）', 'to', d['結束日'], 'type="date"')}</div>
      <div class="two">${field('總期數（可空白）', 'count', d['總期數'] || '', 'inputmode="numeric"')}${select('模式', 'mode', ['自動入帳', '到期確認'], d['模式'])}</div>
      ${before ? select('狀態', 'on', ONOFF, d['啟用'] ? '1' : '') : ''}${save}${before ? remove : ''}`, { save: saveRule, ask: askRule, remove: removeRule });
    $('.sheet').scrollTop = top;
  }
  const askRule = () => ['刪除固定收支？', `「${before['名稱']}」之後不會再產生${made(before) ? '。已經入帳的交易會保留' : ''}。刪除後不能復原。`];
  function removeRule() {
    const id = before.id;
    return write('固定收支', rows => rows.filter(x => x.id !== id), { done: '已刪除' });
  }
  async function saveRule() {
    collect();
    const d = { ...draft, '金額': number(draft['金額']) };
    if (!d['名稱']) return say('請填名稱');
    if (!d['金額'] || d['金額'] % 1) return say('請填整數金額');
    if (!d['大類']) return say('請選大類');
    if ($('#m-sub') && !d['子類'] && !(before && before['大類'] === d['大類'] && !before['子類'])) return say('請選子類');
    if (d['類型'] === '支出' && d['大類'] === C.ADVANCE && d['帳本'] === '公帳') return say('代墊固定記私帳');
    if (!d['開始日']) return say('請選開始日');
    if (d['結束日'] && d['結束日'] < d['開始日']) return say('結束日不能早於開始日');
    if (!(d['總期數'] >= 0) || d['總期數'] % 1) return say('總期數要是整數');
    if (d['類型'] === '收入') d['帳本'] = '私帳';
    if (d['帳本'] === '私帳') { d['付款人'] = '我'; d['我的比例'] = 1; }
    if (!(d['我的比例'] >= 0 && d['我的比例'] <= 1)) return say('分攤要在 0 到 100 之間');
    if (d['週期'] === '每年' && ['02-30', '02-31', '04-31', '06-31', '09-31', '11-31'].includes(d['日期'])) return say('沒有這個日期');
    if (before && !before['啟用'] && d['啟用'] && d['開始日'] < C.today()) {
      // 停用期間的不補：從今天重新開始，期數扣掉已經產生的
      const n = made(before);
      if (d['總期數']) { d['總期數'] -= n; if (d['總期數'] < 1) return say('總期數已經用完，請先增加總期數'); }
      d['開始日'] = C.today();
      if (d['結束日'] && d['結束日'] < d['開始日']) return say('結束日已經過了，請先修改');
    }
    const n = d['啟用'] ? C.periods(d, C.today()).filter(p => !S.known.has(C.fixedId(d, p.period))).length : 0;
    if (n && !await confirmBox(d['模式'] === '自動入帳' ? `現在會入帳 ${n} 筆` : `會有 ${n} 筆待確認`, `從開始日到今天，有 ${n} 期已經到期。`, '繼續', '')) return;
    const row = Object.fromEntries(['id', '名稱', '類型', '金額', '帳本', '付款人', '大類', '子類', '付款方式', '我的比例', '週期', '日期', '開始日', '結束日', '總期數', '模式', '啟用'].map(k => [k, d[k]]));
    return write('固定收支', rows => before ? rows.map(x => x.id === row.id ? row : x) : [...rows, row]);
  }
  document.addEventListener('change', e => { if (e.target.matches('[data-rule]')) { collect(); if (e.target.id === 'm-payer') draft['付款方式'] = draft['付款人'] === '我' ? pays().find(p => p['啟用'])?.['名稱'] || '' : ''; if (e.target.id === 'm-type') draft['大類'] = draft['子類'] = ''; if (e.target.id === 'm-big') draft['子類'] = ''; if (e.target.id === 'm-book' && draft['我的比例'] === 1) draft['我的比例'] = 0.5; paintRule(); } });

  /* ---------- 信用卡核對與匯出 ---------- */
  const rec = { pay: '', from: C.today().slice(0, 8) + '01', to: C.today(), day: C.today() };
  const reconList = () => S.tx.filter(t => t['類型'] === '支出' && t['付款人'] === '我' && t['付款方式'] === rec.pay && t['日期'] >= rec.from && t['日期'] <= rec.to).sort(newest);
  function reconPage() {
    const now = C.today();
    if (rec.day !== now) { // app 開著過夜：沒改過的日期跟著換
      if (rec.to === rec.day) { rec.to = now; if (rec.from === rec.day.slice(0, 8) + '01') rec.from = now.slice(0, 8) + '01'; }
      rec.day = now;
    }
    const names = pays().map(p => p['名稱']);
    if (!names.includes(rec.pay)) rec.pay = names[0];
    return `<label class="field"><span>付款方式</span><select data-recon="pay">${options(names, rec.pay)}</select></label>
      <div class="two"><label class="field"><span>開始日期</span><input type="date" data-recon="from" value="${rec.from}"></label><label class="field"><span>結束日期</span><input type="date" data-recon="to" value="${rec.to}"></label></div><div id="recon">${reconResult()}</div>`;
  }
  function reconResult() {
    const all = reconList(), sum = k => all.reduce((s, t) => s + t[k], 0);
    return `<div class="totals" style="margin:14px 0 6px"><div><span class="mute small">總額</span><b class="num">${money(sum('總額'))}</b></div><div><span class="mute small">消費</span><b class="num">${money(sum('台幣金額'))}</b></div><div><span class="mute small">手續費</span><b class="num">${money(sum('海外手續費'))}</b></div></div>
      <p class="mute small" style="padding:0 4px 10px">共 ${all.length} 筆。只列你付款的支出，依付款日期。帳單的入帳日可能晚幾天。</p>${all.length ? rowsView(all, { date: true }) : '<div class="empty"><p>這段期間沒有紀錄</p></div>'}`;
  }
  document.addEventListener('change', e => { const k = e.target.dataset?.recon; if (k && e.target.value) { rec[k] = e.target.value; $('#recon').innerHTML = reconResult(); } });
  /* ---------- 帳單對帳：帳單有、帳上沒有的項目 ---------- */
  const bill = { data: null, error: '', busy: false, showSkipped: false, failed: false };
  const billRepaint = () => { if (S.drill.at(-1)?.bills && !S.form) paintDrill(); };
  // 「不用記」先改畫面並存在手機（billMarks：帳單項目 → 變更），再到背景一起送出；送不出去會保留並重試
  let marks = null, billTimer, billLine = Promise.resolve();
  const loadMarks = async () => { marks ||= new Map(await DB.get('billMarks') || []); };
  const withMarks = d => {
    if (!d?.skipped) return d;
    const set = new Set(d.skipped);
    for (const [k, m] of marks) if (k.startsWith(d.month)) m['不用記'] ? set.add(k) : set.delete(k);
    return { ...d, skipped: [...set] };
  };
  /** 一次只送一個請求。後端確認後才從手機移除；送出後又改過的會保留。 */
  const sendBills = month => billLine = billLine.catch(() => {}).then(async () => {
    const sent = [...marks.values()], out = await pullBills(month, sent);
    if (!out.off) {
      for (const m of sent) if (marks.get(m['帳單項目']) === m) marks.delete(m['帳單項目']);
      await DB.set('billMarks', [...marks]);
    }
    bill.failed = false;
    return out;
  });
  async function flushMarks() {
    if (!marks.size) return;
    const was = bill.failed;
    try { await sendBills(bill.data?.month || ''); } catch { bill.failed = true; clearTimeout(billTimer); billTimer = setTimeout(flushMarks, 30000); }
    if (was !== bill.failed) billRepaint();
  }
  async function loadBills(month) {
    if (bill.busy) return;
    bill.busy = true; bill.error = ''; billRepaint();
    try { await loadMarks(); const out = await sendBills(month); bill.data = withMarks(out); } catch (e) { bill.error = ERRORS[e.message] || e.detail || e.message; }
    bill.busy = false; billRepaint();
  }
  let hits = {}; // 帳和帳單都沒變就不用重新比對
  const billHits = rows => (hits.rows === rows && hits.tx === S.tx ? hits : hits = { rows, tx: S.tx, map: C.matchBills(rows, S.tx) }).map;
  const billMonth = m => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`;
  function billsPage() {
    const d = bill.data;
    const error = bill.error ? `<p class="bad" style="padding:8px 4px">${esc(bill.error)}</p><button class="btn alt" data-a="billretry">再試一次</button>` : '';
    if (!d) return error || '<div class="empty"><p>讀取帳單中⋯</p></div>';
    if (d.off) return '<div class="empty"><p>還沒有連接刷卡明細。</p><p class="small">請到 Apps Script 執行 setup。</p></div>';
    if (!d.months.length) return '<div class="empty"><p>刷卡明細裡沒有帳單</p></div>';
    const skipped = new Set(d.skipped), hit = billHits(d.rows);
    const none = d.rows.filter(r => !hit.has(r.key) && !skipped.has(r.key)).sort((a, b) => a.date < b.date ? 1 : -1), bank = none.filter(C.isBankItem);
    bill.left = none.filter(r => !C.isBankItem(r));
    bill.gone = d.rows.filter(r => skipped.has(r.key));
    const off = bill.busy ? 'disabled' : '', matched = d.rows.filter(r => hit.has(r.key) && !skipped.has(r.key)).length;
    const line = r => `<div class="line"><span>${esc(r.name.normalize('NFKC'))}<br><span class="mute small">${esc([r.date.replaceAll('-', '/'), r.card.startsWith(r.bank) ? r.card : [r.bank, r.card].filter(Boolean).join(' ')].join('・'))}</span></span><b class="num">${money(r.amount)}</b></div>`;
    return `<label class="field"><span>帳單月份</span><select id="bill-month" ${off}>${options(d.months.map(m => [m, billMonth(m)]), d.month)}</select></label>${error}
      <div class="totals" id="bill-sum" style="margin:14px 0 6px"><div><span class="mute small">帳上沒有</span><b class="num">${bill.left.length}</b></div><div><span class="mute small">對得到</span><b class="num">${matched}</b></div><div><span class="mute small">不用記</span><b class="num">${bill.gone.length}</b></div></div>
      <p class="mute small" style="padding:0 4px 10px">用金額和相近日期比對。幾筆合併記成一筆、分期，或金額記得不一樣時，也會列在這裡。</p>
      ${bill.failed && marks.size ? `<p class="bad small" id="bill-wait" style="padding:0 4px 10px">有 ${marks.size} 筆「不用記」還沒存到雲端，會自動重試。</p>` : ''}
      ${d.broken ? `<p class="bad small" style="padding:0 4px 10px">刷卡明細有 ${d.broken} 列的日期或金額看不懂，沒有列入。</p>` : ''}
      ${bill.left.length ? `<div class="card" id="bill-left">${bill.left.map((r, i) => `<div class="due-row">${line(r)}<div class="two"><button class="btn alt" style="margin:0" data-a="billskip" data-v="${i}">不用記</button><button class="btn" style="margin:0" data-a="billadd" data-v="${i}">補記</button></div></div>`).join('')}</div>` : '<div class="empty"><p>這一期都對得到</p></div>'}
      ${bank.length ? `<details class="card" id="bill-bank"><summary style="min-height:44px;display:flex;align-items:center;cursor:pointer">海外服務費與刷卡回饋 ${bank.length} 筆，合計 ${money(bank.reduce((s, r) => s + r.amount, 0))}（點開查看）</summary>${bank.map(line).join('')}</details>` : ''}
      ${bill.gone.length ? `<button class="btn alt" data-a="billshow">${bill.showSkipped ? '收起' : '查看'}不用記的 ${bill.gone.length} 筆</button>` : ''}
      ${bill.showSkipped && bill.gone.length ? `<div class="card" id="bill-gone">${bill.gone.map((r, i) => `<div class="due-row">${line(r)}<button class="btn alt" style="margin:0" data-a="billback" data-v="${i}">恢復</button></div>`).join('')}</div>` : ''}`;
  }
  async function billMark(r, on) {
    marks.set(r.key, { '帳單項目': r.key, '不用記': on, '更新時間': C.stamp() });
    bill.data = withMarks(bill.data); billRepaint();
    await DB.set('billMarks', [...marks]);
    clearTimeout(billTimer); billTimer = setTimeout(flushMarks, 1500); // 連續按時合併成一次
  }
  document.addEventListener('change', e => { if (e.target.id === 'bill-month') loadBills(e.target.value); });
  const COLS = ['id', '日期', '類型', '帳本', '付款人', '大類', '子類', '旅程', '名稱', '幣別', '原幣金額', '匯率', '台幣金額', '海外手續費', '總額', '我的比例', '付款方式', '結算月份', '固定規則 id', '備註', '建立時間', '更新時間'];
  function exportCsv() {
    const all = [...S.tx].sort(newest).reverse();
    if (!all.length) return toast('沒有資料可以匯出');
    const file = new File([C.csv(COLS, all)], `記帳_${C.today()}.csv`, { type: 'text/csv' });
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`已匯出 ${all.length} 筆`);
  }

  const top = () => S.drill.at(-1);
  const step = v => v.split(',').map(Number);
  const act = {
    msave: () => current.save(),
    mdelete: async () => { if (await confirmBox(...(current.ask?.() || ['確定刪除？', '只有沒被用過的項目才能刪除；用過的請改成停用。']), '刪除')) await current.remove(); },
    trips: () => openDrill({ title: '旅程', view: tripsPage, button: ['tripnew', '新增'] }),
    trip: v => act.tripopen(tripList()[v]['名稱']),
    tripopen: name => { const d = { title: name, trip: name, view: () => tripPage(d.trip), button: ['tripedit', '修改'] }; openDrill(d); },
    trippart: v => { const name = top().trip; openDrill({ title: v, label: v === C.ADVANCE ? '未收回' : '', pick: () => S.tx.filter(t => t['旅程'] === name && t['類型'] === '支出' && partOf(t) === v) }); },
    tripnew: () => editTrip(null),
    tripedit: () => editTrip(trips().find(t => t['名稱'] === top().trip)),
    pays: () => openDrill({ title: '付款方式', view: paysPage, button: ['paynew', '新增'] }),
    pay: v => editPay(pays()[v]),
    paynew: () => editPay(null),
    paymove: v => { const [i, d] = step(v), a = move(pays(), i, d); reorder('付款方式', rows => rows.map(r => ({ ...r, '排序': a.findIndex(x => x['名稱'] === r['名稱']) + 1 }))); },
    flushorder: () => flushOrder(),
    caps: () => openDrill({ title: '信用卡回饋上限', view: capsPage, button: ['capnew', '新增'] }),
    cap: v => { const name = caps()[v]['名稱'], d = { title: name, cap: name, view: () => capPage(d.cap), button: ['capedit', '修改'] }; openDrill(d); },
    capnew: () => editCap(null),
    capedit: () => editCap(caps().find(c => c['名稱'] === top().cap)),
    capunskip: v => { skipDraft.splice(Number(v), 1); $('#cap-skips').innerHTML = skipView(); },
    cats: () => openDrill({ title: '類別', view: catsPage, button: ['bignew', '新增'] }),
    catkind: v => { kind = v; paintDrill(); },
    cat: v => { const big = bigs()[v]['大類'], d = { title: big, big, view: () => catPage(d.big) }; openDrill(d); },
    catmove: v => { const [i, d] = step(v), other = cats().filter(c => c['類型'] !== kind); reorder('類別', renumber([...move(bigs(), i, d).flatMap(b => b.subs), ...other])); },
    bignew: () => editBig(''),
    advancenew: () => write('類別', rows => {
      const old = rows.find(x => x['類型'] === '支出' && x['大類'] === C.ADVANCE), last = Math.max(0, ...rows.map(x => x['排序']));
      return [...rows, ...lackAdvance().map((s, i) => ({ ...(old || { '圖示': 'wallet', '顏色': '#5a6f85' }), '大類': C.ADVANCE, '子類': s, '類型': '支出', '排序': last + 1 + i, '啟用': true }))];
    }, { done: '已新增「代墊」' }),
    bigedit: () => editBig(top().big),
    subcat: v => editSub(top().big, subsOf(top().big)[v]),
    subnew: () => editSub(top().big, null),
    submove: v => { const [i, d] = step(v), subs = subsOf(top().big), a = cats(), x = a.findIndex(c => same(c, subs[i])), y = a.findIndex(c => same(c, subs[i + d])); [a[x], a[y]] = [a[y], a[x]]; reorder('類別', renumber(a)); },
    rules: () => openDrill({ title: '固定收支', view: rulesPage, button: ['rulenew', '新增'] }),
    rule: v => editRule(rules()[v]),
    rulenew: () => editRule(null),
    recon: () => openDrill({ title: '信用卡核對', view: reconPage }),
    bills: () => { openDrill({ title: '帳單對帳', bills: true, view: billsPage }); loadBills(bill.data?.month || ''); },
    billretry: () => loadBills(bill.data?.month || ''),
    billshow: () => { bill.showSkipped = !bill.showSkipped; paintDrill(); },
    billskip: v => billMark(bill.left[v], true),
    billback: v => billMark(bill.gone[v], false),
    billadd: v => {
      const r = bill.left[v];
      openDraft(C.complete({
        id: C.uuid(), '日期': r.date, '類型': '支出', '帳本': '私帳', '付款人': '我', '大類': '', '子類': '', '旅程': '', '名稱': r.name.normalize('NFKC').slice(0, 200), '幣別': 'TWD', '原幣金額': r.amount, '匯率': 1,
        '海外手續費': 0, '我的比例': 0.5, '付款方式': C.billPay(r, pays()), '結算月份': '', '固定規則 id': '', '備註': '', '建立時間': '', '更新時間': '', '已刪除': false,
      }), true);
    },
    export: exportCsv,
  };
  return act;
}
