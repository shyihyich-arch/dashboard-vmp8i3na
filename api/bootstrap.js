module.exports = async (req, res) => {
  /* 開頁快速同步（2027-01-01 重做）：舊版開頁同時由瀏覽器直打
     Webull/CNBC/騰訊/東財/Nasdaq/Robinhood/鉅亨等十幾個外部來源，
     任一被 CORS/網路擋住或慢，總覽就停在內建舊價＋「同步中」，
     看門狗只改文字不補數字。改由自家後端一次抓齊五檔現價＋昨收
     ＋延長盤價＋匯率，小封包回前端先把總覽/配置/行情磚填好，
     整段走線與買賣簿再背景補。CDN 快取 15 秒。 */
  const SYMS = ['NVDY', 'CHPY', 'DX', 'AGNC', 'NVDA'];
  const num = (v) => {
    const n = parseFloat(String(v == null ? '' : v).replace(/[$,%\s]/g, ''));
    return isFinite(n) && n > 0 ? n : null;
  };
  const getJson = async (url, ms) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 6000);
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Origin': 'https://stock.9527moto.com' },
        signal: ctrl.signal
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  };
  const quotes = {};
  let source = '';
  const cnbc = (async () => {
    const u = 'https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=' +
      encodeURIComponent(SYMS.join('|')) + '&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json';
    const d = await getJson(u, 6000);
    const rows = (d && d.FormattedQuoteResult && d.FormattedQuoteResult.FormattedQuote) || [];
    rows.forEach((q) => {
      if (!q || SYMS.indexOf(q.symbol) < 0) return;
      const ext = q.ExtendedMktQuote || {};
      const last = num(q.last), prev = num(q.previous_day_closing);
      if (!last && !prev) return;
      quotes[q.symbol] = {
        last, prev,
        t: Date.parse(q.last_time || '') || null,
        ext: num(ext.last),
        extT: Date.parse(ext.last_time || '') || null,
        open: num(q.open), high: num(q.high), low: num(q.low),
        vol: num(q.volume)
      };
    });
    if (Object.keys(quotes).length) source = 'cnbc';
  })().catch(() => {});
  const fxJob = (async () => {
    for (const u of [
      'https://query1.finance.yahoo.com/v8/finance/chart/TWD=X?interval=1m&range=1d',
      'https://query2.finance.yahoo.com/v8/finance/chart/TWD=X?interval=1m&range=1d',
      'https://open.er-api.com/v6/latest/USD'
    ]) {
      try {
        const d = await getJson(u, 5000);
        let rate = d && d.rates && d.rates.TWD;
        if (!rate && d.chart && d.chart.result && d.chart.result[0])
          rate = d.chart.result[0].meta.regularMarketPrice;
        if (rate > 20 && rate < 45) return rate;
      } catch (e) {}
    }
    return null;
  })();
  await cnbc;
  /* CNBC 缺哪檔，Yahoo chart 補哪檔（現價＋前收），不整包失敗 */
  const missing = SYMS.filter((s) => !quotes[s] || !quotes[s].last || !quotes[s].prev);
  if (missing.length) {
    await Promise.all(missing.map(async (sym) => {
      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        try {
          const d = await getJson('https://' + host + '/v8/finance/chart/' +
            encodeURIComponent(sym) + '?interval=1m&range=1d&includePrePost=true', 6000);
          const r = d.chart.result[0], m = r.meta || {};
          const closes = ((r.indicators.quote[0] || {}).close || []).filter(Boolean);
          const last = num(m.regularMarketPrice) || (closes.length ? closes[closes.length - 1] : null);
          const prev = num(m.previousClose) || num(m.chartPreviousClose);
          if (!last && !prev) continue;
          const old = quotes[sym] || {};
          quotes[sym] = {
            last: old.last || last, prev: old.prev || prev,
            t: old.t || (m.regularMarketTime ? m.regularMarketTime * 1000 : null),
            ext: old.ext || null, extT: old.extT || null,
            open: old.open || num(m.regularMarketOpen),
            high: old.high || num(m.regularMarketDayHigh),
            low: old.low || num(m.regularMarketDayLow),
            vol: old.vol || num(m.regularMarketVolume)
          };
          if (!source) source = 'yahoo';
          return;
        } catch (e) {}
      }
    }));
  }
  const fx = await fxJob;
  if (!Object.keys(quotes).length && !fx) {
    return res.status(502).json({ error: 'bootstrap unavailable', updated: Date.now() });
  }
  res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=120');
  res.status(200).json({ quotes, fx, source, updated: Date.now() });
};
