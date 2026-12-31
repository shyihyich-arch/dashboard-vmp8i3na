module.exports = async (req, res) => {
  /* Robinhood 24_5 逐分鐘整段歷史後端直抓 + CNBC 合併帶分鐘棒補齊。
     2026-12-31 盤前實測（美東 04:00–06:20）：Robinhood 只回 DX 2 個成交分鐘／600 股、
     AGNC 12 分鐘／7,990 股；CNBC 合併帶 DX 9 分鐘／10,629 股、AGNC 15 分鐘／14,565 股，
     與 TradingView premarket_volume（DX 10,594、AGNC 14,055）互證。Robinhood 延長盤
     不是合併帶全量，單靠它線會缺點、量會少報。CNBC 盤前分鐘棒為真分鐘量；
     盤後／夜盤 CNBC 量是聚合累計（實測 NVDA 盤後加總 54 億股），故盤後只補價格點、
     不補量，夜盤不覆蓋。瀏覽器經 corsproxy/allorigins 常失敗，後端抓不受 CORS 限，
     CDN 快取 30 秒。回傳 Robinhood 原格式（已合併），前端 applyRhHistory 直接吃。 */
  const SYMS = ['NVDY', 'CHPY', 'DX', 'AGNC', 'NVDA'];
  const etParts = (ms) => {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).forEach((x) => { p[x.type] = parseInt(x.value, 10); });
    return p;
  };
  const ds = (y, mo, d) => {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    const f = (n) => ('0' + n).slice(-2);
    return dt.getUTCFullYear() + f(dt.getUTCMonth() + 1) + f(dt.getUTCDate());
  };
  try {
    const u = 'https://api.robinhood.com/quotes/historicals/?symbols=' + SYMS.join(',') +
      '&interval=minute&span=day&bounds=24_5';
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const d = await r.json();
    if (!d || !Array.isArray(d.results) || !d.results.length) throw new Error('empty');

    /* CNBC 1 分鐘棒（合併帶）：起訖美東前 2 日至明日，涵蓋 Robinhood 24 小時窗 */
    const now = etParts(Date.now());
    const start = ds(now.year, now.month, now.day - 2) + '000000';
    const end = ds(now.year, now.month, now.day + 1) + '235959';
    const cnbc = {};
    await Promise.all(SYMS.map(async (sym) => {
      try {
        const cr = await fetch('https://ts-api.cnbc.com/harmony/app/bars/' + sym +
          '/1M/' + start + '/' + end + '/adjusted/EST5EDT.json',
          { headers: { 'User-Agent': 'Mozilla/5.0', 'Origin': 'https://stock.9527moto.com' } });
        const cd = await cr.json();
        const bars = (cd && cd.barData && cd.barData.priceBars) || [];
        const map = {};
        bars.forEach((b) => {
          const t = parseFloat(b.tradeTimeinMills);
          const vol = parseFloat(b.volume) || 0;
          const close = parseFloat(b.close);
          if (!isFinite(t) || !(vol > 0) || !(close > 0)) return;
          map[Math.floor(t / 60000) * 60000] = { close, open: parseFloat(b.open) || close,
            high: parseFloat(b.high) || close, low: parseFloat(b.low) || close, vol };
        });
        cnbc[sym] = map;
      } catch (e) { cnbc[sym] = {}; }
    }));

    d.results.forEach((row) => {
      const map = cnbc[row.symbol] || {};
      const hist = (row.historicals || []).slice().sort((a, b) =>
        Date.parse(a.begins_at) - Date.parse(b.begins_at));
      row.historicals = hist;
      let lastClose = null; /* 本時段最後成交價：補格分鐘沿用，不斜連、不跳回舊價 */
      let lastSess = null;
      hist.forEach((h) => {
        const t = Date.parse(h.begins_at || '');
        if (!isFinite(t)) return;
        const p = etParts(t);
        const mins = p.hour * 60 + p.minute;
        const sess = (mins >= 240 && mins < 570) ? 'pre'
          : (mins >= 960 && mins < 1200) ? 'post' : 'other';
        if (sess !== lastSess) { lastSess = sess; lastClose = null; }
        const cb = map[Math.floor(t / 60000) * 60000];
        if (cb && sess === 'pre') {
          /* 盤前：CNBC 合併帶成交分鐘覆蓋（價＋真分鐘量） */
          h.open_price = String(cb.open); h.close_price = String(cb.close);
          h.high_price = String(cb.high); h.low_price = String(cb.low);
          h.volume = cb.vol; h.interpolated = false;
          lastClose = cb.close;
        } else if (cb && sess === 'post' && h.interpolated) {
          /* 盤後：只補價格點（CNBC 量為聚合累計，不入量） */
          h.open_price = String(cb.open); h.close_price = String(cb.close);
          h.high_price = String(cb.high); h.low_price = String(cb.low);
          h.volume = 0; h.interpolated = false;
          lastClose = cb.close;
        } else if (!h.interpolated && (parseFloat(h.volume) || 0) > 0) {
          lastClose = parseFloat(h.close_price);
        } else if (h.interpolated && lastClose != null && sess !== 'other') {
          /* 補格分鐘沿用本時段最後成交價走平（含 CNBC 補入的成交） */
          h.open_price = String(lastClose); h.close_price = String(lastClose);
          h.high_price = String(lastClose); h.low_price = String(lastClose);
        }
      });
    });

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=120');
    res.status(200).json(d);
  } catch (e) {
    res.status(502).json({ results: [] });
  }
};
