module.exports = async (req, res) => {
  const urls = [
    'https://query1.finance.yahoo.com/v8/finance/chart/TWD=X?interval=1m&range=1d',
    'https://query2.finance.yahoo.com/v8/finance/chart/TWD=X?interval=1m&range=1d',
    'https://open.er-api.com/v6/latest/USD'
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) continue;
      const d = await r.json();
      let rate = d && d.rates && d.rates.TWD;
      if (!rate && d.chart && d.chart.result && d.chart.result[0])
        rate = d.chart.result[0].meta.regularMarketPrice;
      if (rate > 20 && rate < 45) {
        res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
        return res.status(200).json({ rates: { TWD: rate }, updated: Date.now() });
      }
    } catch (e) {}
  }
  return res.status(502).json({ error: 'fx unavailable' });
};
