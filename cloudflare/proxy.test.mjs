// 執行：npm run test:scripts（假的外部 API，不會真的連線）
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, test } from 'node:test';
import { yahooHistoryQuery } from '../src/app/@service/triple-signal.ts';
import { proxy, SOURCES } from './proxy.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

/** 送一個請求給代理，回傳結果和真正連出去的網址 */
async function call(path, { headers, upstream = () => new Response('[]') } = {}) {
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(url);
    return upstream(url, init);
  };
  const src = path.split('/')[1];
  const res = await proxy({ request: new Request(`https://site.test${path}`, { headers }) }, src);
  return { status: res.status, headers: res.headers, urls };
}

const QUOTE = `/yahoo-api/v8/finance/chart/2330.TW?${yahooHistoryQuery()}`;

test('畫面會用到的網址都能通過，並轉到正確的網站', async () => {
  const ok = {
    '/twse-api/v1/exchangeReport/STOCK_DAY_ALL': 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL',
    '/twse-api/v1/exchangeReport/FMTQIK': 'https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK',
    '/twse-api/v1/opendata/t187ap03_L': 'https://openapi.twse.com.tw/v1/opendata/t187ap03_L',
    '/twse-api/v1/opendata/t187ap14_L': 'https://openapi.twse.com.tw/v1/opendata/t187ap14_L',
    '/twse-data/rwd/zh/fund/T86?date=20261223&selectType=ALL&response=json':
      'https://www.twse.com.tw/rwd/zh/fund/T86?date=20261223&selectType=ALL&response=json',
    [QUOTE]: `https://query1.finance.yahoo.com/v8/finance/chart/2330.TW?${yahooHistoryQuery()}`,
  };
  for (const [path, target] of Object.entries(ok)) {
    const r = await call(path, { headers: { 'sec-fetch-site': 'same-origin' } });
    assert.deepEqual([r.status, r.urls], [200, [target]], path);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('其他網址一律拒絕，而且不會連出去', async () => {
  const bad = [
    '/yahoo-api/v7/finance/quote?symbols=2330.TW',
    '/yahoo-api//evil.test/v8/finance/chart/2330.TW',
    '/yahoo-api/@evil.test/v8/finance/chart/2330.TW',
    '/yahoo-api/v8/finance/chart/2330.TW%0d%0aHost:evil.test',
    `${QUOTE}&x=1`,
    '/twse-api/v1/exchangeReport/STOCK_DAY_ALL?x=1',
    '/twse-data/rwd/zh/fund/T86?date=20261223&selectType=ALL&response=html',
  ];
  for (const path of bad) {
    const r = await call(path);
    assert.deepEqual([r.status, r.urls], [403, []], path);
  }
});

test('別的網站借用就拒絕；直接在網址列打開可以', async () => {
  assert.deepEqual((await call(QUOTE, { headers: { 'sec-fetch-site': 'cross-site' } })).urls, []);
  assert.equal((await call(QUOTE, { headers: { 'sec-fetch-site': 'none' } })).status, 200);
});

test('外部 API 轉址時不跟過去，回報錯誤且不快取', async () => {
  let redirect;
  const upstream = (_, init) => {
    redirect = init.redirect;
    return new Response(null, { status: 302, headers: { location: 'https://evil.test/' } });
  };
  const r = await call(QUOTE, { upstream });
  assert.deepEqual([redirect, r.status, r.headers.get('cache-control')], ['manual', 502, 'no-store']);
});

test('WordPress 外掛的白名單和這裡相同', async () => {
  const php = await readFile(new URL('../wordpress/twse-screener/twse-screener.php', import.meta.url), 'utf8');
  for (const [src, { host, paths }] of Object.entries(SOURCES)) {
    const pattern = `'#${paths.source.replaceAll('\\/', '/')}#D'`; // D：結尾不接受多一個換行
    assert.ok(php.includes(`'${src}'`) && php.includes(host) && php.includes(pattern), `${src} 不一致：${pattern}`);
  }
});
