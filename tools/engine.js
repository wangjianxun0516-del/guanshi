/* 观势 v3 · 交易引擎：数据解码、技术指标、涨跌停/连板、野人哥体系信号、情绪周期 */
(function (root) {
  'use strict';
  const E = {};
  const NaN_ = NaN;

  // ---------- 数据解码（与 v2 分卷 GS1 格式一致） ----------
  E.decodeGS1 = function (u8, cal) {
    let n = 0;
    const vu = () => { let l = 0, d = 0, h; do { h = u8[n++]; l += (h & 127) * 2 ** d; d += 7; } while (h & 128); return l; };
    const vs = () => { const l = vu(); return l % 2 ? -(l + 1) / 2 : l / 2; };
    if (String.fromCharCode(u8[0], u8[1], u8[2]) !== 'GS1') throw new Error('数据格式不正确');
    n = 3;
    const cnt = vu(), out = new Map();
    for (let s = 0; s < cnt; s++) {
      const code = String.fromCharCode(...u8.subarray(n, n + 6)); n += 6;
      const len = vu(), flag = u8[n++], f = 10 ** u8[n++], hasTo = !!(flag & 2), partial = !!(flag & 4);
      let di = -1, M = 0;
      const S = { code, d: new Array(len), o: new Float64Array(len), h: new Float64Array(len), l: new Float64Array(len), c: new Float64Array(len), v: new Float64Array(len), to: hasTo ? new Float64Array(len) : null, partial };
      for (let x = 0; x < len; x++) {
        di += vu(); M += vs();
        const T = M + vs(), N = vu(), w = vu(), vol = vu() * 100, tov = hasTo ? vu() / 1e4 : 0;
        S.d[x] = cal[di]; S.o[x] = T / f; S.h[x] = (Math.max(T, M) + N) / f; S.l[x] = (Math.min(T, M) - w) / f; S.c[x] = M / f; S.v[x] = vol;
        if (hasTo) S.to[x] = tov;
      }
      out.set(code, S);
    }
    return out;
  };
  E.b64gzToU8 = async function (txt) {
    const bin = atob(txt.trim()); let u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    if (u[0] === 31 && u[1] === 139) u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    return u;
  };
  // 腾讯 fqkline 日线 -> 序列
  E.fromTencentDays = function (code, rows) {
    const len = rows.length, S = { code, d: new Array(len), o: new Float64Array(len), h: new Float64Array(len), l: new Float64Array(len), c: new Float64Array(len), v: new Float64Array(len), to: null, partial: false };
    const mult = /^68[89]/.test(code) ? 1 : 100; for (let i = 0; i < len; i++) { const r = rows[i]; S.d[i] = r[0]; S.o[i] = +r[1]; S.c[i] = +r[2]; S.h[i] = +r[3]; S.l[i] = +r[4]; S.v[i] = +r[5] * mult; }
    return S;
  };
  E.slice = function (S, a, b) {
    const o = { ...S }; ['o', 'h', 'l', 'c', 'v'].forEach(k => o[k] = S[k].slice(a, b)); o.d = S.d.slice(a, b); o.to = S.to ? S.to.slice(a, b) : null; return o;
  };

  // ---------- 基础数学 ----------
  const sma = E.sma = (a, n) => { const r = new Float64Array(a.length).fill(NaN_); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) r[i] = s / n; } return r; };
  const ema = E.ema = (a, n) => { const r = new Float64Array(a.length); const k = 2 / (n + 1); let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[0]; r[i] = e; } return r; };
  const rstd = E.rstd = (a, n) => { const r = new Float64Array(a.length).fill(NaN_); for (let i = n - 1; i < a.length; i++) { let s = 0, q = 0; for (let j = i - n + 1; j <= i; j++) { s += a[j]; q += a[j] * a[j]; } const m = s / n; r[i] = Math.sqrt(Math.max(0, q / n - m * m)); } return r; };
  const maxIn = (a, i0, i1) => { let m = -Infinity; for (let i = Math.max(0, i0); i <= i1; i++) if (a[i] > m) m = a[i]; return m; };
  const minIn = (a, i0, i1) => { let m = Infinity; for (let i = Math.max(0, i0); i <= i1; i++) if (a[i] < m) m = a[i]; return m; };
  const avgIn = (a, i0, i1) => { let s = 0, k = 0; for (let i = Math.max(0, i0); i <= i1; i++) { s += a[i]; k++; } return k ? s / k : NaN_; };
  E.maxIn = maxIn; E.minIn = minIn; E.avgIn = avgIn;

  // ---------- 技术指标 ----------
  E.ind = {
    ma: (S, n) => sma(S.c, n),
    boll(S, n = 20, k = 2) { const m = sma(S.c, n), s = rstd(S.c, n); return { mid: m, up: m.map((x, i) => x + k * s[i]), dn: m.map((x, i) => x - k * s[i]) }; },
    macd(S, f = 12, s = 26, g = 9) { const a = ema(S.c, f), b = ema(S.c, s), dif = a.map((x, i) => x - b[i]), dea = ema(dif, g); return { dif, dea, hist: dif.map((x, i) => 2 * (x - dea[i])) }; },
    kdj(S, n = 9) { const L = S.c.length, K = new Float64Array(L), D = new Float64Array(L), J = new Float64Array(L); let k = 50, d = 50; for (let i = 0; i < L; i++) { const hh = maxIn(S.h, i - n + 1, i), ll = minIn(S.l, i - n + 1, i); const rsv = hh > ll ? (S.c[i] - ll) / (hh - ll) * 100 : 50; k = 2 / 3 * k + rsv / 3; d = 2 / 3 * d + k / 3; K[i] = k; D[i] = d; J[i] = 3 * k - 2 * d; } return { K, D, J }; },
    cci(S, n = 14) { const L = S.c.length, tp = new Float64Array(L), r = new Float64Array(L).fill(NaN_); for (let i = 0; i < L; i++) tp[i] = (S.h[i] + S.l[i] + S.c[i]) / 3; const m = sma(tp, n); for (let i = n - 1; i < L; i++) { let md = 0; for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]); md /= n; r[i] = md ? (tp[i] - m[i]) / (0.015 * md) : 0; } return r; },
    obv(S) { const L = S.c.length, r = new Float64Array(L); for (let i = 1; i < L; i++) r[i] = r[i - 1] + (S.c[i] > S.c[i - 1] ? S.v[i] : S.c[i] < S.c[i - 1] ? -S.v[i] : 0); return r; },
    atr(S, n = 14) { const L = S.c.length, tr = new Float64Array(L); for (let i = 0; i < L; i++) { const pc = i ? S.c[i - 1] : S.o[i]; tr[i] = Math.max(S.h[i] - S.l[i], Math.abs(S.h[i] - pc), Math.abs(S.l[i] - pc)); } return sma(tr, n); },
    rsi(S, n = 14) { const L = S.c.length, r = new Float64Array(L).fill(NaN_); let g = 0, l = 0; for (let i = 1; i < L; i++) { const d = S.c[i] - S.c[i - 1]; if (i <= n) { g += Math.max(d, 0); l += Math.max(-d, 0); if (i === n) { g /= n; l /= n; r[i] = l ? 100 - 100 / (1 + g / l) : 100; } } else { g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; r[i] = l ? 100 - 100 / (1 + g / l) : 100; } } return r; }
  };

  // ---------- 涨跌停与连板 ----------
  // 主板/中小板：10%，风险警示股（名称含 ST，按当前简称判断）5%；创业板/科创板 20%；北交所 30%。
  E.limitRate = function (code, name, board) {
    if (board === '北交所' || /^(8|4|92)/.test(code)) return 0.30;
    if (board === '创业板' || board === '科创板' || /^(30|68)/.test(code)) return 0.20;
    if (/ST/i.test(name || '')) return 0.05;
    return 0.10;
  };
  // 返回逐日标志：pct, zt(涨停), dt(跌停), zb(炸板), lb(连板数), yz(一字板)
  E.flags = function (S, meta, newListing) {
    const L = S.c.length, pct = new Float64Array(L).fill(NaN_), zt = new Uint8Array(L), dt = new Uint8Array(L), zb = new Uint8Array(L), lb = new Uint8Array(L), yz = new Uint8Array(L);
    const skip = newListing ? 5 : 1;
    for (let i = 1; i < L; i++) {
      const p = S.c[i - 1]; if (!(p > 0)) continue;
      const r = S.c[i] / p - 1; pct[i] = r;
      if (i < skip) continue;
      const lim = E.limitRate(S.code, meta && meta.name, meta && meta.board, S.d[i]);
      const tol = lim >= 0.2 ? 0.004 : 0.0028;
      const hiR = S.h[i] / p - 1;
      if (r >= lim - tol && S.c[i] >= S.h[i] * (1 - 3e-4)) { zt[i] = 1; lb[i] = lb[i - 1] + 1; if (S.l[i] >= S.h[i] * (1 - 3e-4)) yz[i] = 1; }
      else if (hiR >= lim - tol) zb[i] = 1;
      if (r <= -lim + tol && S.c[i] <= S.l[i] * (1 + 3e-4)) dt[i] = 1;
    }
    return { pct, zt, dt, zb, lb, yz };
  };

  // ---------- 野人哥体系：单股诊断 ----------
  const pctS = x => (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%';
  E.analyze = function (S, meta, opt = {}) {
    const L = S.c.length, i = opt.at != null ? opt.at : L - 1;
    if (L < 30 || i < 25) return null;
    const c = S.c, o = S.o, h = S.h, l = S.l, v = S.v;
    const ma5 = sma(c, 5), ma10 = sma(c, 10), ma20 = sma(c, 20), ma60 = sma(c, 60), ma75 = sma(c, 75);
    const F = opt.flags || E.flags(S, meta, opt.newListing);
    const v5 = avgIn(v, i - 5, i - 1), v20 = avgIn(v, i - 20, i - 1), v60 = avgIn(v, i - 60, i - 1);
    const vr = v5 > 0 ? v[i] / v5 : NaN_;
    const hi120 = maxIn(h, i - 119, i), lo120 = minIn(l, i - 119, i), pos120 = hi120 > lo120 ? (c[i] - lo120) / (hi120 - lo120) : 0.5;
    const hi250 = maxIn(h, i - 249, i), lo250 = minIn(l, i - 249, i), pos250 = hi250 > lo250 ? (c[i] - lo250) / (hi250 - lo250) : 0.5;
    const pct = F.pct[i] || 0;
    const slope = (a, k, n = 1) => (a[k] - a[k - n]) / a[k - n];
    const ma20s = slope(ma20, i, 3), ma60s = i >= 65 ? slope(ma60, i, 5) : NaN_;
    const body = Math.abs(c[i] - o[i]), upSh = h[i] - Math.max(c[i], o[i]), dnSh = Math.min(c[i], o[i]) - l[i], amp = (h[i] - l[i]) / (c[i - 1] || c[i]);
    const ret = n => i >= n ? c[i] / c[i - n] - 1 : NaN_;
    const lvl = pos120 > 0.7 ? '高位' : pos120 < 0.3 ? '低位' : '中位';

    // 量价关系六大原则（附3：同样组合在高位/低位含义相反）
    const vTag = vr >= 1 ? '量增' : '量缩';
    const pTag = pct > 0.005 ? '价涨' : pct < -0.005 ? '价跌' : '价平';
    const VP = {
      '量增价涨': { 低位: '主力启动可跟进', 中位: '多头主动推升，趋势健康', 高位: '加速赶顶需谨慎' },
      '量缩价涨': { 低位: '筹码锁定，等补量', 中位: '惜售上行，留意背离', 高位: '虚涨背离，见顶预警不追' },
      '量增价跌': { 低位: '恐慌盘或挖坑震仓，等企稳', 中位: '抛压加重，看关键位', 高位: '主力派发，果断离场' },
      '量缩价跌': { 低位: '良性回调，等止跌', 中位: '自然回落，未破关键位可等', 高位: '无人接盘，继续看跌' },
      '量增价平': { 低位: '主力吸筹可关注', 中位: '换手分歧，看方向', 高位: '出货前兆，坚决清仓' },
      '量缩价平': { 低位: '磨底/方向选择前夕，观望', 中位: '交投清淡，观望', 高位: '下跌中继，回避' }
    };
    const vp = { key: vTag + pTag, level: lvl, text: VP[vTag + pTag][lvl] };

    // 主力四阶段模型
    let stage = '震荡', stageWhy = [];
    const bull = ma5[i] > ma10[i] && ma10[i] > ma20[i] && (isNaN(ma60[i]) || ma20[i] > ma60[i]);
    const distrib = pos120 > 0.8 && ((vr > 1.8 && Math.abs(pct) < 0.02) || (upSh > 2 * body && upSh / c[i] > 0.03) || (o[i] > c[i - 1] * 1.02 && c[i] < o[i] * 0.95));
    const lowsRise = i > 60 && minIn(l, i - 19, i) > minIn(l, i - 59, i - 20);
    let upVol = 0, dnVol = 0; for (let k = i - 19; k <= i; k++) { if (c[k] >= c[k - 1]) upVol += v[k]; else dnVol += v[k]; }
    if (distrib) { stage = '出货'; stageWhy.push('高位放量滞涨/长上影/高开低走，量顶天价不涨'); }
    else if (bull && ma20s > 0 && c[i] > ma20[i] && ret(20) > 0.08) {
      const shake = (amp > 0.08 && dnSh > body) || (ret(5) < -0.03 && c[i] > ma20[i] && vr < 1.5);
      if (shake) { stage = '洗盘'; stageWhy.push('主升途中振幅放大/回落未破20日线，量能未暴增'); }
      else { stage = '主升'; stageWhy.push('均线多头排列，20日线向上，沿5/10日线运行'); }
    }
    else if (ma20s < 0 && c[i] < ma20[i] && (isNaN(ma60[i]) || c[i] < ma60[i])) { stage = '下跌'; stageWhy.push('20日线向下且价在20/60日线下，任何超卖信号无效'); }
    else if (pos120 < 0.4 && lowsRise && upVol > dnVol * 1.1) { stage = '建仓'; stageWhy.push('低位横盘，低点抬高，上涨放量下跌缩量'); }
    else stageWhy.push('无明确阶段特征');

    // 520 战法
    const s520 = { golden: false, death: false, valid: false, confirmed: false, pullbackAdd: false, k: -1, text: '' };
    for (let k = i; k >= Math.max(1, i - 3); k--) {
      if (ma5[k - 1] <= ma20[k - 1] && ma5[k] > ma20[k]) { s520.golden = true; s520.k = k; break; }
      if (ma5[k - 1] >= ma20[k - 1] && ma5[k] < ma20[k]) { s520.death = true; s520.k = k; break; }
    }
    if (s520.golden) {
      const k = s520.k; s520.valid = (ma20[k] - ma20[k - 3]) / ma20[k - 3] >= -0.001;
      const crossVol = v[k] >= 1.2 * avgIn(v, k - 5, k - 1);
      s520.confirmed = s520.valid && k < i && c[k + 1] > o[k + 1] && c[k + 1] > c[k];
      s520.volOk = crossVol;
      s520.text = s520.valid ? (s520.confirmed ? '真金叉已确认（次日收阳且收盘高于金叉日）' : (k === i ? '金叉当日，等待次日确认' : '金叉后次日未确认，放弃')) : '20日线向下的金叉，多为假信号';
    } else if (s520.death) s520.text = '5日线下穿20日线死叉：卖出信号';
    if (!s520.golden && c[i] > ma20[i] && ma5[i] > ma20[i]) {
      let near = false; for (let k = i - 5; k < i; k++) if ((ma5[k] - ma20[k]) / ma20[k] < 0.015 && ma5[k] >= ma20[k]) near = true;
      if (near && ma5[i] > ma5[i - 1] && ma5[i - 1] <= ma5[i - 2]) { s520.pullbackAdd = true; s520.text = '5日线回踩20日线不破后再拐头：加仓信号'; }
    }

    // 20 日线拐头波段买点
    const turn = { turned: false, gold510: false, near510: false, first: false, second: false, bottomZone: pos250 < 0.4, text: '' };
    for (let k = i; k >= i - 4; k--) { const s1 = ma20[k] - ma20[k - 1], s0 = ma20[k - 1] - ma20[k - 2]; if (s1 > 0 && s0 <= 0) { turn.turned = true; turn.k = k; break; } }
    for (let k = i; k >= i - 2; k--) if (ma5[k - 1] <= ma10[k - 1] && ma5[k] > ma10[k]) turn.gold510 = true;
    turn.near510 = !turn.gold510 && ma5[i] < ma10[i] && ma5[i] >= ma10[i] * 0.995 && ma5[i] > ma5[i - 1];
    turn.first = pct >= 0.05 && vr >= 2 && c[i] >= maxIn(h, i - 59, i - 1) * 0.98 && turn.bottomZone;
    turn.second = ma20s > 0 && ((l[i] <= ma10[i] * 1.01 && c[i] >= ma10[i] * 0.99) || (l[i] <= ma20[i] * 1.01 && c[i] >= ma20[i] * 0.99)) && vr < 0.8 && (body / c[i] < 0.015 || c[i] > o[i]);
    turn.text = ma20s < 0 && !turn.turned ? '20日线向下：任何买点无效' : turn.first ? '第一买点：底部放量突破大阳' : turn.second ? '第二买点：回踩10/20日线缩量止跌' : turn.turned ? '20日线刚拐头向上' + (turn.gold510 ? '，5日线金叉10日线' : turn.near510 ? '，5/10日线即将金叉' : '') : '';

    // 涨停缩量回踩（修正方法）
    const zp = { hit: false, k: -1, half: NaN_, trigger: false, stop: NaN_, text: '' };
    for (let k = i - 1; k >= i - 3 && k > 0; k--) if (F.zt[k]) { zp.k = k; break; }
    if (zp.k > 0) {
      const k = zp.k; zp.half = F.yz[k] ? (c[k - 1] + c[k]) / 2 : (o[k] + c[k]) / 2;
      let shrink = true, hold = true, strong = true; for (let j = k + 1; j <= i; j++) { if (v[j] > v[k] * 0.75 && !(j === i)) shrink = false; if (l[j] < zp.half) hold = false; if (l[j] < o[k]) strong = false; }
      const stopK = Math.abs(c[i - 1] - o[i - 1]) / c[i - 1] < 0.015 || (Math.min(c[i - 1], o[i - 1]) - l[i - 1]) > Math.abs(c[i - 1] - o[i - 1]);
      zp.hit = shrink && hold; zp.strong = strong;
      zp.trigger = zp.hit && v[i] > v[i - 1] * 1.3 && c[i] > ma5[i] && c[i] > o[i] && i > k + 1 && stopK;
      zp.stop = minIn(l, k + 1, i) * 0.95;
      zp.text = !zp.hit ? (hold ? '回踩放量，不符合缩量条件' : '已破涨停阳半分位，按纪律放弃') : zp.trigger ? '止跌后再次放量上穿5日线：试错买点（5%~10%）' : '缩量回踩未破半分位，等待止跌K线与放量';
    }

    // 圆弧底 75A
    const arc = { hit: false, stage: '', neck: NaN_, bottom: NaN_, target: NaN_, r2: 0 };
    if (i >= 140) {
      const W = 120, a0 = i - W + 1; let Sx = 0, Sx2 = 0, Sx3 = 0, Sx4 = 0, Sy = 0, Sxy = 0, Sx2y = 0;
      for (let t = 0; t < W; t++) { const x = t / W, y = c[a0 + t]; Sx += x; Sx2 += x * x; Sx3 += x ** 3; Sx4 += x ** 4; Sy += y; Sxy += x * y; Sx2y += x * x * y; }
      const A = [[Sx4, Sx3, Sx2], [Sx3, Sx2, Sx], [Sx2, Sx, W]], B = [Sx2y, Sxy, Sy];
      const sol = E.solve(A, B);
      if (sol) {
        const [qa, qb, qc] = sol, vx = -qb / (2 * qa); let ssr = 0, sst = 0; const my = Sy / W;
        for (let t = 0; t < W; t++) { const x = t / W, f = qa * x * x + qb * x + qc; ssr += (c[a0 + t] - f) ** 2; sst += (c[a0 + t] - my) ** 2; }
        arc.r2 = 1 - ssr / sst; arc.neck = maxIn(h, a0, a0 + 24); arc.bottom = minIn(l, a0, i);
        const depth = (arc.neck - arc.bottom) / arc.neck;
        const vL = avgIn(v, a0, a0 + 39), vM = avgIn(v, a0 + 40, a0 + 79), vR = avgIn(v, a0 + 80, i);
        const ma75up = ma75[i] > ma75[i - 5];
        const shape = qa > 0 && vx > 0.3 && vx < 0.72 && arc.r2 > 0.62 && depth > 0.18 && vM < vL * 0.95 && vM * 1.15 < vR;
        if (shape) {
          arc.hit = true; arc.target = arc.neck + (arc.neck - arc.bottom);
          const brk = c[i] > arc.neck && v[i] >= 1.5 * v20 && c[i] > ma75[i];
          let brokeBefore = false; for (let k = i - 10; k < i; k++) if (c[k] > arc.neck) brokeBefore = true;
          if (brk) arc.stage = '稳健买点：放量突破颈线并站上75日线';
          else if (brokeBefore && Math.abs(l[i] / arc.neck - 1) < 0.03 && vr < 0.9) arc.stage = '回踩买点：突破后缩量回踩颈线不破';
          else if (c[i] > ma75[i] && ma75up && c[i] < arc.neck) arc.stage = '激进买点：右半部温和放量爬升，轻仓';
          else arc.stage = '形态构筑中，等待右侧确认';
          arc.stop = Math.max(arc.bottom, ma75[i] * 0.97);
        }
      }
    }

    // 多空博弈转折点 B 点
    const hi60 = maxIn(h, i - 59, i), dd = 1 - c[i] / hi60;
    const groundVol = v5 <= 0.6 * v60 || v[i - 1] <= minIn(v, i - 20, i - 2) * 1.05;
    const bp = { hit: dd >= 0.15 && dd <= 0.35 && groundVol && dnSh >= 1.5 * body && c[i] >= (h[i] + l[i]) / 2, dd, stop: l[i] * 0.995 };
    bp.text = bp.hit ? `回撤${(dd * 100).toFixed(0)}%后地量，长下影收回：B点试错（5%~10%）` : '';

    // 地量芝麻点 → 倍量红阳
    let ground = -1; for (let k = i - 1; k >= i - 3; k--) if (v[k] <= minIn(v, k - 20, k - 1) * 1.05) { ground = k; break; }
    const dlbl = { hit: ground > 0 && v[i] >= 2 * v[i - 1] && c[i] > o[i] && pct > 0 && ma5[i] >= ma5[i - 1] };

    // 弱转强（日线近似：昨日炸板/烂板，今日高开 2%~7% 且收阳）
    const yDiverge = F.zb[i - 1] || (upSh > 0 && (h[i - 1] - Math.max(c[i - 1], o[i - 1])) > 2 * Math.abs(c[i - 1] - o[i - 1]) && v[i - 1] > 1.5 * avgIn(v, i - 6, i - 2));
    const gap = o[i] / c[i - 1] - 1;
    const w2s = { hit: !!yDiverge && gap >= 0.02 && gap <= 0.07 && c[i] >= o[i], gap, weak: F.zt[i - 1] && gap < 0.005 && c[i] < c[i - 1] };

    // 老龙头异动
    let maxLbPast = 0, lastLbEnd = -1; for (let k = Math.max(1, i - 250); k < i - 10; k++) if (F.lb[k] > maxLbPast) { maxLbPast = F.lb[k]; lastLbEnd = k; }
    const oldDragon = { maxLb: maxLbPast, hit: maxLbPast >= 5 && c[i] > ma5[i] && v[i] >= 1.5 * v20 && pos120 < 0.55 && pct > 0 };

    // 老太太扶楼梯（5V10 触发）
    let downDays = 0; for (let k = i; k > i - 8 && c[k] < c[k - 1]; k--) downDays++;
    const dd10 = 1 - c[i] / maxIn(h, i - 9, i);
    const t5v10 = { hit: (downDays >= 5 || dd10 >= 0.10) && pos250 < 0.8, downDays, dd10 };

    // 锚定点与盈亏比
    const anchors = [];
    anchors.push({ name: '5日线', price: ma5[i] });
    anchors.push({ name: '20日线', price: ma20[i] });
    for (let k = i; k >= i - 10; k--) if (F.zb[k] || (v[k] >= 2 * avgIn(v, k - 5, k - 1) && (h[k] - Math.max(c[k], o[k])) > Math.abs(c[k] - o[k]))) { anchors.push({ name: '分歧日最低价(' + S.d[k].slice(5) + ')', price: l[k] }); break; }
    for (let k = i; k >= i - 20; k--) if ((F.pct[k] || 0) >= 0.05 && c[k] > o[k]) { anchors.push({ name: '突破阳半分位(' + S.d[k].slice(5) + ')', price: (o[k] + c[k]) / 2 }); break; }
    const below = anchors.filter(a => a.price < c[i] && a.price > c[i] * 0.9).sort((a, b) => b.price - a.price);
    let stop = below.length ? below[0] : null; const hardStop = c[i] * 0.93;
    if (!stop || stop.price < hardStop) stop = { name: '硬止损 -7%', price: hardStop };
    const res60 = []; for (let k = i - 59; k < i - 2; k++) if (k > 2 && h[k] >= maxIn(h, k - 3, k + 3) && h[k] > c[i] * 1.01) res60.push(h[k]);
    const target = res60.length ? Math.min(...res60) : NaN_;
    const rr = isFinite(target) ? (target - c[i]) / (c[i] - stop.price) : NaN_;

    // 汇总：模式内信号
    const sigs = [];
    if (s520.golden && s520.confirmed) sigs.push('520真金叉');
    if (s520.pullbackAdd) sigs.push('520回踩加仓');
    if (turn.first) sigs.push('波段第一买点');
    if (turn.second) sigs.push('波段第二买点');
    if (turn.turned && (turn.gold510 || turn.near510) && ma20s > 0) sigs.push('20日线拐头');
    if (zp.trigger) sigs.push('涨停缩量回踩');
    else if (zp.hit) sigs.push('涨停回踩观察');
    if (arc.hit && /买点/.test(arc.stage)) sigs.push('圆弧底75A');
    if (bp.hit) sigs.push('B点试错');
    if (dlbl.hit) sigs.push('地量倍量阳');
    if (w2s.hit) sigs.push('弱转强');
    if (oldDragon.hit) sigs.push('老龙异动');
    const risks = [];
    if (stage === '出货') risks.push('出货信号');
    if (s520.death) risks.push('520死叉');
    if (w2s.weak) risks.push('该强不强');
    if (stage === '下跌') risks.push('下跌趋势');
    if (vp.level === '高位' && (vp.key === '量增价平' || vp.key === '量增价跌' || vp.key === '量缩价涨')) risks.push('高位量价背离');

    return {
      i, date: S.d[i], close: c[i], pct, vr, pos120, pos250, lvl, ma: { ma5: ma5[i], ma10: ma10[i], ma20: ma20[i], ma60: ma60[i], ma75: ma75[i] }, ma20s, ma60s,
      ret5: ret(5), ret20: ret(20), ret60: ret(60), amp, lb: F.lb[i], zt: !!F.zt[i], zb: !!F.zb[i], dt: !!F.dt[i],
      vp, stage, stageWhy, s520, turn, zp, arc, bp, dlbl, w2s, oldDragon, t5v10, anchors, stop, target, rr, sigs, risks
    };
  };

  // 线性方程组（高斯消元，部分主元）
  E.solve = function (A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null;[M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  };

  // ---------- 情绪周期：全市场逐日统计 ----------
  // stocks: [{S, meta:{name,board,ind}, F}]，dates: 统计的交易日列表
  E.marketDaily = function (stocks, dates, opt = {}) {
    const D = dates.length, pos = new Map(dates.map((d, i) => [d, i]));
    const z = () => new Float64Array(D);
    const st = { n: z(), up: z(), down: z(), flat: z(), zt: z(), dt: z(), zb: z(), yz: z(), maxLb: z(), lb2: z(), lb3: z(), lb4: z(), lb5: z(), first: z(), yzt: z(), yztRet: z(), face: z(), promo: z(), yLb2: z(), yLb2Promo: z(), ret: z(), amt: z(), up5: z(), dn5: z() };
    const rets = dates.map(() => []), ztList = dates.map(() => []), dtList = dates.map(() => []), zbList = dates.map(() => []);
    const indDay = opt.withInd ? dates.map(() => new Map()) : null;
    for (const it of stocks) {
      const S = it.S, F = it.F;
      for (let k = 1; k < S.c.length; k++) {
        const di = pos.get(S.d[k]); if (di == null) continue;
        const r = F.pct[k]; if (!isFinite(r)) continue;
        st.n[di]++; rets[di].push(r); st.ret[di] += r; st.amt[di] += S.v[k] * (S.h[k] + S.l[k] + S.c[k]) / 3;
        if (r > 0) st.up[di]++; else if (r < 0) st.down[di]++; else st.flat[di]++;
        if (r >= 0.05) st.up5[di]++; if (r <= -0.05) st.dn5[di]++;
        if (F.zt[k]) {
          st.zt[di]++; const L = F.lb[k]; if (L > st.maxLb[di]) st.maxLb[di] = L;
          if (L === 1) st.first[di]++; else if (L === 2) st.lb2[di]++; else if (L === 3) st.lb3[di]++; else if (L === 4) st.lb4[di]++; else st.lb5[di]++;
          if (F.yz[k]) st.yz[di]++;
          ztList[di].push([S.code, L]);
        }
        if (F.dt[k]) { st.dt[di]++; dtList[di].push(S.code); }
        if (F.zb[k]) { st.zb[di]++; zbList[di].push(S.code); }
        if (F.zt[k - 1]) { st.yzt[di]++; st.yztRet[di] += r; if (r <= -0.05) st.face[di]++; if (F.zt[k]) st.promo[di]++; if (F.lb[k - 1] >= 2) { st.yLb2[di]++; if (F.zt[k]) st.yLb2Promo[di]++; } }
        if (indDay && it.meta && it.meta.ind) { const m = indDay[di]; let a = m.get(it.meta.ind); if (!a) m.set(it.meta.ind, a = [0, 0, 0, 0]); a[0] += r; a[1]++; if (F.zt[k]) a[2]++; a[3] = Math.max(a[3], F.zt[k] ? F.lb[k] : 0); }
      }
    }
    const out = [];
    for (let di = 0; di < D; di++) {
      const rs = rets[di].sort((a, b) => a - b), n = st.n[di];
      if (!n) continue;
      const row = { d: dates[di], n, up: st.up[di], down: st.down[di], flat: st.flat[di], zt: st.zt[di], dt: st.dt[di], zb: st.zb[di], yz: st.yz[di], maxLb: st.maxLb[di], first: st.first[di], lb2: st.lb2[di], lb3: st.lb3[di], lb4: st.lb4[di], lb5: st.lb5[di], up5: st.up5[di], dn5: st.dn5[di],
        yzt: st.yzt[di], prem: st.yzt[di] ? st.yztRet[di] / st.yzt[di] : NaN, face: st.face[di], faceRate: st.yzt[di] ? st.face[di] / st.yzt[di] : NaN, promoRate: st.yzt[di] ? st.promo[di] / st.yzt[di] : NaN,
        lb2Promo: st.yLb2[di] ? st.yLb2Promo[di] / st.yLb2[di] : NaN, zbRate: (st.zt[di] + st.zb[di]) ? st.zb[di] / (st.zt[di] + st.zb[di]) : NaN, ew: st.ret[di] / n, med: rs[Math.floor(n / 2)], amt: st.amt[di],
        ztList: ztList[di].sort((a, b) => b[1] - a[1]), dtList: dtList[di], zbList: zbList[di] };
      if (indDay) row.ind = [...indDay[di].entries()].map(([k, a]) => [k, a[0] / a[1], a[2], a[3], a[1]]);
      out.push(row);
    }
    return out;
  };

  // 情绪周期五阶段判定（按《野人哥交易实战笔记》下篇第二章标准）
  E.STAGES = {
    冰点: { pos: '0 或 ≤5%', act: '空仓观望，只盯首个有梯队的新题材首板做极轻仓试错', color: '#5b7fa6' },
    启动: { pos: '5%~10%', act: '轻仓试错模式内最先封板的先锋/潜在龙，不抢冷门无板块效应标的', color: '#c08a2b' },
    主升: { pos: '20%~40%（单票≤50%）', act: '黄金出手期：围绕主线真龙做首分歧低吸/弱转强确认', color: '#c0392b' },
    高潮: { pos: '持仓减至 20%~30%', act: '持仓者盛宴、持币者禁区：绝不追高，去弱留强分批减仓', color: '#8e44ad' },
    退潮: { pos: '0（空仓）', act: '无条件清仓，停止一切低吸和打板，管住手等下一个冰点', color: '#2e7d5b' },
    分歧: { pos: '≤10%（书中未单列，按试错仓）', act: '节点不清：持有或观望，不新建重仓', color: '#7f8c8d' }
  };
  E.classifyEmotion = function (rows) {
    const out = [];
    const pr = (arr, x) => { if (!arr.length) return 0.5; let k = 0; for (const a of arr) if (a <= x) k++; return k / arr.length; };
    for (let t = 0; t < rows.length; t++) {
      const r = rows[t], win = rows.slice(Math.max(0, t - 120), t + 1), prev = out[t - 1];
      const zts = win.map(x => x.zt), dts = win.map(x => x.dt);
      const upRatio = r.up / r.n;
      const maxLbPrev5 = Math.max(0, ...rows.slice(Math.max(0, t - 5), t).map(x => x.maxLb));
      const temp = Math.round(100 * (pr(zts, r.zt) * 0.22 + (1 - pr(dts, r.dt)) * 0.18 + pr(win.map(x => x.maxLb), r.maxLb) * 0.15 + pr(win.map(x => x.promoRate || 0), r.promoRate || 0) * 0.12 + (1 - pr(win.map(x => x.faceRate || 0), r.faceRate || 0)) * 0.12 + pr(win.map(x => x.prem || 0), r.prem || 0) * 0.11 + upRatio * 0.10));
      const why = [];
      let s = '分歧';
      const Q = (k, p) => quantile(win.map(x => x[k]).filter(isFinite), p);
      const face = r.faceRate || 0, prem = r.prem || 0, y = rows[t - 1];
      const heightLow = r.maxLb <= 3 || r.maxLb <= Q('maxLb', 0.15);
      const climax = r.zt >= Math.max(70, Q('zt', 0.85)) && upRatio >= 0.62 && prem >= Q('prem', 0.55) && r.maxLb >= 5;
      const ebb = face >= 0.3 || (r.maxLb <= maxLbPrev5 - 2 && (face >= 0.2 || prem < -0.005) && r.dt >= Q('dt', 0.6)) || (r.dt >= Q('dt', 0.9) && prem < 0);
      const ice = heightLow && (r.dt >= Math.max(10, Q('dt', 0.6)) || temp <= 25);
      const main = r.maxLb >= 4 && r.dt <= Q('dt', 0.55) && (r.promoRate || 0) >= Q('promoRate', 0.45) && face <= Q('faceRate', 0.6) && r.lb3 + r.lb4 + r.lb5 >= 3;
      const recentLow = out.slice(Math.max(0, t - 5), t).some(x => ['冰点', '退潮'].includes(x.s));
      const start = recentLow && y && r.dt < y.dt && r.zt > y.zt && r.first >= Q('first', 0.45);
      if (climax) { s = '高潮'; why.push(`涨停${r.zt}家处近半年高位，上涨占比${(upRatio * 100).toFixed(0)}%，昨日涨停溢价${pctS2(prem)}，最高${r.maxLb}板：板块批量涨停、后排补涨，防极致一致后的负反馈`); }
      else if (ebb) { s = '退潮'; why.push(`最高连板近5日${maxLbPrev5}板→今日${r.maxLb}板，昨日涨停今日大面率${pctP(r.faceRate)}（书中阈值30%），溢价${pctS2(prem)}，跌停${r.dt}家：龙头断板/被核、亏钱效应扩散`); }
      else if (ice) { s = '冰点'; why.push(`连板高度压至${r.maxLb}板，跌停${r.dt}家，情绪温度${temp}：混沌磨底，盯跌停收敛与首个有梯队的新题材`); }
      else if (main) { s = '主升'; why.push(`空间龙${r.maxLb}板，梯队（2板${r.lb2}/3板${r.lb3}/4板${r.lb4}/5板+${r.lb5}），跌停仅${r.dt}家，晋级率${pctP(r.promoRate)}：主线发酵`); }
      else if (start) { s = '启动'; why.push(`冰点/退潮后跌停减少至${r.dt}家，首板${r.first}家、涨停增至${r.zt}家：新周期试错`); }
      else why.push(`涨停${r.zt}、跌停${r.dt}、最高${r.maxLb}板，未满足任一阶段的硬性指标：节点不清`);
      out.push({ d: r.d, s, temp, why, upRatio });
    }
    return out;
  };
  const pctP = x => isFinite(x) ? (x * 100).toFixed(0) + '%' : '—';
  const pctS2 = x => isFinite(x) ? (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%' : '—';
  function quantile(a, q) { const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN; const p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); }
  E.quantile = quantile;

  // 连板晋级表：按昨日连板高度分组，观察今日封板/炸板/断板
  E.ladder = function (yRow, tRow, ztPrevMap) {
    // yRow.ztList: [[code, lb]] 昨日；tRow.ztList 今日；tRow.zbList 今日炸板
    const today = new Map(tRow.ztList), zb = new Set(tRow.zbList || []);
    const groups = new Map();
    for (const [code, L] of yRow.ztList) {
      const g = Math.min(L, 5); if (!groups.has(g)) groups.set(g, { h: g, total: 0, promo: [], broke: [], fail: [] });
      const G = groups.get(g); G.total++;
      if (today.has(code)) G.promo.push(code); else if (zb.has(code)) G.broke.push(code); else G.fail.push(code);
    }
    return [...groups.values()].sort((a, b) => b.h - a.h);
  };

  root.GSEngine = E;
  if (typeof module !== 'undefined') module.exports = E;
})(typeof window !== 'undefined' ? window : globalThis);
