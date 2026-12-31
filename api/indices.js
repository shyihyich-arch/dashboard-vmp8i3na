module.exports = async (req, res) => {
  /* 期貨 1m/5d Yahoo 回空，須 1mo/5m 才有整段線（實測 5877 點）；現貨/VIX 用 5d/1m。
     但 Yahoo 期貨棒延遲約 1 小時（2026-12-31 19:11 台北實測最後一根 18:04），
     盤前窗 17:00–22:30 線只走到左邊一小段、右邊全空白。
     修法：後端再抓 TradingView scanner 期貨即時價（瀏覽器端可能被擋，後端抓不受 CORS 限），
     以現在時間落點接上線尾，前結算價用 last-change_abs（Yahoo previousClose 是舊的、漲跌會算錯）。 */
  const syms = [['ES=F','SPF',1],['NQ=F','NDF',1],['YM=F','DJF',1],['^GSPC','SPX',0],['^IXIC','IXIC',0],['^DJI','DJI',0],['^VIX','VIX',0]];
  const out = { updated: Date.now(), quotes: {} };
  const cutoff = Date.now() - 4 * 86400000;
  const yahoo = Promise.all(syms.map(async ([sym, key, fut]) => {
    try {
      const q = fut ? '?interval=5m&range=1mo&includePrePost=true' : '?interval=1m&range=5d&includePrePost=true';
      const u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + q;
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const d = await r.json();
      const result = d.chart.result[0], m = result.meta;
      const ts = result.timestamp || [], qq = result.indicators.quote[0] || {}, cl = qq.close || [], vol = qq.volume || [];
      /* 第三欄成交量：前端三指數格畫量柱（像台指期） */
      out[key] = ts.map((t, i) => cl[i] && t * 1000 >= cutoff ? [t * 1000, Math.round(cl[i] * 100) / 100, Math.round(vol[i] || 0)] : null).filter(Boolean);
      const last = m.regularMarketPrice, prev = m.previousClose || m.chartPreviousClose;
      if (last && prev) out.quotes[key] = { last: Math.round(last*100)/100, prev: Math.round(prev*100)/100,
        chg: Math.round((last-prev)*100)/100, pct: Math.round((last-prev)/prev*10000)/100,
        t: (m.regularMarketTime || Math.floor(Date.now()/1000)) * 1000 };
    } catch (e) { out[key] = out[key] || []; }
  }));
  const tvMap = { 'CME_MINI:ES1!': 'SPF', 'CME_MINI:NQ1!': 'NDF', 'CBOT_MINI:YM1!': 'DJF' };
  const tv = async () => {
    try {
      const r = await fetch('https://scanner.tradingview.com/global/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({
          symbols: { tickers: Object.keys(tvMap) },
          columns: ['close', 'change', 'change_abs']
        })
      });
      const d = await r.json();
      const now = Date.now();
      (d.data || []).forEach(row => {
        const key = tvMap[row.s];
        if (!key || !row.d) return;
        const last = row.d[0], pct = row.d[1], chg = row.d[2];
        if (!(last > 0) || !isFinite(chg)) return;
        out.quotes[key] = { last: Math.round(last*100)/100,
          prev: Math.round((last-chg)*100)/100,
          chg: Math.round(chg*100)/100,
          pct: Math.round(pct*100)/100, t: now, live: 1 };
      });
    } catch (e) { /* TV 掛掉就退回 Yahoo 延遲報價，不整包失敗 */ }
  };
  await yahoo; await tv(); /* TV 即時價必須最後寫，平行跑會被較慢的 Yahoo 延遲報價蓋掉 */
  /* 即時價落點接線尾：線走到現在位置，不停在延遲棒的左邊短段 */
  ['SPF','NDF','DJF'].forEach(key => {
    const q = out.quotes[key];
    if (!q || !q.live) return;
    out[key] = out[key] || [];
    const lastBar = out[key][out[key].length - 1];
    if (!lastBar || q.t > lastBar[0]) out[key].push([q.t, q.last]);
  });
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=120');
  res.status(200).json(out);
};
