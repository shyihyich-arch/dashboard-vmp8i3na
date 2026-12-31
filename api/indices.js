module.exports = async (req, res) => {
  const syms = [['ES=F','SPF'],['NQ=F','NDF'],['YM=F','DJF'],['^GSPC','SPX'],['^IXIC','IXIC'],['^DJI','DJI'],['^VIX','VIX']];
  const out = { updated: Date.now(), quotes: {} };
  await Promise.all(syms.map(async ([sym, key]) => {
    try {
      const u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=1m&range=5d&includePrePost=true';
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const d = await r.json();
      const result = d.chart.result[0], m = result.meta;
      const ts = result.timestamp || [], cl = (result.indicators.quote[0] || {}).close || [];
      out[key] = ts.map((t, i) => cl[i] ? [t * 1000, Math.round(cl[i] * 100) / 100] : null).filter(Boolean);
      const last = m.regularMarketPrice, prev = m.previousClose || m.chartPreviousClose;
      if (last && prev) out.quotes[key] = { last: Math.round(last*100)/100, prev: Math.round(prev*100)/100,
        chg: Math.round((last-prev)*100)/100, pct: Math.round((last-prev)/prev*10000)/100,
        t: (m.regularMarketTime || Math.floor(Date.now()/1000)) * 1000 };
    } catch (e) { out[key] = out[key] || []; }
  }));
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.status(200).json(out);
};
