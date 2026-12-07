/* NPB大予想 by Urushihara — 能力と予想の計算（画面から独立。node でもテスト出来る形）
 * 期待得点 ＝ リーグ平均 ＋ 攻撃力 − 相手の投手力 ＋ 相性 ＋ 球場 ＋ 天気
 * 細かい重みは下の W にまとめてある。 */
(function (root) {
  'use strict';

  // リーグ平均（NPB のおおよその水準）
  const LG = { runs: 3.4, avg: 0.245, obp: 0.310, hrRate: 0.020, sbRate: 0.012, era: 3.20, k9: 7.6 };

  // 重み
  const W = {
    lastYear: 1.0,        // 去年の成績
    kouhaku: 0.25,        // 紅白戦（手入力）
    openSen: 0.5,         // オープン戦（手入力）
    season: 1.5,          // 今季の通算（自動）
    capPA: 600,           // 去年の打席の上限（これ以上は同じ重み）
    regressPA: 120,       // 打者：リーグ平均へ寄せる打席数
    regressIP: 40,        // 投手：リーグ平均へ寄せる投球回
    formGames: 10,        // 直近の調子に使う試合数
    formWeight: 0.25,     // 直近の調子の効き
    formRegressPA: 40,
    batObp: 0.55, batAvg: 0.30, batHr: 0.15, // 打者の能力値の内訳
    offExp: 1.7,          // 攻撃力 → 得点の曲がり具合
    starterIP: 6.0,       // 先発の投球回の目安（去年の数字が無い時）
    eraK: 0.25,           // 投手：奪三振の効き（残りは防御率）
    matchRegressPA: 20,   // 相性：寄せる打席数
    matchRunPerOB: 0.45,  // 相性：出塁1つ増えた時の得点
    paPerSlot: [4.65, 4.55, 4.45, 4.35, 4.25, 4.13, 4.01, 3.90, 3.78], // 打順ごとの打席数
    tempPerDeg: 0.008,    // 気温1℃で得点 ×
    windPerMs: 0.02,      // 外野への風 1m/s で得点 ×
    rainCancelMm: 3.0     // 1時間の雨量がこれ以上で「中止の可能性 高」
  };

  const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function normName(s) { return String(s || '').normalize('NFKC').replace(/[\s　]+/g, ''); }
  function keyOf(team, name) { return team + '|' + normName(name); }
  const isPitcher = (p) => p && p.role !== '野手';

  /* ---------- 打者 ---------- */
  // 入力（去年・紅白戦・オープン戦）を {pa, obp, avg, hrRate} に
  function batLineFromInput(s) {
    if (!s) return null;
    const pa = num(s.pa) != null ? num(s.pa) : (num(s.g) != null ? num(s.g) * 3.8 : null);
    if (!pa) return null;
    const avg = num(s.avg), obp = num(s.obp), hr = num(s.hr) || 0;
    if (avg == null && obp == null) return null;
    return { pa, avg: avg != null ? avg : (obp - 0.065), obp: obp != null ? obp : avg + 0.065, hrRate: hr / pa, sbRate: (num(s.sb) || 0) / pa };
  }
  // 自動で積み上げた今季（または直近）の合計を同じ形に
  function batLineFromTotals(t) {
    if (!t) return null;
    const pa = (t.ab || 0) + (t.bb || 0) + (t.hbp || 0) + (t.sh || 0) + (t.sf || 0);
    if (!pa) return null;
    return { pa, avg: t.ab ? t.h / t.ab : 0, obp: ((t.h || 0) + (t.bb || 0) + (t.hbp || 0)) / Math.max(1, pa - (t.sh || 0)), hrRate: (t.hr || 0) / pa, sbRate: (t.sb || 0) / pa };
  }
  function blendBat(parts) {
    let w = W.regressPA, obp = LG.obp * w, avg = LG.avg * w, hrr = LG.hrRate * w, sbr = LG.sbRate * w;
    for (const [line, weight] of parts) {
      if (!line) continue;
      const ww = Math.min(line.pa, W.capPA) * weight;
      w += ww; obp += line.obp * ww; avg += line.avg * ww; hrr += line.hrRate * ww; sbr += line.sbRate * ww;
    }
    return { obp: obp / w, avg: avg / w, hrRate: hrr / w, sbRate: sbr / w, weight: w - W.regressPA };
  }
  function batterAbility(p) {
    const camp = p.camp || {};
    const base = blendBat([
      [batLineFromInput(p.last), W.lastYear],
      [batLineFromInput(camp.kouhaku), W.kouhaku],
      [batLineFromInput(camp.open), W.openSen],
      [batLineFromTotals(p.season), W.season]
    ]);
    let rating = W.batObp * base.obp / LG.obp + W.batAvg * base.avg / LG.avg + W.batHr * base.hrRate / LG.hrRate;
    // 直近の調子
    let form = 0;
    const recent = (p.recent || []).slice(-W.formGames);
    if (recent.length) {
      const tot = sumLines(recent, ['ab', 'h', 'bb', 'hbp', 'sh', 'sf', 'hr', 'sb']);
      const r = batLineFromTotals(tot);
      if (r) form = W.formWeight * (r.pa / (r.pa + W.formRegressPA)) * ((r.obp - base.obp) / LG.obp);
    }
    rating = rating * (1 + form);
    return { obp: base.obp, avg: base.avg, hrRate: base.hrRate, rating, form, weight: base.weight };
  }

  /* ---------- 投手 ---------- */
  function pitLineFromInput(s) {
    if (!s) return null;
    const ip = num(s.ip);
    const era = num(s.era);
    if (!ip || era == null) return null;
    return { ip, era, k9: (num(s.so) || 0) * 9 / ip, starts: num(s.gs), games: num(s.g) };
  }
  function pitLineFromTotals(t) {
    if (!t || !t.ip) return null;
    return { ip: t.ip, era: (t.er || 0) * 9 / t.ip, k9: (t.so || 0) * 9 / t.ip, games: t.g, starts: t.gs };
  }
  function pitcherAbility(p) {
    const camp = p.camp || {};
    let w = W.regressIP, era = LG.era * w, k9 = LG.k9 * w;
    const parts = [[pitLineFromInput(p.last), W.lastYear], [pitLineFromInput(camp.kouhaku), W.kouhaku], [pitLineFromInput(camp.open), W.openSen], [pitLineFromTotals(p.season), W.season]];
    for (const [line, weight] of parts) {
      if (!line) continue;
      const ww = Math.min(line.ip, 200) * weight;
      w += ww; era += line.era * ww; k9 += line.k9 * ww;
    }
    era /= w; k9 /= w;
    // 奪三振の多さを防御率の形に直して混ぜる（多いほど低く）
    const kEra = LG.era * Math.sqrt(LG.k9 / Math.max(3, k9));
    let eff = (1 - W.eraK) * era + W.eraK * kEra;
    // 直近の調子（自責点）
    const recent = (p.recent || []).slice(-5);
    let form = 0;
    if (recent.length) {
      const tot = sumLines(recent, ['ip', 'er']);
      if (tot.ip > 0) {
        const rEra = tot.er * 9 / tot.ip;
        form = W.formWeight * (tot.ip / (tot.ip + 15)) * ((rEra - eff) / LG.era);
        eff = eff * (1 + form);
      }
    }
    // 先発の投球回の目安
    let ipPerStart = W.starterIP;
    const last = p.last || {};
    if (p.role === '先発' && num(last.ip) && num(last.g)) ipPerStart = clamp(num(last.ip) / num(last.g), 4.5, 7.5);
    return { era: eff, k9, rating: LG.era / eff, form, ipPerStart, weight: w - W.regressIP };
  }

  function sumLines(lines, keys) {
    const t = {};
    for (const k of keys) t[k] = 0;
    for (const l of lines) for (const k of keys) t[k] += Number(l[k]) || 0;
    return t;
  }

  /* ---------- 選手を探す ---------- */
  function makeIndex(players) {
    const byKey = new Map(), byYahoo = new Map(), byId = new Map();
    for (const p of players) {
      byKey.set(keyOf(p.team, p.name), p); byId.set(p.id, p);
      if (p.yahooId) byYahoo.set(String(p.yahooId), p);
    }
    return { byKey, byYahoo, byId, players };
  }
  function findPlayer(idx, team, ref) {
    if (!ref) return null;
    if (ref.yahooId && idx.byYahoo.has(String(ref.yahooId))) return idx.byYahoo.get(String(ref.yahooId));
    return idx.byKey.get(keyOf(team, ref.name)) || null;
  }

  /* ---------- 1チームの期待得点 ---------- */
  function sideRuns(ctx, side) {
    const { game, idx, matchups, stadium } = ctx;
    const team = game[side], oppSide = side === 'home' ? 'away' : 'home', opp = game[oppSide];
    const notes = [];
    // 打線
    let lineup = (game.lineups || {})[side];
    let lineupFrom = 'スタメン';
    let batters;
    if (lineup && lineup.length >= 9) {
      batters = lineup.slice(0, 9).map((x) => {
        const p = findPlayer(idx, team, x);
        if (!p) notes.push('未登録の打者: ' + team + ' ' + x.name);
        return { ref: x, p, ab: p ? batterAbility(p) : null };
      });
    } else {
      lineupFrom = '予想打線';
      const cand = idx.players.filter((p) => p.team === team && p.role === '野手' && !p.inactive)
        .map((p) => ({ ref: { name: p.name }, p, ab: batterAbility(p) }))
        .sort((a, b) => b.ab.rating - a.ab.rating).slice(0, 9);
      batters = cand;
      while (batters.length < 9) batters.push({ ref: { name: '（平均）' }, p: null, ab: null });
    }
    let wsum = 0, rsum = 0;
    batters.forEach((b, i) => { const w = W.paPerSlot[i] || 4; wsum += w; rsum += w * (b.ab ? b.ab.rating : 1); });
    const offIdx = rsum / wsum;
    const offense = LG.runs * (Math.pow(offIdx, W.offExp) - 1);

    // 相手の投手（先発＋救援）
    const stRef = (game.starters || {})[oppSide];
    const sp = stRef ? findPlayer(idx, opp, stRef) : null;
    if (stRef && !sp) notes.push('未登録の投手: ' + opp + ' ' + stRef.name);
    const spAb = sp ? pitcherAbility(sp) : null;
    const spEra = spAb ? spAb.era : LG.era;
    const share = clamp((spAb ? spAb.ipPerStart : W.starterIP) / 9, 0.4, 0.85);
    const pen = idx.players.filter((p) => p.team === opp && (p.role === '中継ぎ' || p.role === '抑え') && !p.inactive);
    let penEra = LG.era;
    if (pen.length) {
      let w = 0, e = 0;
      for (const p of pen) { const a = pitcherAbility(p); const ww = Math.max(5, a.weight); w += ww; e += a.era * ww; }
      penEra = e / w;
    }
    const teamEra = share * spEra + (1 - share) * penEra;
    const pitching = LG.runs * (teamEra / LG.era - 1); // ＋なら相手投手が弱い（点が入りやすい）

    // 相性（去年の 打者×相手先発）
    let matchup = 0, matchN = 0;
    if (sp) {
      batters.forEach((b, i) => {
        if (!b.p) return;
        const m = matchups.get(b.p.id + '>' + sp.id);
        if (!m || !m.pa) return;
        const mObp = ((m.h || 0) + (m.bb || 0) + (m.hbp || 0)) / m.pa;
        const diff = (mObp - b.ab.obp) * (m.pa / (m.pa + W.matchRegressPA));
        matchup += diff * (W.paPerSlot[i] || 4) * share * W.matchRunPerOB;
        matchN++;
      });
    }

    // 球場
    const pf = stadium ? stadium.parkFactor : 1;
    const park = LG.runs * (pf - 1);

    // 天気（ドームは入れない）
    let weather = 0;
    const wx = game.weather;
    if (stadium && !stadium.dome && wx) {
      if (num(wx.temp) != null) weather += LG.runs * W.tempPerDeg * (num(wx.temp) - 20);
      if (num(wx.windSpeed) != null && num(wx.windDir) != null) {
        const to = (num(wx.windDir) + 180) % 360; // 風が吹いていく方向
        const out = num(wx.windSpeed) * Math.cos((to - (stadium.cfBearing || 0)) * Math.PI / 180);
        weather += LG.runs * W.windPerMs * out * (stadium.windSens || 1);
      }
    }

    const total = Math.max(0.3, LG.runs + offense + pitching + matchup + park + weather);
    return {
      team, runs: total, lineupFrom,
      parts: { base: LG.runs, offense, pitching, matchup, park, weather },
      offIdx, starter: stRef ? stRef.name : null, starterEra: spAb ? spAb.era : null, penEra, matchN,
      batters: batters.map((b) => ({ name: b.ref.name, rating: b.ab ? b.ab.rating : null, known: !!b.p })),
      notes
    };
  }

  /* ---------- 勝つ確率（ポアソン） ---------- */
  function poisson(lambda, maxK) {
    const out = []; let p = Math.exp(-lambda);
    for (let k = 0; k <= maxK; k++) { out.push(p); p = p * lambda / (k + 1); }
    return out;
  }
  function winProb(lh, la) {
    const ph = poisson(lh, 25), pa = poisson(la, 25);
    let win = 0, tie = 0;
    for (let i = 0; i < ph.length; i++) for (let j = 0; j < pa.length; j++) {
      if (i > j) win += ph[i] * pa[j]; else if (i === j) tie += ph[i] * pa[j];
    }
    return win + tie / 2;
  }

  function predictGame(game, players, matchupList, stadiums) {
    const idx = makeIndex(players);
    const matchups = new Map();
    for (const m of matchupList || []) matchups.set(m.batterId + '>' + m.pitcherId, m);
    const stadium = (stadiums || []).find((s) => s.key === game.stadium) || null;
    const ctx = { game, idx, matchups, stadium };
    const home = sideRuns(ctx, 'home'), away = sideRuns(ctx, 'away');
    const pHome = winProb(home.runs, away.runs);
    let sh = Math.round(home.runs), sa = Math.round(away.runs);
    const winner = pHome >= 0.5 ? 'home' : 'away';
    if (sh === sa) { if (winner === 'home') sh += 1; else sa += 1; }
    else if ((sh > sa) !== (winner === 'home')) { if (winner === 'home') sh = sa + 1; else sa = sh + 1; }
    const hasLineups = !!(game.lineups && game.lineups.home && game.lineups.home.length >= 9 && game.lineups.away && game.lineups.away.length >= 9);
    let rain = null;
    if (stadium && !stadium.dome && game.weather) {
      const pp = num(game.weather.precipProb), mm = num(game.weather.precip);
      rain = { prob: pp, mm, cancelRisk: (mm != null && mm >= W.rainCancelMm) ? '高' : (pp != null && pp >= 60 ? '中' : null) };
    }
    return {
      gameId: game.id, phase: hasLineups ? 'final' : 'provisional',
      expHome: home.runs, expAway: away.runs, scoreHome: sh, scoreAway: sa, winner, pHome,
      home, away, stadium: stadium ? stadium.name : (game.stadiumText || ''), dome: stadium ? !!stadium.dome : null, rain
    };
  }

  /* ---------- 試合結果を能力へ ---------- */
  // players を直接書き換える。戻り値：反映した選手の数と、見つからなかった名前
  function applyBox(players, game, maxRecent) {
    const idx = makeIndex(players);
    const out = { applied: 0, unknown: [] };
    if (!game.box) return out;
    const keep = maxRecent || W.formGames;
    for (const side of ['home', 'away']) {
      const team = game[side], box = game.box[side];
      if (!box) continue;
      for (const b of box.batters || []) {
        const p = findPlayer(idx, team, b);
        if (!p || p.role !== '野手') { if (!p) out.unknown.push(team + ' ' + b.name); continue; }
        const s = p.season || (p.season = { g: 0, ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, hbp: 0, so: 0, sb: 0, sh: 0, sf: 0, r: 0 });
        s.g += 1;
        for (const k of ['ab', 'h', 'hr', 'rbi', 'bb', 'hbp', 'so', 'sb', 'sh', 'sf', 'r']) s[k] = (s[k] || 0) + (Number(b[k]) || 0);
        p.recent = (p.recent || []).concat([{ date: game.date, gameId: game.id, ab: b.ab, h: b.h, hr: b.hr, bb: b.bb, hbp: b.hbp, sh: b.sh, sf: b.sf, sb: b.sb, rbi: b.rbi, so: b.so }]).slice(-keep);
        if (b.yahooId && !p.yahooId) p.yahooId = String(b.yahooId);
        out.applied++;
      }
      for (const x of box.pitchers || []) {
        const p = findPlayer(idx, team, x);
        if (!p || p.role === '野手') { if (!p) out.unknown.push(team + ' ' + x.name); continue; }
        const s = p.season || (p.season = { g: 0, gs: 0, ip: 0, er: 0, r: 0, h: 0, hr: 0, so: 0, bb: 0, w: 0, l: 0, sv: 0, hld: 0 });
        s.g += 1; if (x.start) s.gs = (s.gs || 0) + 1;
        for (const k of ['ip', 'er', 'r', 'h', 'hr', 'so', 'bb']) s[k] = (s[k] || 0) + (Number(x[k]) || 0);
        if (x.decision === '勝') s.w = (s.w || 0) + 1;
        if (x.decision === '敗') s.l = (s.l || 0) + 1;
        if (x.decision === 'S') s.sv = (s.sv || 0) + 1;
        if (x.decision === 'H') s.hld = (s.hld || 0) + 1;
        p.recent = (p.recent || []).concat([{ date: game.date, gameId: game.id, ip: x.ip, er: x.er, so: x.so, bb: x.bb, h: x.h }]).slice(-keep);
        if (x.yahooId && !p.yahooId) p.yahooId = String(x.yahooId);
        out.applied++;
      }
    }
    return out;
  }

  /* ---------- 予想の戦績 ---------- */
  function scoreRecord(items) {
    // items: [{pred:{scoreHome,scoreAway,winner}, result:{scoreHome,scoreAway}}]
    let n = 0, decided = 0, hit = 0, exact = 0, gap = 0;
    for (const it of items) {
      const p = it.pred, r = it.result;
      if (!p || !r || r.scoreHome == null || r.scoreAway == null) continue;
      n++;
      if (r.scoreHome !== r.scoreAway) {
        decided++;
        const w = r.scoreHome > r.scoreAway ? 'home' : 'away';
        if (w === p.winner) hit++;
      }
      if (p.scoreHome === r.scoreHome && p.scoreAway === r.scoreAway) exact++;
      gap += (Math.abs(p.scoreHome - r.scoreHome) + Math.abs(p.scoreAway - r.scoreAway)) / 2;
    }
    return { n, decided, hit, rate: decided ? hit / decided : null, exact, gap: n ? gap / n : null };
  }

  /* ---------- 表示用の成績 ---------- */
  function batterStatsView(p) {
    const s = p.season;
    if (!s || !s.g) return null;
    const pa = (s.ab || 0) + (s.bb || 0) + (s.hbp || 0) + (s.sh || 0) + (s.sf || 0);
    return { g: s.g, pa, avg: s.ab ? s.h / s.ab : null, hr: s.hr, rbi: s.rbi, obp: pa - (s.sh || 0) > 0 ? (s.h + s.bb + s.hbp) / (pa - (s.sh || 0)) : null, sb: s.sb };
  }
  function pitcherStatsView(p) {
    const s = p.season;
    if (!s || !s.g) return null;
    return { g: s.g, ip: s.ip, era: s.ip ? s.er * 9 / s.ip : null, w: s.w, l: s.l, sv: s.sv, hld: s.hld, so: s.so };
  }

  const api = { LG, W, normName, keyOf, isPitcher, batterAbility, pitcherAbility, predictGame, applyBox, scoreRecord, winProb, batterStatsView, pitcherStatsView, makeIndex, findPlayer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NPBModel = api;
})(typeof self !== 'undefined' ? self : this);
