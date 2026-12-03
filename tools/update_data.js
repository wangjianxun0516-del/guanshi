#!/usr/bin/env node
/* 观势 · 每日数据更新（GitHub Actions 在每个交易日收盘后运行）
   读取腾讯公开日K → 生成
     data/kinc.json  快照之后全市场每只股票的日K（网页打开时接在快照后面）
     data/fresh.json 快照之后每天的情绪周期统计（涨停/跌停/炸板/连板/晋级率…）与指数日K
   只读取公开行情，不需要任何账号或密钥。 */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const E = require('./engine.js');
const ROOT = path.resolve(__dirname, '..');
const rd = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const sym = c => (/^(92|4|8)/.test(c) ? 'bj' : /^[69]/.test(c) ? 'sh' : 'sz') + c;
const fetchFn = process.env.GS_MOCK ? require(process.env.GS_MOCK) : (u, o) => fetch(u, o).then(r => r.text());

async function get(url, tries = 3) {
  let last;
  for (let k = 0; k < tries; k++) {
    try { const t = await fetchFn(url, { headers: { 'User-Agent': UA, Referer: 'https://gu.qq.com/' } }); if (/501错误|访问被拦截/.test(t)) throw new Error('WAF'); return t; }
    catch (e) { last = e; await sleep(1000 * (k + 1)); }
  }
  throw last;
}
const parseJ = t => JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
async function kline(s, n, fq) {
  const urls = [`https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${s},day,,,${n},${fq}`, `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${s},day,,,${n},${fq}`];
  let last;
  for (const u of urls) {
    try { const j = parseJ(await get(u)); const d = j.data && j.data[s], rows = d && (d.qfqday || d.day); if (rows && rows.length) return rows; last = new Error('无数据'); }
    catch (e) { last = e; }
  }
  throw last;
}
// 快照序列 + 新日K（遇到除权除息按“昨收/前收”比例前复权历史）
function merge(S0, add) {
  const n0 = S0 ? S0.c.length : 0, n = n0 + add.length, S = { code: S0 ? S0.code : '', d: S0 ? S0.d.slice() : [] };
  ['o', 'h', 'l', 'c', 'v'].forEach(k => { const a = new Float64Array(n); if (S0) a.set(S0[k]); S[k] = a; });
  let i = n0;
  for (const r of add) {
    const pc = r[6], pv = S.c[i - 1];
    if (pc > 0 && pv > 0 && Math.abs(pc - pv) > 0.0151 && Math.abs(pc / pv - 1) > 0.001) { const f = pc / pv; for (let j = 0; j < i; j++) { S.o[j] *= f; S.h[j] *= f; S.l[j] *= f; S.c[j] *= f; } }
    S.d.push(r[0]); S.o[i] = r[1]; S.h[i] = r[2]; S.l[i] = r[3]; S.c[i] = r[4]; S.v[i] = r[5]; i++;
  }
  return S;
}
const round = (v, k = 4) => typeof v === 'number' ? (isFinite(v) ? Math.round(v * 10 ** k) / 10 ** k : null) : v;

