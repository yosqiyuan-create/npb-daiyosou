/* NPB大予想 by Urushihara
 * バージョンを上げる時は、ここ・sw.js の VERSION・version.json の3か所を同じ値にする */
'use strict';
const APP_VERSION = '1.0.0';
const APP_NAME = 'NPB大予想';
const STATE_KEY = 'npbdaiyosou.state';
const SETTINGS_KEY = 'npbdaiyosou.settings';
const FEED_FORMAT = 'npb-daiyosou-feed';
const PLAYERS_FORMAT = 'npb-daiyosou-players';
const BACKUP_FORMAT = 'npb-daiyosou-backup';
const TEAMS = ['阪神', '巨人', 'DeNA', '広島', 'ヤクルト', '中日', 'ソフトバンク', '日本ハム', 'オリックス', '楽天', '西武', 'ロッテ'];
const FAV = '阪神';
const ROLES = ['野手', '先発', '中継ぎ', '抑え'];
const BAT_FIELDS = [['g', '試合'], ['pa', '打席'], ['avg', '打率'], ['hr', '本塁打'], ['rbi', '打点'], ['obp', '出塁率'], ['sb', '盗塁']];
const PIT_FIELDS = [['g', '登板'], ['ip', '投球回'], ['era', '防御率'], ['w', '勝利'], ['l', '敗戦'], ['sv', 'セーブ'], ['hld', 'ホールド'], ['so', '奪三振']];
const MU_FIELDS = [['pa', '打席'], ['ab', '打数'], ['h', '安打'], ['hr', '本塁打'], ['bb', '四死球'], ['so', '三振']];
const M = window.NPBModel;

/* ---------- エラー表示（全文・コピー可） ---------- */
let lastErrorText = '';
function errToText(err) {
  if (err == null) return String(err);
  if (typeof err === 'string') return err;
  let t = '';
  if (err.name || err.message) t += (err.name || 'Error') + ': ' + (err.message || '') + '\n';
  if (err.detail) t += '\n--- 詳細 ---\n' + err.detail + '\n';
  if (err.stack) t += '\n--- スタック ---\n' + err.stack + '\n';
  if (!t) { try { t = JSON.stringify(err, null, 2); } catch (_) { t = String(err); } }
  return t;
}
function showError(err, context) {
  const stamp = new Date().toLocaleString('ja-JP');
  const text = '[' + stamp + '] ' + APP_NAME + ' v' + APP_VERSION + (context ? '\n場所: ' + context : '') + '\n' + errToText(err)
    + '\n--- 環境 ---\n' + navigator.userAgent;
  lastErrorText = text;
  document.getElementById('errorText').textContent = text;
  const cb = document.getElementById('errCopy'); if (cb) cb.textContent = 'コピー';
  document.getElementById('errorPanel').classList.remove('hidden');
  try { console.error(text); } catch (_) {}
}
window.addEventListener('error', (e) => showError(e.error || (e.message + ' (' + e.filename + ':' + e.lineno + ':' + e.colno + ')'), '画面の処理'));
window.addEventListener('unhandledrejection', (e) => showError(e.reason, '非同期処理'));
function makeError(message, detail) { const e = new Error(message); if (detail) e.detail = detail; return e; }

/* ---------- 小道具 ---------- */
const $ = (s, el = document) => el.querySelector(s);
function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function pad(n) { return String(n).padStart(2, '0'); }
function todayJst() { const d = new Date(Date.now() + 9 * 3600e3); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
function toNum(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).normalize('NFKC').replace(/[,，\s]/g, '');
  if (s === '' || !/^-?\d*(\.\d+)?$/.test(s) || s === '-' || s === '.') return null;
  return Number(s);
}
function rate3(x) { if (x == null || isNaN(x)) return '—'; const s = x.toFixed(3); return s.startsWith('0') ? s.slice(1) : s; }
function f2(x) { return x == null || isNaN(x) ? '—' : x.toFixed(2); }
function f1(x) { return x == null || isNaN(x) ? '—' : x.toFixed(1); }
function sgn(x) { if (x == null || isNaN(x)) return '—'; const v = Math.round(x * 100) / 100; return (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(2); }
function ipText(x) { if (!x) return '0'; const w = Math.floor(x + 1e-6); const r = Math.round((x - w) * 3); return r ? w + ' ' + r + '/3' : String(w); }
function mdw(date) { const d = new Date(date + 'T00:00:00Z'); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '（' + '日月火水木金土'[d.getUTCDay()] + '）'; }
function copyText(text) {
  let ok = false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.fontSize = '16px';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    ok = document.execCommand('copy'); document.body.removeChild(ta);
  } catch (_) { ok = false; }
  if (!ok && navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true);
  return Promise.resolve(ok);
}

/* ---------- 保存 ---------- */
// state.players[] / state.matchups[] / state.games{gameId: 最新の試合情報} / state.preds{gameId: 予想} / state.applied{gameId:true}
let state = { players: [], matchups: [], games: {}, preds: {}, applied: {}, feedAt: null, feedSample: false, lastRun: null };
let settings = { feedUrl: 'data/feed.json' };
let stadiums = [];
function loadState() {
  try {
    const s = localStorage.getItem(STATE_KEY); if (s) state = Object.assign(state, JSON.parse(s));
    const t = localStorage.getItem(SETTINGS_KEY); if (t) settings = Object.assign(settings, JSON.parse(t));
  } catch (e) { showError(e, '保存データの読み込み（localStorage）'); }
}
function saveState() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); return true; }
  catch (e) { showError(e, '保存（localStorage）'); return false; }
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { showError(e, '設定の保存'); } }

