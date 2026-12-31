module.exports = async (req, res) => {
  /* Robinhood 24_5 逐分鐘整段歷史後端直抓：瀏覽器經 corsproxy/allorigins
     常失敗，退回稀疏源時盤前線只剩幾個成交點斜連成怪折線。
     後端抓不受 CORS 限，CDN 快取 30 秒。回傳 RH 原格式，前端 applyRhHistory 直接吃。 */
  try {
    const u = 'https://api.robinhood.com/quotes/historicals/?symbols=NVDY,CHPY,DX,AGNC,NVDA&interval=minute&span=day&bounds=24_5';
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const d = await r.json();
    if (!d || !Array.isArray(d.results) || !d.results.length) throw new Error('empty');
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=120');
    res.status(200).json(d);
  } catch (e) {
    res.status(502).json({ results: [] });
  }
};
