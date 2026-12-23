// Cloudflare Pages Functions 用的 API 代理（取代開發時的 proxy.conf.json）
// 只允許畫面真的會用到的網址，避免被當成開放代理亂用。
// 改這裡要一起改 wordpress/twse-screener/twse-screener.php，測試會檢查兩邊相同

export const SOURCES = {
  'twse-api': {
    host: 'https://openapi.twse.com.tw',
    paths: /^\/v1\/(opendata\/(t187ap14_L|t187ap03_L)|exchangeReport\/(STOCK_DAY_ALL|FMTQIK))$/,
  },
  'twse-data': {
    host: 'https://www.twse.com.tw',
    paths: /^\/rwd\/zh\/fund\/T86\?date=\d{8}&selectType=ALL&response=json$/,
  },
  'yahoo-api': {
    host: 'https://query1.finance.yahoo.com',
    paths: /^\/v8\/finance\/chart\/[0-9A-Z]{4,6}\.TWO?\?interval=1d&period1=\d{9,10}&period2=\d{9,10}$/,
  },
};

// public/_headers 對這裡的回應無效，所以標頭要自己加
const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
};

const fail = (error, status) =>
  new Response(JSON.stringify({ error }), { status, headers: { ...HEADERS, 'cache-control': 'no-store' } });

export async function proxy({ request }, src) {
  // 瀏覽器會自動標明請求從哪個網站發出；別的網站借用就拒絕
  if (/^(cross|same)-site$/.test(request.headers.get('sec-fetch-site') ?? '')) {
    return fail('只限本站使用', 403);
  }

  const url = new URL(request.url);
  // /twse-api/v1/... → /v1/...
  const path = url.pathname.slice(src.length + 1) + url.search;
  const source = SOURCES[src];
  if (!source || !source.paths.test(path)) return fail('不允許的路徑', 403);

  let res;
  try {
    res = await fetch(source.host + path, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      redirect: 'manual', // 不跟著轉址，避免被帶到白名單以外的網站
      // Cloudflare 邊緣快取 10 分鐘，減少打外部 API 的次數
      cf: { cacheTtl: 600, cacheEverything: true },
    });
  } catch {
    return fail('連不到外部 API', 502);
  }
  if (!res.ok) return fail(`外部 API 回應 ${res.status}`, res.status === 404 ? 404 : 502);

  return new Response(res.body, { headers: { ...HEADERS, 'cache-control': 'public, max-age=600' } });
}