(async () => {
  const t0 = Date.now();
  const st = rd('data/stocks.json'), ci = Object.fromEntries(st.cols.map((c, i) => [c, i]));
  const snap = st.asOf, cal = st.calendar;
  const list = st.rows.filter(r => r[ci.status] === 'active').map(r => ({ code: r[ci.code], name: r[ci.name], board: r[ci.board], ind: r[ci.ind], chunk: r[ci.chunk], last: r[ci.last] }));
  // 1) 交易日历与指数
  const idx = {};
  for (const s of ['sh000001', 'sz399001', 'sz399006', 'sh000688']) { try { idx[s] = (await kline(s, 320, '')).map(x => [x[0], +x[1], +x[2], +x[3], +x[4], +x[5]]); } catch (e) { console.warn('指数失败', s, e.message); } }
  if (!idx.sh000001) throw new Error('无法读取上证指数，放弃本次更新');
  const bj = new Date(Date.now() + 8 * 3600e3), today = bj.toISOString().slice(0, 10), hm = bj.getUTCHours() * 100 + bj.getUTCMinutes();
  const days = idx.sh000001.map(r => r[0]).filter(d => d > snap && (d < today || hm >= 1505));
  if (!days.length) { console.log('没有新的已收盘交易日'); return; }
  const L = days[days.length - 1], N = days.length + 6, dayIdx = new Map(days.map((d, i) => [d, i]));
  console.log('快照', snap, '→ 更新到', L, `（${days.length} 个交易日，${list.length} 只股票）`);
  // 2) 全市场日K：两个接口各 3 路并发，温和限速
  const rowsBy = new Map(), queue = list.slice(); let fail = 0, k = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const m = queue.shift();
      try { rowsBy.set(m.code, await kline(sym(m.code), N, 'qfq')); } catch { fail++; }
      if (++k % 500 === 0) console.log(`  ${k}/${list.length}`);
      await sleep(80);
    }
  }));
  console.log('日K读取完成', rowsBy.size, '只，失败', fail, '只');
  if (rowsBy.size < list.length * 0.8) throw new Error('读取成功率太低，放弃本次更新（避免写入残缺数据）');
  // 3) kinc.json：[日序号, 开, 高, 低, 收, 成交量(股), 昨收] × N
  const rowsOut = {}, addBy = new Map();
  for (const m of list) {
    const rows = rowsBy.get(m.code); if (!rows) continue;
    const mult = /^68[89]/.test(m.code) ? 1 : 100, a = [], add = []; let prev = NaN;
    for (const r of rows) {
      const d = r[0], o = +r[1], c = +r[2], h = +r[3], l = +r[4], v = Math.round(+r[5] * mult);
      if (d <= snap || !dayIdx.has(d)) { prev = c; continue; }
      if (!(c > 0)) continue;
      const pc = isFinite(prev) ? prev : 0; a.push(dayIdx.get(d), o, h, l, c, v, pc); add.push([d, o, h, l, c, v, pc]); prev = c;
    }
    if (a.length) { rowsOut[m.code] = a; addBy.set(m.code, add); }
  }
  fs.writeFileSync(path.join(ROOT, 'data/kinc.json'), JSON.stringify({ v: 1, asOf: L, from: snap, days, n: Object.keys(rowsOut).length, at: new Date().toISOString(), rows: rowsOut }));
  // 4) fresh.json：快照 + 新日K → 每个新交易日的情绪统计（与网页同一算法）
  const chunks = new Map();
  const loadChunk = c => { if (!chunks.has(c)) { const txt = fs.readFileSync(path.join(ROOT, `market/c${String(c).padStart(2, '0')}.txt`), 'utf8').trim(); chunks.set(c, E.decodeGS1(new Uint8Array(zlib.gunzipSync(Buffer.from(txt, 'base64'))), cal)); } return chunks.get(c); };
  const items = [];
  for (const m of list) {
    const S0 = m.chunk >= 0 ? loadChunk(m.chunk).get(m.code) : null, add = addBy.get(m.code) || [];
    if (!S0 && !add.length) continue;
    const S = merge(S0, add); S.code = m.code; if (S.c.length < 2) continue;
    const meta = { name: m.name, board: m.board, ind: m.ind }, isNew = S.d.length < 290 && S.d[0] > '2025-07-23';
    items.push({ S, meta, F: E.flags(S, meta, isNew), code: m.code });
  }
  const daily = E.marketDaily(items, days).map(r => { const o = {}; for (const k in r) o[k] = Array.isArray(r[k]) ? r[k] : round(r[k]); return o; });
  let old = {}; try { old = rd('data/fresh.json'); } catch { }
  const idxOut = {}; for (const s in idx) idxOut[s] = idx[s].filter(r => r[0] > snap);
  fs.writeFileSync(path.join(ROOT, 'data/fresh.json'), JSON.stringify({ asOf: L, fetchedAt: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16) + '+08:00', note: `腾讯公开日线（前复权）全市场 ${rowsBy.size} 只，每日收盘后自动更新`, daily, fac: old.fac || { d: [], MKT: [], SMB: [], HML: [], MOM: [] }, screen: {}, idx: idxOut }));
  console.log('完成：', L, '用时', ((Date.now() - t0) / 1000).toFixed(0), '秒');
})().catch(e => { console.error('更新失败：', e.message); process.exit(1); });