/* ---------- 取り込み（フィード） ---------- */
async function fetchJson(url, what) {
  let res;
  try { res = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' }); }
  catch (e) { throw makeError(what + ' を取得できませんでした（通信）: ' + url, errToText(e)); }
  const text = await res.text();
  if (!res.ok) throw makeError(what + ' を取得できませんでした（HTTP ' + res.status + '）: ' + url, text.slice(0, 3000));
  try { return JSON.parse(text); } catch (e) { throw makeError(what + ' が壊れています: ' + e.message, text.slice(0, 3000)); }
}
async function loadStadiums() {
  try { stadiums = (await fetchJson('data/stadiums.json', '球場データ')).stadiums || []; }
  catch (e) { showError(e, '球場データの読み込み'); }
}
async function refreshFeed() {
  const feed = await fetchJson(settings.feedUrl || 'data/feed.json', '取り込みデータ（feed.json）');
  return ingestFeed(feed);
}
function ingestFeed(feed) {
  if (!feed || feed.formatName !== FEED_FORMAT) throw makeError('取り込みデータの形が違います（formatName: ' + (feed && feed.formatName) + '）');
  // サンプルと本番が入れ替わったら、試合・予想・戦績を消す（選手は残す）
  if (!!feed.sample !== !!state.feedSample && Object.keys(state.games).length) { state.games = {}; state.preds = {}; state.applied = {}; }
  state.feedSample = !!feed.sample;
  const days = Object.keys(feed.days || {}).sort();
  const summary = { games: 0, finished: 0, applied: 0, unknown: [] };
  for (const d of days) {
    for (const g of (feed.days[d].games || [])) {
      summary.games++;
      state.games[g.id] = g;
      processGame(g, summary);
    }
  }
  state.feedAt = feed.generatedAt || null;
  state.lastRun = feed.lastRun || null;
  saveState();
  if (feed.lastRun && feed.lastRun.errors && feed.lastRun.errors.length && settings.seenRunAt !== feed.lastRun.at) {
    settings.seenRunAt = feed.lastRun.at; saveSettings();
    showError(makeError('取り込み役でエラーがありました（' + feed.lastRun.errors.length + '件）', feed.lastRun.errors.join('\n\n')), '取り込み役（常駐マシン）');
  }
  return summary;
}
// 1試合：試合前なら予想を作り直す。終わっていれば（まだなら）予想を固定し、結果を記録し、能力へ反映する。
function processGame(g, summary) {
  const done = g.status === 'final' && g.scoreHome != null && g.scoreAway != null;
  const old = state.preds[g.id];
  if (g.status === 'canceled') { if (old) old.canceled = true; return; }
  const started = done || g.status === 'live';
  if (!old || !old.locked) {
    // 試合が始まったら、試合前に出した最終予想をそのまま固定する（無ければ今ある情報で作って固定）
    if (!(started && old && old.phase === 'final')) state.preds[g.id] = slimPred(M.predictGame(g, state.players, state.matchups, stadiums), g, old);
    if (started) { state.preds[g.id].locked = true; if (!old) state.preds[g.id].late = true; }
  }
  if (done) {
    summary.finished++;
    state.preds[g.id].result = { scoreHome: g.scoreHome, scoreAway: g.scoreAway };
    if (!state.applied[g.id] && g.box && g.kind !== 'オープン戦' && g.kind !== '練習試合') {
      const r = M.applyBox(state.players, g);
      state.applied[g.id] = true;
      summary.applied += r.applied; summary.unknown.push(...r.unknown);
    }
  }
}
function slimPred(p, g, old) {
  return {
    gameId: g.id, date: g.date, home: g.home, away: g.away, kind: g.kind, phase: p.phase,
    scoreHome: p.scoreHome, scoreAway: p.scoreAway, expHome: p.expHome, expAway: p.expAway, winner: p.winner, pHome: p.pHome,
    madeAt: new Date().toISOString(), provisional: p.phase === 'provisional' ? { scoreHome: p.scoreHome, scoreAway: p.scoreAway } : (old && old.provisional) || null
  };
}
// 選手や能力を直したら、まだ始まっていない試合の予想を作り直す
function repredictOpen() {
  for (const id of Object.keys(state.games)) {
    const g = state.games[id];
    if (state.preds[id] && state.preds[id].locked) continue;
    if (g.status === 'canceled') continue;
    state.preds[id] = slimPred(M.predictGame(g, state.players, state.matchups, stadiums), g, state.preds[id]);
  }
  saveState();
}

/* ---------- 画面 ---------- */
let tab = 'today';
const ui = { team: FAV, recFilter: 'all', day: null };
function setTab(t) {
  tab = t;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  render(); window.scrollTo(0, 0);
}
function render() {
  const v = $('#view');
  try {
    if (tab === 'today') v.innerHTML = todayHtml();
    else if (tab === 'players') v.innerHTML = playersHtml();
    else if (tab === 'record') v.innerHTML = recordHtml();
    else v.innerHTML = settingsHtml();
  } catch (e) { v.innerHTML = ''; showError(e, '画面の表示（' + tab + '）'); }
}

/* --- 今日の予想 --- */
function gameDays() {
  const ds = {};
  for (const g of Object.values(state.games)) (ds[g.date] = ds[g.date] || []).push(g);
  return ds;
}
function pickDay(ds) {
  const dates = Object.keys(ds).sort();
  if (!dates.length) return null;
  if (ui.day && ds[ui.day]) return ui.day;
  const t = todayJst();
  if (ds[t]) return t;
  const future = dates.filter((d) => d > t);
  return future.length ? future[0] : dates[dates.length - 1];
}
function predFor(g) {
  const p = state.preds[g.id];
  if (p) return p;
  return slimPred(M.predictGame(g, state.players, state.matchups, stadiums), g, null);
}
function phaseTag(g, p) {
  if (g.status === 'canceled') return '<span class="tag">中止</span>';
  if (g.status === 'final') return '<span class="tag done">試合終了</span>';
  if (g.status === 'live') return '<span class="tag live">試合中</span>';
  return p.phase === 'final' ? '<span class="tag final">最終</span>' : '<span class="tag prov">仮</span>';
}
function wxLine(g, p) {
  const st = stadiums.find((s) => s.key === g.stadium);
  const bits = [h(st ? st.name : (g.stadiumText || '球場?'))];
  if (g.time) bits.unshift(h(g.time));
  if (st && st.dome) bits.push('ドーム');
  else if (g.weather) {
    const w = g.weather;
    if (w.temp != null) bits.push(Math.round(w.temp) + '℃');
    if (w.windSpeed != null) bits.push(windText(w, st));
    if (w.precipProb != null) bits.push('☂' + w.precipProb + '%');
  }
  const rain = p && p.rain;
  let html = bits.join(' · ');
  const risk = rainRisk(g, st);
  if (risk) html += ' <span class="tag warn">中止の可能性 ' + risk + '</span>';
  return html;
}
function rainRisk(g, st) {
  if (!st || st.dome || !g.weather || g.status === 'final') return null;
  const mm = g.weather.precip, pp = g.weather.precipProb;
  if (mm != null && mm >= M.W.rainCancelMm) return '高';
  if (pp != null && pp >= 60) return '中';
  return null;
}
function windText(w, st) {
  const dirs = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  let t = '風' + dirs[Math.round(((w.windDir || 0) % 360) / 45) % 8] + ' ' + Math.round(w.windSpeed * 10) / 10 + 'm';
  if (st && !st.dome && w.windDir != null) {
    const to = (w.windDir + 180) % 360;
    const c = Math.cos((to - (st.cfBearing || 0)) * Math.PI / 180);
    if (w.windSpeed >= 1.5) t += c > 0.5 ? '（外へ）' : c < -0.5 ? '（内へ）' : '（横）';
  }
  return t;
}
function resultMark(g, p) {
  if (g.status !== 'final' || g.scoreHome == null) return '';
  const tie = g.scoreHome === g.scoreAway;
  const w = g.scoreHome > g.scoreAway ? 'home' : 'away';
  const exact = p.scoreHome === g.scoreHome && p.scoreAway === g.scoreAway;
  const mark = tie ? '<span class="tag">引分</span>' : (w === p.winner ? '<span class="hit">○</span>' : '<span class="miss">×</span>');
  return '<div class="actual">結果 ' + h(g.away) + ' ' + g.scoreAway + ' − ' + g.scoreHome + ' ' + h(g.home) + ' ' + mark + (exact ? ' <span class="tag exact">ぴったり</span>' : '') + '</div>';
}
function bigCard(g) {
  const p = predFor(g);
  const hw = p.winner === 'home', aw = !hw;
  const pct = Math.round((hw ? p.pHome : 1 - p.pHome) * 100);
  const st = g.starters || {};
  return '<div class="card game big clickable" data-act="game" data-id="' + h(g.id) + '">'
    + '<div class="row small muted">' + phaseTag(g, p) + (g.kind && g.kind !== '公式戦' ? ' <span class="tag">' + h(g.kind) + '</span>' : '') + '<span class="spacer"></span>' + wxLine(g, p) + '</div>'
    + '<div class="score-row">'
    + '<div class="tm ' + (aw ? 'win' : '') + '"><div class="tn">' + h(g.away) + '</div><div class="sp">' + h(st.away ? st.away.name : '—') + '</div></div>'
    + '<div class="sc"><span class="' + (aw ? 'win' : '') + '">' + p.scoreAway + '</span><span class="dash">−</span><span class="' + (hw ? 'win' : '') + '">' + p.scoreHome + '</span></div>'
    + '<div class="tm ' + (hw ? 'win' : '') + '"><div class="tn">' + h(g.home) + '</div><div class="sp">' + h(st.home ? st.home.name : '—') + '</div></div>'
    + '</div>'
    + '<div class="verdict-line">' + h(hw ? g.home : g.away) + ' の勝ち ' + pct + '%</div>'
    + resultMark(g, p)
    + '</div>';
}
function smallRow(g) {
  const p = predFor(g);
  const hw = p.winner === 'home';
  const st = g.starters || {};
  return '<div class="item clickable" data-act="game" data-id="' + h(g.id) + '">'
    + '<div class="mini">'
    + '<span class="t ' + (!hw ? 'win' : '') + '">' + h(g.away) + '</span>'
    + '<span class="s"><b class="' + (!hw ? 'win' : '') + '">' + p.scoreAway + '</b> − <b class="' + (hw ? 'win' : '') + '">' + p.scoreHome + '</b></span>'
    + '<span class="t r ' + (hw ? 'win' : '') + '">' + h(g.home) + '</span>'
    + '</div>'
    + '<div class="meta">' + phaseTag(g, p) + ' ' + h(st.away ? st.away.name : '—') + ' − ' + h(st.home ? st.home.name : '—') + ' · ' + wxLine(g, p) + '</div>'
    + resultMark(g, p)
    + '</div>';
}
function todayHtml() {
  const ds = gameDays();
  const day = pickDay(ds);
  let html = '';
  const dates = Object.keys(ds).sort();
  if (!day) return '<div class="empty">—</div>' + (state.players.length ? '' : '<div class="row center"><button class="btn ghost" data-tab-go="settings">設定</button></div>');
  const i = dates.indexOf(day);
  html += '<div class="daynav"><button class="btn small ghost" data-act="day" data-d="' + h(dates[i - 1] || '') + '"' + (i > 0 ? '' : ' disabled') + '>‹</button>'
    + '<h2>' + mdw(day) + (state.feedSample ? ' <span class="tag warn">サンプル</span>' : '') + '</h2>'
    + '<button class="btn small ghost" data-act="day" data-d="' + h(dates[i + 1] || '') + '"' + (i < dates.length - 1 ? '' : ' disabled') + '>›</button></div>';
  const games = ds[day].slice();
  const fav = games.filter((g) => g.home === FAV || g.away === FAV);
  const rest = games.filter((g) => !(g.home === FAV || g.away === FAV)).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  html += fav.map(bigCard).join('');
  if (rest.length) html += '<div class="card list">' + rest.map(smallRow).join('') + '</div>';
  if (state.feedAt) html += '<div class="small muted center">取り込み ' + h(new Date(state.feedAt).toLocaleString('ja-JP')) + '</div>';
  return html;
}
function gameDetailHtml(g) {
  const full = M.predictGame(g, state.players, state.matchups, stadiums);
  const p = predFor(g);
  const locked = p.locked;
  const side = (s, label) => {
    const x = full[s];
    const pr = x.parts;
    return '<div class="card"><h3 style="margin-top:0">' + h(label) + '　' + h(x.team) + '</h3>'
      + '<div class="kv"><span>期待得点</span><span class="v">' + f2(x.runs) + '</span>'
      + '<span>リーグ平均</span><span class="v">' + f2(pr.base) + '</span>'
      + '<span>攻撃力</span><span class="v">' + sgn(pr.offense) + '</span>'
      + '<span>相手の投手力</span><span class="v">' + sgn(pr.pitching) + '</span>'
      + '<span>相性</span><span class="v">' + sgn(pr.matchup) + (x.matchN ? ' <span class="small muted">(' + x.matchN + '人)</span>' : '') + '</span>'
      + '<span>球場</span><span class="v">' + sgn(pr.park) + '</span>'
      + '<span>天気</span><span class="v">' + sgn(pr.weather) + '</span>'
      + '<span>相手先発</span><span class="v">' + h(x.starter || '—') + (x.starterEra != null ? ' <span class="small muted">' + f2(x.starterEra) + '</span>' : '') + '</span>'
      + '<span>相手救援</span><span class="v">' + f2(x.penEra) + '</span></div>'
      + '<h3>' + h(x.lineupFrom) + '</h3><ol class="lineup">' + x.batters.map((b) => '<li class="' + (b.known ? '' : 'dim') + '">' + h(b.name) + ' <span class="small muted">' + (b.rating != null ? b.rating.toFixed(2) : '—') + '</span></li>').join('') + '</ol>'
      + (x.notes.length ? '<div class="small warnline">' + x.notes.map(h).join('<br>') + '</div>' : '')
      + '</div>';
  };
  let html = '<div class="small muted">' + wxLine(g, full) + '</div>';
  html += '<div class="kv big"><span>予想</span><span class="v">' + h(g.away) + ' ' + p.scoreAway + ' − ' + p.scoreHome + ' ' + h(g.home) + '</span>'
    + (p.provisional && p.phase === 'final' ? '<span>仮の予想</span><span class="v">' + p.provisional.scoreAway + ' − ' + p.provisional.scoreHome + '</span>' : '')
    + (g.status === 'final' ? '<span>結果</span><span class="v">' + g.scoreAway + ' − ' + g.scoreHome + '</span>' : '')
    + '</div>';
  if (locked) html += '<div class="small muted">予想は試合前の内容で固定（下の内訳は今の能力で計算）</div>';
  html += side('away', 'ビジター') + side('home', 'ホーム');
  html += '<div class="small muted">' + h(g.id) + (g.source && g.source !== 'sample' ? ' · <a href="' + h(g.source) + '" target="_blank" rel="noopener">スポーツナビ</a>' : '') + '</div>';
  return html;
}

/* --- 選手 --- */
function teamChips() {
  return '<div class="chips">' + TEAMS.map((t) => '<button class="chip ' + (ui.team === t ? 'on' : '') + '" data-act="team" data-t="' + h(t) + '">' + h(t) + '</button>').join('') + '</div>';
}
function playersHtml() {
  const list = state.players.filter((p) => p.team === ui.team);
  const bats = list.filter((p) => p.role === '野手').map((p) => ({ p, a: M.batterAbility(p) })).sort((x, y) => y.a.rating - x.a.rating);
  const pits = list.filter((p) => p.role !== '野手').map((p) => ({ p, a: M.pitcherAbility(p) })).sort((x, y) => ROLES.indexOf(x.p.role) - ROLES.indexOf(y.p.role) || x.a.era - y.a.era);
  let html = teamChips();
  html += '<div class="row end"><button class="btn small ghost" data-act="matchups">相性</button><button class="btn small" data-act="newPlayer">＋ 選手</button></div>';
  html += '<h3>野手 <span class="small muted">' + bats.length + '</span></h3>';
  html += '<div class="tablewrap"><table><thead><tr><th>選手</th><th class="num">能力</th><th class="num">打率</th><th class="num">出塁率</th><th class="num">本/打席</th><th class="num">今季</th></tr></thead><tbody>'
    + bats.map(({ p, a }) => {
      const s = M.batterStatsView(p);
      return '<tr class="clickable" data-act="editPlayer" data-id="' + h(p.id) + '"><td class="key">' + h(p.name) + (p.number ? ' <span class="small muted">#' + h(p.number) + '</span>' : '') + formMark(a.form) + '</td>'
        + '<td class="num">' + a.rating.toFixed(2) + '</td><td class="num">' + rate3(a.avg) + '</td><td class="num">' + rate3(a.obp) + '</td><td class="num">' + (a.hrRate * 100).toFixed(1) + '%</td>'
        + '<td class="num small">' + (s ? rate3(s.avg) + ' ' + s.hr + '本' : '—') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  html += '<h3>投手 <span class="small muted">' + pits.length + '</span></h3>';
  html += '<div class="tablewrap"><table><thead><tr><th>選手</th><th>区分</th><th class="num">能力</th><th class="num">防御率</th><th class="num">K/9</th><th class="num">今季</th></tr></thead><tbody>'
    + pits.map(({ p, a }) => {
      const s = M.pitcherStatsView(p);
      return '<tr class="clickable" data-act="editPlayer" data-id="' + h(p.id) + '"><td class="key">' + h(p.name) + (p.number ? ' <span class="small muted">#' + h(p.number) + '</span>' : '') + formMark(-a.form) + '</td><td>' + h(p.role) + '</td>'
        + '<td class="num">' + a.rating.toFixed(2) + '</td><td class="num">' + f2(a.era) + '</td><td class="num">' + f1(a.k9) + '</td>'
        + '<td class="num small">' + (s ? f2(s.era) + ' ' + s.g + '登' : '—') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  return html;
}
function formMark(f) { if (!f || Math.abs(f) < 0.01) return ''; return f > 0 ? ' <span class="up">↑</span>' : ' <span class="down">↓</span>'; }
function statInputs(prefix, fields, vals) {
  vals = vals || {};
  return '<div class="grid4">' + fields.map(([k, l]) => '<label class="f">' + h(l) + '<input inputmode="decimal" name="' + prefix + '.' + k + '" value="' + h(vals[k] != null ? vals[k] : '') + '"></label>').join('') + '</div>';
}
function playerForm(p) {
  const isNew = !p.id;
  const fields = p.role === '野手' ? BAT_FIELDS : PIT_FIELDS;
  const camp = p.camp || {};
  const s = p.role === '野手' ? M.batterStatsView(p) : M.pitcherStatsView(p);
  let seasonHtml = '—';
  if (s) seasonHtml = p.role === '野手'
    ? s.g + '試合 ' + s.pa + '打席 打率' + rate3(s.avg) + ' ' + s.hr + '本 ' + s.rbi + '打点 出塁率' + rate3(s.obp) + ' ' + s.sb + '盗塁'
    : s.g + '登板 ' + ipText(s.ip) + '回 防御率' + f2(s.era) + ' ' + s.w + '勝' + s.l + '敗 ' + s.sv + 'S ' + s.hld + 'H ' + s.so + '奪三振';
  const recent = (p.recent || []).slice().reverse().map((r) => p.role === '野手'
    ? h(r.date) + ' ' + r.ab + '-' + r.h + (r.hr ? ' ' + r.hr + '本' : '') + (r.rbi ? ' ' + r.rbi + '点' : '')
    : h(r.date) + ' ' + ipText(r.ip) + '回 ' + r.er + '自責 ' + r.so + 'K').join('<br>');
  return '<form id="playerForm" data-id="' + h(p.id || '') + '">'
    + '<div class="grid2"><label class="f">名前<input name="name" required value="' + h(p.name || '') + '"></label>'
    + '<label class="f">背番号<input name="number" inputmode="numeric" value="' + h(p.number || '') + '"></label>'
    + '<label class="f">球団<select name="team">' + TEAMS.map((t) => '<option' + (t === p.team ? ' selected' : '') + '>' + h(t) + '</option>').join('') + '</select></label>'
    + '<label class="f">区分<select name="role" data-act-change="role">' + ROLES.map((r) => '<option' + (r === p.role ? ' selected' : '') + '>' + h(r) + '</option>').join('') + '</select></label></div>'
    + '<h3>去年</h3>' + statInputs('last', fields, p.last)
    + '<h3>紅白戦</h3>' + statInputs('kouhaku', fields, camp.kouhaku)
    + '<h3>オープン戦</h3>' + statInputs('open', fields, camp.open)
    + '<h3>今季</h3><div class="small">' + seasonHtml + '</div>'
    + (recent ? '<h3>直近</h3><div class="small muted">' + recent + '</div>' : '')
    + '<label class="chk"><input type="checkbox" name="inactive"' + (p.inactive ? ' checked' : '') + '>一軍から外れている</label>'
    + '<div class="row end">' + (isNew ? '' : '<button type="button" class="btn danger small" data-act="deletePlayer" data-id="' + h(p.id) + '">削除</button><span class="spacer"></span>')
    + '<button type="submit" class="btn">保存</button></div></form>';
}
let pendingRole = null;
function openPlayerForm(p) {
  pendingRole = p;
  openModal(p.id ? p.name : '選手を追加', playerForm(p));
}
function readStats(fd, prefix, fields) {
  const o = {}; let any = false;
  for (const [k, l] of fields) {
    const raw = fd.get(prefix + '.' + k);
    if (raw == null || String(raw).trim() === '') continue;
    const v = toNum(raw);
    if (v == null) throw makeError(l + ' に数字を入れてください: ' + raw);
    o[k] = v; any = true;
  }
  return any ? o : null;
}
function submitPlayerForm(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const name = String(fd.get('name') || '').trim();
  if (!name) throw makeError('名前を入れてください');
  const team = fd.get('team'), role = fd.get('role');
  const dup = state.players.find((x) => x.id !== id && M.keyOf(x.team, x.name) === M.keyOf(team, name));
  if (dup) throw makeError('同じ球団に同じ名前の選手がいます: ' + team + ' ' + name);
  const fields = role === '野手' ? BAT_FIELDS : PIT_FIELDS;
  const data = {
    name, team, role, number: String(fd.get('number') || '').trim(), inactive: !!fd.get('inactive'),
    last: readStats(fd, 'last', fields), camp: { kouhaku: readStats(fd, 'kouhaku', fields), open: readStats(fd, 'open', fields) }
  };
  if (id) {
    const p = state.players.find((x) => x.id === id);
    if ((p.role === '野手') !== (role === '野手')) { p.season = null; p.recent = []; }
    Object.assign(p, data);
  } else state.players.push(Object.assign({ id: uid(), season: null, recent: [] }, data));
  repredictOpen();
  closeModal(); ui.team = team; render();
}

/* --- 相性 --- */
function matchupsHtml() {
  const byId = new Map(state.players.map((p) => [p.id, p]));
  const mine = state.matchups.filter((m) => { const b = byId.get(m.batterId); return b && b.team === ui.team; })
    .sort((a, b) => (byId.get(a.batterId).name).localeCompare(byId.get(b.batterId).name, 'ja'));
  let html = '<div class="small muted">' + h(ui.team) + ' の打者 ' + mine.length + '件</div>';
  html += '<div class="row end"><button class="btn small" data-act="newMatchup">＋ 相性</button></div>';
  html += '<div class="tablewrap"><table><thead><tr><th>打者</th><th>投手</th><th class="num">打席</th><th class="num">打率</th><th class="num">本</th></tr></thead><tbody>'
    + mine.map((m) => {
      const b = byId.get(m.batterId), p = byId.get(m.pitcherId);
      return '<tr class="clickable" data-act="editMatchup" data-id="' + h(m.id) + '"><td>' + h(b.name) + '</td><td>' + h(p ? p.team + ' ' + p.name : '?') + '</td><td class="num">' + (m.pa || 0) + '</td><td class="num">' + (m.ab ? rate3(m.h / m.ab) : '—') + '</td><td class="num">' + (m.hr || 0) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  return html;
}
function matchupForm(m) {
  const bats = state.players.filter((p) => p.role === '野手').sort((a, b) => TEAMS.indexOf(a.team) - TEAMS.indexOf(b.team) || a.name.localeCompare(b.name, 'ja'));
  const pits = state.players.filter((p) => p.role !== '野手').sort((a, b) => TEAMS.indexOf(a.team) - TEAMS.indexOf(b.team) || a.name.localeCompare(b.name, 'ja'));
  const opt = (list, sel) => list.map((p) => '<option value="' + h(p.id) + '"' + (p.id === sel ? ' selected' : '') + '>' + h(p.team + ' ' + p.name) + '</option>').join('');
  const defB = m.batterId || (bats.find((p) => p.team === ui.team) || {}).id;
  return '<form id="matchupForm" data-id="' + h(m.id || '') + '">'
    + '<label class="f">打者<select name="batterId">' + opt(bats, defB) + '</select></label>'
    + '<label class="f">投手<select name="pitcherId">' + opt(pits, m.pitcherId) + '</select></label>'
    + statInputs('m', MU_FIELDS, m)
    + '<div class="row end">' + (m.id ? '<button type="button" class="btn danger small" data-act="deleteMatchup" data-id="' + h(m.id) + '">削除</button><span class="spacer"></span>' : '')
    + '<button type="submit" class="btn">保存</button></div></form>';
}
function submitMatchupForm(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const batterId = fd.get('batterId'), pitcherId = fd.get('pitcherId');
  if (!batterId || !pitcherId) throw makeError('打者と投手を選んでください');
  const st = readStats(fd, 'm', MU_FIELDS) || {};
  if (!st.pa) throw makeError('打席を入れてください');
  const rec = { batterId, pitcherId, pa: st.pa || 0, ab: st.ab != null ? st.ab : Math.max(0, (st.pa || 0) - (st.bb || 0)), h: st.h || 0, hr: st.hr || 0, bb: st.bb || 0, so: st.so || 0 };
  const dup = state.matchups.find((x) => x.id !== id && x.batterId === batterId && x.pitcherId === pitcherId);
  if (dup) Object.assign(dup, rec);
  else if (id) Object.assign(state.matchups.find((x) => x.id === id), rec);
  else state.matchups.push(Object.assign({ id: uid() }, rec));
  repredictOpen();
  openModal('相性', teamChips() + matchupsHtml());
}

/* --- 戦績 --- */
function recordHtml() {
  const preds = Object.values(state.preds).filter((p) => p.result && !p.canceled);
  const isFav = (p) => p.home === FAV || p.away === FAV;
  const sel = ui.recFilter === 'fav' ? preds.filter(isFav) : preds;
  const items = sel.map((p) => ({ pred: p, result: p.result }));
  const r = M.scoreRecord(items);
  const rf = M.scoreRecord(items.filter((x) => x.pred.phase === 'final'));
  let html = '<div class="seg"><button class="' + (ui.recFilter === 'all' ? 'on' : '') + '" data-act="rec" data-f="all">全体</button><button class="' + (ui.recFilter === 'fav' ? 'on' : '') + '" data-act="rec" data-f="fav">阪神戦</button></div>';
  html += '<div class="stat">'
    + '<div>勝敗の的中率<b>' + (r.rate == null ? '—' : Math.round(r.rate * 1000) / 10 + '%') + '</b><span class="small muted">' + r.hit + ' / ' + r.decided + '</span></div>'
    + '<div>スコアぴったり<b>' + r.exact + '回</b><span class="small muted">' + r.n + '試合中</span></div>'
    + '<div>点差の平均<b>' + (r.gap == null ? '—' : r.gap.toFixed(2) + '点') + '</b><span class="small muted">1チームあたり</span></div>'
    + '<div>最終予想の的中率<b>' + (rf.rate == null ? '—' : Math.round(rf.rate * 1000) / 10 + '%') + '</b><span class="small muted">' + rf.hit + ' / ' + rf.decided + '</span></div>'
    + '</div>';
  const rows = sel.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.gameId.localeCompare(b.gameId));
  html += '<div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>日付</th><th>カード</th><th class="num">予想</th><th class="num">結果</th><th></th></tr></thead><tbody>'
    + rows.map((p) => {
      const rs = p.result;
      const tie = rs.scoreHome === rs.scoreAway;
      const ok = !tie && ((rs.scoreHome > rs.scoreAway ? 'home' : 'away') === p.winner);
      const exact = p.scoreHome === rs.scoreHome && p.scoreAway === rs.scoreAway;
      return '<tr class="clickable" data-act="game" data-id="' + h(p.gameId) + '"><td class="small">' + h((p.date || '').slice(5).replace('-', '/')) + '</td><td>' + h(p.away) + '−' + h(p.home) + (p.phase === 'final' ? '' : ' <span class="tag prov">仮</span>') + '</td>'
        + '<td class="num">' + p.scoreAway + '−' + p.scoreHome + '</td><td class="num">' + rs.scoreAway + '−' + rs.scoreHome + '</td>'
        + '<td>' + (tie ? '<span class="tag">引分</span>' : ok ? '<span class="hit">○</span>' : '<span class="miss">×</span>') + (exact ? ' <span class="tag exact">ぴったり</span>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  return html;
}

/* --- 設定 --- */
function settingsHtml() {
  const lr = state.lastRun;
  let html = '<div class="card"><h3 style="margin-top:0">取り込み</h3>'
    + '<label class="f">取り込み元<input id="feedUrl" value="' + h(settings.feedUrl) + '"></label>'
    + '<div class="kv small"><span>最後の取り込み</span><span class="v">' + (state.feedAt ? h(new Date(state.feedAt).toLocaleString('ja-JP')) : '—') + '</span>'
    + '<span>種類</span><span class="v">' + (state.feedSample ? 'サンプル' : '本番') + '</span>'
    + '<span>取り込み役のエラー</span><span class="v">' + (lr && lr.errors ? lr.errors.length + '件' : '—') + '</span>'
    + '<span>試合</span><span class="v">' + Object.keys(state.games).length + '</span></div>'
    + '<div class="row end">' + (lr && lr.errors && lr.errors.length ? '<button class="btn small ghost" data-act="showRunErrors">エラー全文</button>' : '') + '<button class="btn small" data-act="refresh">今すぐ取り込む</button></div></div>';
  html += '<div class="card"><h3 style="margin-top:0">データ</h3>'
    + '<div class="kv small"><span>選手</span><span class="v">' + state.players.length + '人</span><span>相性</span><span class="v">' + state.matchups.length + '件</span></div>'
    + '<div class="row" style="margin-top:8px"><button class="btn small ghost" data-act="import">JSON 読み込み</button><button class="btn small ghost" data-act="export">バックアップ書き出し</button><button class="btn small ghost" data-act="loadSample">サンプル選手</button></div>'
    + '<div class="row" style="margin-top:8px"><button class="btn small danger" data-act="resetGames">試合と戦績を消す</button><button class="btn small danger" data-act="resetAll">全部消す</button></div></div>';
  html += '<div class="card"><h3 style="margin-top:0">アプリ</h3><p>' + APP_NAME + ' by Urushihara v' + h(APP_VERSION) + '</p></div>';
  return html;
}

/* ---------- JSON 読み込み・書き出し ---------- */
function importPlayersJson(obj) {
  if (!obj || obj.formatName !== PLAYERS_FORMAT) throw makeError('選手 JSON の形が違います（formatName: ' + (obj && obj.formatName) + '）');
  let added = 0, updated = 0;
  const idx = new Map(state.players.map((p) => [M.keyOf(p.team, p.name), p]));
  for (const x of obj.players || []) {
    if (!x.team || !x.name || !ROLES.includes(x.role)) throw makeError('選手の項目が足りません', JSON.stringify(x));
    if (!TEAMS.includes(x.team)) throw makeError('球団名が違います: ' + x.team, JSON.stringify(x));
    const k = M.keyOf(x.team, x.name);
    const cur = idx.get(k);
    const data = { team: x.team, name: x.name, role: x.role, number: x.number || '', last: x.last || null, camp: x.camp || {}, yahooId: x.yahooId || null };
    if (cur) { Object.assign(cur, data, { yahooId: data.yahooId || cur.yahooId }); updated++; }
    else { const p = Object.assign({ id: uid(), season: null, recent: [] }, data); state.players.push(p); idx.set(k, p); added++; }
  }
  let mu = 0; const missing = [];
  for (const m of obj.matchups || []) {
    const b = idx.get(M.keyOf(m.batterTeam, m.batter)), p = idx.get(M.keyOf(m.pitcherTeam, m.pitcher));
    if (!b || !p) { missing.push(m.batterTeam + ' ' + m.batter + ' × ' + m.pitcherTeam + ' ' + m.pitcher); continue; }
    const rec = { batterId: b.id, pitcherId: p.id, pa: m.pa || 0, ab: m.ab != null ? m.ab : (m.pa || 0) - (m.bb || 0), h: m.h || 0, hr: m.hr || 0, bb: m.bb || 0, so: m.so || 0 };
    const cur = state.matchups.find((x) => x.batterId === b.id && x.pitcherId === p.id);
    if (cur) Object.assign(cur, rec); else state.matchups.push(Object.assign({ id: uid() }, rec));
    mu++;
  }
  repredictOpen();
  if (missing.length) showError(makeError('相性の選手が見つからず読み込めなかった行: ' + missing.length + '件', missing.join('\n')), '選手 JSON の読み込み');
  return { added, updated, mu };
}
async function handleImportFile(file) {
  const text = await file.text();
  let obj;
  try { obj = JSON.parse(text); } catch (e) { throw makeError('JSON として読めません: ' + e.message, text.slice(0, 2000)); }
  if (obj.formatName === PLAYERS_FORMAT) {
    const r = importPlayersJson(obj);
    openModal('読み込み', '<p>選手 追加 ' + r.added + '・更新 ' + r.updated + '／相性 ' + r.mu + '件</p>');
  } else if (obj.formatName === BACKUP_FORMAT) {
    if (!obj.state || !Array.isArray(obj.state.players)) throw makeError('バックアップの中身が足りません');
    state = Object.assign({ players: [], matchups: [], games: {}, preds: {}, applied: {} }, obj.state);
    saveState();
    openModal('読み込み', '<p>バックアップを戻しました（選手 ' + state.players.length + '人）</p>');
  } else if (obj.formatName === FEED_FORMAT) {
    const s = ingestFeed(obj);
    openModal('読み込み', summaryHtml(s));
  } else throw makeError('この JSON は読み込めません（formatName: ' + obj.formatName + '）');
  render();
}
function summaryHtml(s) {
  return '<p>試合 ' + s.games + '／終了 ' + s.finished + '／能力へ反映 ' + s.applied + '件</p>'
    + (s.unknown.length ? '<p class="small muted">未登録: ' + s.unknown.map(h).join('、') + '</p>' : '');
}
async function exportBackup() {
  const obj = { formatName: BACKUP_FORMAT, formatVersion: 1, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), state };
  const text = JSON.stringify(obj);
  const name = 'npb-daiyosou-' + todayJst() + '.json';
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ---------- モーダル ---------- */
function openModal(title, body) { $('#modalTitle').textContent = title; $('#modalBody').innerHTML = body; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }

/* ---------- 更新（取り込み＋バージョン） ---------- */
let swReg = null;
function cmpVer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; }
async function fetchLatestVersion() { return fetchJson('version.json', 'version.json'); }
function showUpdateBanner(v) { const b = $('#updateBanner'); b.textContent = '新しいバージョン v' + v + ' があります。右上の「更新」を押してください。'; b.classList.remove('hidden'); }
async function checkForUpdateQuiet() {
  try { const info = await fetchLatestVersion(); if (cmpVer(info.version, APP_VERSION) > 0) showUpdateBanner(info.version); } catch (_) { /* オフライン時は黙る */ }
}
function waitInstalled(worker, ms) {
  return new Promise((resolve) => {
    if (!worker) return resolve(false);
    if (worker.state === 'installed' || worker.state === 'activated') return resolve(true);
    const t = setTimeout(() => resolve(false), ms);
    worker.addEventListener('statechange', () => { if (worker.state === 'installed' || worker.state === 'activated') { clearTimeout(t); resolve(true); } if (worker.state === 'redundant') { clearTimeout(t); resolve(false); } });
  });
}
async function doUpdate() {
  const btn = $('#btnUpdate');
  btn.disabled = true; btn.textContent = '取り込み中…';
  try {
    try { await refreshFeed(); render(); } catch (e) { showError(e, '取り込み'); }
    btn.textContent = '確認中…';
    const info = await fetchLatestVersion();
    const newer = cmpVer(info.version, APP_VERSION) > 0;
    if (swReg) {
      await swReg.update();
      let w = swReg.waiting || swReg.installing;
      if (!w && newer) { await new Promise((r) => setTimeout(r, 1500)); w = swReg.waiting || swReg.installing; }
      if (w) {
        btn.textContent = '更新中…';
        await waitInstalled(w, 20000);
        if (swReg.waiting) {
          let reloaded = false;
          navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
          swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
          setTimeout(() => { if (!reloaded) { reloaded = true; location.reload(); } }, 4000);
          return;
        }
      }
    }
    if (newer) {
      if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.filter((k) => k.startsWith('npbdaiyosou-')).map((k) => caches.delete(k))); }
      location.reload(); return;
    }
    $('#updateBanner').classList.add('hidden');
  } catch (e) {
    showError(e, '更新の確認');
  } finally {
    btn.disabled = false; btn.textContent = '更新';
  }
}

/* ---------- 操作 ---------- */
async function onAction(act, el) {
  if (act === 'day') { if (el.dataset.d) { ui.day = el.dataset.d; render(); } return; }
  if (act === 'game') { const g = state.games[el.dataset.id]; if (g) openModal(g.away + ' − ' + g.home, gameDetailHtml(g)); return; }
  if (act === 'team') { ui.team = el.dataset.t; if ($('#modal').classList.contains('hidden')) render(); else openModal('相性', teamChips() + matchupsHtml()); return; }
  if (act === 'newPlayer') { openPlayerForm({ team: ui.team, role: '野手' }); return; }
  if (act === 'editPlayer') { const p = state.players.find((x) => x.id === el.dataset.id); if (p) openPlayerForm(p); return; }
  if (act === 'deletePlayer') {
    if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'もう一度押すと削除'; return; }
    const id = el.dataset.id;
    state.players = state.players.filter((p) => p.id !== id);
    state.matchups = state.matchups.filter((m) => m.batterId !== id && m.pitcherId !== id);
    repredictOpen(); closeModal(); render(); return;
  }
  if (act === 'matchups') { openModal('相性', teamChips() + matchupsHtml()); return; }
  if (act === 'newMatchup') { openModal('相性を追加', matchupForm({})); return; }
  if (act === 'editMatchup') { const m = state.matchups.find((x) => x.id === el.dataset.id); if (m) openModal('相性', matchupForm(m)); return; }
  if (act === 'deleteMatchup') {
    if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'もう一度押すと削除'; return; }
    state.matchups = state.matchups.filter((m) => m.id !== el.dataset.id); repredictOpen(); openModal('相性', teamChips() + matchupsHtml()); return;
  }
  if (act === 'rec') { ui.recFilter = el.dataset.f; render(); return; }
  if (act === 'refresh') {
    el.disabled = true;
    try { const s = await refreshFeed(); render(); openModal('取り込み', summaryHtml(s)); } finally { el.disabled = false; }
    return;
  }
  if (act === 'showRunErrors') { const lr = state.lastRun; showError(makeError('取り込み役のエラー（' + lr.errors.length + '件）', lr.errors.join('\n\n')), '取り込み役（常駐マシン） ' + lr.at); return; }
  if (act === 'import') { const fi = $('#fileInput'); fi.value = ''; fi.click(); return; }
  if (act === 'export') { await exportBackup(); return; }
  if (act === 'loadSample') {
    const obj = await fetchJson('data/sample-players.json', 'サンプル選手');
    const r = importPlayersJson(obj); render();
    openModal('サンプル選手', '<p>選手 追加 ' + r.added + '・更新 ' + r.updated + '／相性 ' + r.mu + '件</p>'); return;
  }
  if (act === 'resetGames' || act === 'resetAll') {
    if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'もう一度押すと消す'; return; }
    state.games = {}; state.preds = {}; state.applied = {}; state.feedAt = null;
    if (act === 'resetAll') { state.players = []; state.matchups = []; }
    else for (const p of state.players) { p.season = null; p.recent = []; }
    saveState(); render(); return;
  }
}

document.addEventListener('click', (e) => {
  const tb = e.target.closest('#tabbar button');
  if (tb) { setTab(tb.dataset.tab); return; }
  const go = e.target.closest('[data-tab-go]');
  if (go) { setTab(go.dataset.tabGo); return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT') return;
  Promise.resolve().then(() => onAction(el.dataset.act, el)).catch((err) => showError(err, '操作: ' + el.dataset.act));
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.id === 'feedUrl') { settings.feedUrl = t.value.trim() || 'data/feed.json'; saveSettings(); return; }
    if (t.id === 'fileInput' && t.files && t.files[0]) { await handleImportFile(t.files[0]); return; }
    if (t.name === 'role' && t.closest('#playerForm')) {
      // 区分を変えたら入力欄を作り直す（入力済みの名前などは残す）
      const f = t.closest('#playerForm'); const fd = new FormData(f);
      const p = Object.assign({}, state.players.find((x) => x.id === f.dataset.id) || {}, { name: fd.get('name'), number: fd.get('number'), team: fd.get('team'), role: t.value });
      if ((p.role === '野手') !== ((state.players.find((x) => x.id === f.dataset.id) || { role: '野手' }).role === '野手')) { p.last = null; p.camp = {}; }
      $('#modalBody').innerHTML = playerForm(p);
      return;
    }
  } catch (err) { showError(err, t.id === 'fileInput' ? 'JSON の読み込み' : '入力'); }
});
document.addEventListener('submit', (e) => {
  const id = e.target.getAttribute('id');
  if (id === 'playerForm') { e.preventDefault(); try { submitPlayerForm(e.target); } catch (err) { showError(err, '選手の保存'); } }
  if (id === 'matchupForm') { e.preventDefault(); try { submitMatchupForm(e.target); } catch (err) { showError(err, '相性の保存'); } }
});
$('#modalClose').addEventListener('click', () => { closeModal(); render(); });
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') { closeModal(); render(); } });
$('#errClose').addEventListener('click', () => $('#errorPanel').classList.add('hidden'));
$('#errCopy').addEventListener('click', () => {
  copyText(lastErrorText).then((ok) => { $('#errCopy').textContent = ok ? 'コピーしました' : 'コピー失敗（長押しで選択）'; })
    .catch(() => { $('#errCopy').textContent = 'コピー失敗（長押しで選択）'; });
});
$('#btnUpdate').addEventListener('click', doUpdate);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { checkForUpdateQuiet(); refreshFeed().then(() => { if ($('#modal').classList.contains('hidden')) render(); }).catch(() => {}); }
});

/* ---------- 起動 ---------- */
$('#verLabel').textContent = 'v' + APP_VERSION;
loadState();
render();
(async () => {
  await loadStadiums();
  try { await refreshFeed(); } catch (e) { if (navigator.onLine !== false) showError(e, '取り込み'); }
  render();
})();
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (_) {}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) checkForUpdateQuiet();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) checkForUpdateQuiet(); });
    });
  }).catch((e) => showError(e, 'Service Worker の登録（オフライン対応）'));
}
