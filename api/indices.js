module.exports = async (req, res) => {
  /* 期貨 1m/5d Yahoo 回空，須 1mo/5m 才有整段線（實測 5877 點）；現貨/VIX 用 5d/1m */
  const syms = [['ES=F','SPF',1],['NQ=F','NDF',1],['YM=F','DJF',1],['^GSPC','SPX',0],['^IXIC','IXIC',0],['^DJI','DJI',0],['^VIX','VIX',0]];
  const out = { updated: Date.now(), quotes: {} };
  const cutoff = Date.now() - 4 * 86400000;
  await Promise.all(syms.map(async ([sym, key, fut]) => {
    try {
      const q = fut ? '?interval=5m&range=1mo&includePrePost=true' : '?interval=1m&range=5d&includePrePost=true';
      const u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + q;
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const d = await r.json();
      const result = d.chart.result[0], m = result.meta;
      const ts = result.timestamp || [], cl = (result.indicators.quote[0] || {}).close || [];
      out[key] = ts.map((t, i) => cl[i] && t * 1000 >= cutoff ? [t * 1000, Math.round(cl[i] * 100) / 100] : null).filter(Boolean);
      const last = m.regularMarketPrice, prev = m.previousClose || m.chartPreviousClose;
      if (last && prev) out.quotes[key] = { last: Math.round(last*100)/100, prev: Math.round(prev*100)/100,
        chg: Math.round((last-prev)*100)/100, pct: Math.round((last-prev)/prev*10000)/100,
        t: (m.regularMarketTime || Math.floor(Date.now()/1000)) * 1000 };
    } catch (e) { out[key] = out[key] || []; }
  }));
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.status(200).json(out);
};
