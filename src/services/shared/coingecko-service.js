'use strict';

/**
 * CoinGecko service.
 *
 * All upstream calls go through `getCachedOrFetch`:
 *   short-term cache hit → return,
 *   miss → fetch + save short-term,
 *   fetch error → fall back to a long-term cache entry if any.
 *
 * Quirks:
 *   - Free-tier history is capped at `MAX_DAYS_FREE_TIER = 365`.
 *   - `days: 'ytd'` resolves to a fresh "days since Jan 1" count per call.
 *   - `getExchangeRates` re-bases CoinGecko's BTC-denominated rates onto USD.
 */

const http = require('axios');
const repository = require('../../repositories/shared/coingecko-repository');
const { providerCall } = require('../../infrastructure/providers/provider-client');
const { toSafeError } = require('../../infrastructure/log-redaction');

const { readCachedQuotes, setCachedQuotes } = require('../../infrastructure/cache/price-cache');
const {
  LOCK_POLL_MS,
  tryLock,
  releaseLock,
  getCacheKey,
} = require('../../infrastructure/cache/cache-helper');
const { sleep } = require('../../infrastructure/rate-limiting/rate-limiter');
const { remainingMs } = require('../../infrastructure/providers/request-deadline');

// Demo keys go to api.coingecko.com with `x-cg-demo-api-key`; paid plans go
// to pro-api.coingecko.com with `x-cg-pro-api-key`. One variable picks both.
const BASE_ENDPOINT = process.env.COINGECKO_API_URL || 'https://api.coingecko.com';
const API_KEY_HEADER = BASE_ENDPOINT.includes('pro-api') ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
const MARKET_CHART_ENDPOINT = `${BASE_ENDPOINT}/api/v3/coins`;
const EXCHANGE_RATES_ENDPOINT = `${BASE_ENDPOINT}/api/v3/exchange_rates`;
const SOLANA_TOKEN_LIST_ENDPOINT = `${BASE_ENDPOINT}/api/v3/token_lists/solana/all.json`;
const COINS_LIST_ENDPOINT = `${BASE_ENDPOINT}/api/v3/coins/list`;
const COINS_MARKETS_ENDPOINT = `${BASE_ENDPOINT}/api/v3/coins/markets`;
/** Top-N Solana-ecosystem coins by market cap: 4 pages of 250, once per catalog TTL. */
const MARKET_RANK_PAGES = 4;
const MARKET_RANK_PAGE_SIZE = 250;
const SOLANA_TOKEN_PRICE_ENDPOINT = `${BASE_ENDPOINT}/api/v3/simple/token_price/solana`;
/**
 * `simple/token_price` documents 515 addresses per call, but the GET URL 414s
 * somewhere between 100 and 200 base58 mints (~8 KB); 100 (~4.6 KB) is safe.
 */
const MAX_ADDRESSES_PER_PRICE_CALL = 100;
/** CoinGecko API Terms §6.1: cached Data must be refreshed at least every 24 hours. */
const CATALOG_TTL_SECONDS = 24 * 60 * 60;
/** Wording + link CoinGecko's attribution guide accepts; clients render it verbatim. */
const ATTRIBUTION = { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' };
/**
 * The fiat currencies CoinGecko both rates in `/exchange_rates` and quotes
 * charts and coin data in (`/simple/supported_vs_currencies`), so a wallet that
 * shows one of them can show every figure in it. Its other fiat rates have no
 * market data, and XDR (an IMF accounting unit) and VEF (withdrawn in 2018) are
 * not currencies anyone holds.
 */
const SUPPORTED_FIAT_CURRENCIES = [
  'usd',
  'aed',
  'ars',
  'aud',
  'bdt',
  'bhd',
  'bmd',
  'brl',
  'cad',
  'chf',
  'clp',
  'cny',
  'czk',
  'dkk',
  'eur',
  'gbp',
  'gel',
  'hkd',
  'huf',
  'idr',
  'ils',
  'inr',
  'jpy',
  'krw',
  'kwd',
  'lkr',
  'mmk',
  'mxn',
  'myr',
  'ngn',
  'nok',
  'nzd',
  'php',
  'pkr',
  'pln',
  'rub',
  'sar',
  'sek',
  'sgd',
  'thb',
  'try',
  'twd',
  'uah',
  'vnd',
  'zar',
];

const apiHeaders = () =>
  process.env.COINGECKO_API_KEY ? { [API_KEY_HEADER]: process.env.COINGECKO_API_KEY } : {};

const fetchFromCoinGecko = async (url, params, timeout, operationName, locals, options) => {
  const { data } = await providerCall(
    'coingecko',
    (ctx) =>
      http.get(url, {
        params,
        timeout: Math.min(timeout, ctx.timeout),
        signal: ctx.signal,
        headers: apiHeaders(),
      }),
    { locals, operationName, ...options }
  );

  return data;
};

const withLongTermFallback = async (loadLongTerm, error, message) => {
  const cached = await loadLongTerm();
  if (cached) {
    console.warn(message, toSafeError(error));
    return cached;
  }
  throw error;
};

const normalizeHistoryDays = (rawDays) => {
  if (rawDays === 'ytd') {
    return calculateYTDDays();
  }

  if (rawDays === 'max') {
    return MAX_DAYS_FREE_TIER;
  }

  // A numeric window past the free-tier limit is answered by CoinGecko with
  // 401 (it is a paid feature), which reached the client as 500 server_error.
  // Clamp instead: the caller asked for "as much history as possible" and the
  // free tier's maximum is exactly that. Non-numeric values pass through so
  // CoinGecko still emits its own 400 for genuine garbage.
  const parsed = Number(rawDays);
  if (Number.isFinite(parsed) && parsed > MAX_DAYS_FREE_TIER) {
    return MAX_DAYS_FREE_TIER;
  }

  return rawDays;
};

const mapCoinInfo = (data, currency) => ({
  id: data.id,
  symbol: data.symbol,
  name: data.name,
  image: data.image?.large || data.image?.small,
  description: data.description?.en || '',
  links: {
    homepage: data.links?.homepage?.[0],
    twitter: data.links?.twitter_screen_name
      ? `https://twitter.com/${data.links.twitter_screen_name}`
      : null,
  },
  marketData: {
    currentPrice: data.market_data?.current_price?.[currency] || 0,
    priceChange24h: data.market_data?.price_change_24h || 0,
    priceChangePercentage24h: data.market_data?.price_change_percentage_24h || 0,
    marketCap: data.market_data?.market_cap?.[currency] || 0,
    marketCapRank: data.market_data?.market_cap_rank || null,
    totalVolume: data.market_data?.total_volume?.[currency] || 0,
    high24h: data.market_data?.high_24h?.[currency] || 0,
    low24h: data.market_data?.low_24h?.[currency] || 0,
    circulatingSupply: data.market_data?.circulating_supply || 0,
    totalSupply: data.market_data?.total_supply || 0,
    maxSupply: data.market_data?.max_supply || null,
    ath: data.market_data?.ath?.[currency] || 0,
    athChangePercentage: data.market_data?.ath_change_percentage?.[currency] || 0,
    athDate: data.market_data?.ath_date?.[currency] || null,
    atl: data.market_data?.atl?.[currency] || 0,
    atlChangePercentage: data.market_data?.atl_change_percentage?.[currency] || 0,
    atlDate: data.market_data?.atl_date?.[currency] || null,
  },
});

const normalizeExchangeRates = (data) => {
  const sourceRates = data?.rates || {};
  const usdValue = sourceRates.usd?.value;

  if (!usdValue) {
    throw new Error('CoinGecko exchange_rates response missing USD base rate');
  }

  const rates = SUPPORTED_FIAT_CURRENCIES.reduce((acc, code) => {
    const value = sourceRates[code]?.value;
    if (value) {
      acc[code] = code === 'usd' ? 1 : value / usdValue;
    }
    return acc;
  }, {});

  rates.usd = 1;

  return {
    base: 'usd',
    timestamp: Math.floor(Date.now() / 1000),
    rates,
  };
};

/** Lock held while one caller refreshes a cache entry; the budget bounds the rest. */
const REFRESH_LOCK_MS = 6000;
const NOT_FOUND = { notFound: true };

const notFoundError = () => {
  const error = new Error('CoinGecko answered 404');
  error.response = { status: 404 };
  return error;
};

/**
 * Two-tier cached read with one flight per entry: on a short-term miss the
 * `SET NX` holder fetches and saves; every other concurrent caller serves the
 * long-term copy when there is one, or waits for the holder's save (bounded
 * by `REFRESH_LOCK_MS` and the request budget). Without that, every
 * concurrent request at expiry called CoinGecko, whose free tier allows 25 a
 * minute, and the surplus answered 503. A 404 is cached for the short term
 * under the same key, so an unlisted id costs one upstream call per window.
 */
const getCachedOrFetch = async ({
  loadShortTerm,
  fetchAndMap,
  save,
  loadLongTerm,
  fallbackMessage,
  lockKey,
  locals,
}) => {
  const served = (cached) => {
    if (cached?.notFound) throw notFoundError();
    return cached;
  };
  const cached = await loadShortTerm();
  if (cached) return served(cached);

  const refresh = async () => {
    try {
      const data = await fetchAndMap();
      await save(data);
      return data;
    } catch (error) {
      if (error?.response?.status === 404) {
        await save(NOT_FOUND);
        throw error;
      }
      return served(await withLongTermFallback(loadLongTerm, error, fallbackMessage));
    }
  };
  if (!lockKey) return refresh();

  if (await tryLock(lockKey, REFRESH_LOCK_MS)) {
    try {
      return await refresh();
    } finally {
      await releaseLock(lockKey);
    }
  }
  const stale = await loadLongTerm();
  if (stale) return served(stale);
  const until = Date.now() + Math.min(REFRESH_LOCK_MS, remainingMs(locals));
  while (Date.now() < until) {
    await sleep(LOCK_POLL_MS);
    const fresh = await loadShortTerm();
    if (fresh) return served(fresh);
  }
  return refresh();
};

const lockKeyFor = (parts, locals) =>
  getCacheKey(
    `coingecko_lock:${parts.map((p) => encodeURIComponent(String(p))).join(':')}`,
    locals
  );

const calculateYTDDays = () => {
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  return Math.ceil((now - startOfYear) / (1000 * 60 * 60 * 24));
};

// Free tier CoinGecko limits
const MAX_DAYS_FREE_TIER = 365;

/**
 * Fetch a coin's market chart (prices, market caps, volumes).
 * `days` accepts `'ytd'` (days since Jan 1), `'max'` (capped at
 * `MAX_DAYS_FREE_TIER`), or a numeric day count.
 * @param {{coinId: string, days?: ('ytd'|'max'|number), currency?: string}} params
 * @param {Object} locals
 * @returns {Promise<{coinId: string, currency: string, days: ('ytd'|'max'|number), prices: Array, marketCaps: Array, totalVolumes: Array}>}
 */
const getMarketChart = async (params, locals) => {
  const { coinId, days: rawDays = 7, currency = 'usd' } = params;
  const days = normalizeHistoryDays(rawDays);
  const cacheKey = { coinId, days: rawDays, currency };

  return getCachedOrFetch({
    loadShortTerm: () => repository.getShortTermChart(cacheKey, locals),
    fetchAndMap: async () => {
      // Path segments come from the caller: encode them so `a/../b` cannot
      // walk the CoinGecko path (CodeQL js/request-forgery).
      const data = await fetchFromCoinGecko(
        `${MARKET_CHART_ENDPOINT}/${encodeURIComponent(coinId)}/market_chart`,
        { vs_currency: currency, days },
        5000,
        `CoinGecko getMarketChart (${coinId}, ${days} days)`,
        locals
      );

      return {
        coinId,
        currency,
        days: rawDays,
        prices: data.prices,
        marketCaps: data.market_caps,
        totalVolumes: data.total_volumes,
      };
    },
    save: (chartData) => repository.saveChart(cacheKey, chartData, locals),
    loadLongTerm: () => repository.getLongTermChart(cacheKey, locals),
    fallbackMessage: 'Using long-term cached chart due to:',
    lockKey: lockKeyFor(['chart', coinId, rawDays, currency], locals),
    locals,
  });
};

/**
 * Fetch a coin's metadata + market summary, mapped to the FE shape.
 * @param {{coinId: string, currency?: string}} params
 * @param {Object} locals
 * @returns {Promise<Object>} See `mapCoinInfo` for the response shape.
 */
const getCoinInfo = async (params, locals) => {
  const { coinId, currency = 'usd' } = params;
  const cacheKey = { coinId, currency };

  return getCachedOrFetch({
    loadShortTerm: () => repository.getShortTermCoinInfo(cacheKey, locals),
    fetchAndMap: async () => {
      const data = await fetchFromCoinGecko(
        `${BASE_ENDPOINT}/api/v3/coins/${encodeURIComponent(coinId)}`,
        {
          localization: false,
          tickers: false,
          market_data: true,
          community_data: false,
          developer_data: false,
          sparkline: false,
        },
        5000,
        `CoinGecko getCoinInfo (${coinId})`,
        locals
      );

      return mapCoinInfo(data, currency);
    },
    save: (coinInfo) => repository.saveCoinInfo(cacheKey, coinInfo, locals),
    loadLongTerm: () => repository.getLongTermCoinInfo(cacheKey, locals),
    fallbackMessage: 'Using long-term cached coin info due to:',
    lockKey: lockKeyFor(['coin', coinId, currency], locals),
    locals,
  });
};

/**
 * Fetch fiat exchange rates re-based onto USD.
 *
 * If the upstream response is missing the USD base rate, the inner
 * `normalizeExchangeRates` call throws, which `getCachedOrFetch` catches and
 * falls back to the long-term cache. The function only surfaces an error when
 * no long-term cache entry is available either.
 *
 * @param {Object} locals
 * @returns {Promise<{base: 'usd', timestamp: number, rates: Object<string, number>}>}
 */
const getExchangeRates = async (locals) => {
  return getCachedOrFetch({
    loadShortTerm: () => repository.getShortTermExchangeRates(locals),
    fetchAndMap: async () => {
      const data = await fetchFromCoinGecko(
        EXCHANGE_RATES_ENDPOINT,
        {},
        2000,
        'CoinGecko exchange rates',
        locals
      );

      return normalizeExchangeRates(data);
    },
    save: (rates) => repository.saveExchangeRates(rates, locals),
    loadLongTerm: () => repository.getLongTermExchangeRates(locals),
    fallbackMessage: 'Using long-term cached exchange rates due to:',
    lockKey: lockKeyFor(['exchange_rates'], locals),
    locals,
  });
};

/**
 * Fetch a token's market chart by contract address (mint) instead of
 * CoinGecko coin id — covers any token CoinGecko lists for the platform,
 * without needing a mint→id mapping. Same `days` normalization and
 * long-term-fallback policy as `getMarketChart`.
 * @param {{platform: string, contractAddress: string, days?: ('ytd'|'max'|number), currency?: string}} params
 * @param {Object} locals
 * @returns {Promise<{platform: string, contractAddress: string, currency: string, days: ('ytd'|'max'|number), prices: Array, marketCaps: Array, totalVolumes: Array}>}
 */
const getContractMarketChart = async (params, locals) => {
  const { platform, contractAddress, days: rawDays = 7, currency = 'usd' } = params;
  const days = normalizeHistoryDays(rawDays);
  const cacheKey = { coinId: `${platform}:${contractAddress}`, days: rawDays, currency };

  return getCachedOrFetch({
    loadShortTerm: () => repository.getShortTermChart(cacheKey, locals),
    fetchAndMap: async () => {
      const data = await fetchFromCoinGecko(
        `${MARKET_CHART_ENDPOINT}/${encodeURIComponent(platform)}/contract/${encodeURIComponent(contractAddress)}/market_chart`,
        { vs_currency: currency, days },
        5000,
        `CoinGecko getContractMarketChart (${platform}:${contractAddress}, ${days} days)`,
        locals
      );

      return {
        platform,
        contractAddress,
        currency,
        days: rawDays,
        prices: data.prices,
        marketCaps: data.market_caps,
        totalVolumes: data.total_volumes,
      };
    },
    save: (chartData) => repository.saveChart(cacheKey, chartData, locals),
    loadLongTerm: () => repository.getLongTermChart(cacheKey, locals),
    fallbackMessage: 'Using long-term cached contract chart due to:',
    lockKey: lockKeyFor(['chart', platform, contractAddress, rawDays, currency], locals),
    locals,
  });
};

/**
 * Fetch a token's metadata + market summary by contract address (mint)
 * instead of CoinGecko coin id — covers any token CoinGecko lists for the
 * platform, without needing a mint→id mapping. Same mapped shape as
 * `getCoinInfo` (including the resolved CoinGecko `id`, so clients can
 * cache it and switch to the coin-id paths), same short/long-term cache
 * policy, cache key namespaced by `platform:contractAddress`.
 * @param {{platform: string, contractAddress: string, currency?: string}} params
 * @param {Object} locals
 * @returns {Promise<Object>} See `mapCoinInfo` for the response shape.
 */
const getContractCoinInfo = async (params, locals) => {
  const { platform, contractAddress, currency = 'usd' } = params;
  const cacheKey = { coinId: `${platform}:${contractAddress}`, currency };

  return getCachedOrFetch({
    loadShortTerm: () => repository.getShortTermCoinInfo(cacheKey, locals),
    fetchAndMap: async () => {
      // No query params: the contract endpoint returns the full coin object
      // (market_data included) and accepts no field-selection options.
      const data = await fetchFromCoinGecko(
        `${MARKET_CHART_ENDPOINT}/${encodeURIComponent(platform)}/contract/${encodeURIComponent(contractAddress)}`,
        {},
        5000,
        `CoinGecko getContractCoinInfo (${platform}:${contractAddress})`,
        locals
      );

      return mapCoinInfo(data, currency);
    },
    save: (coinInfo) => repository.saveCoinInfo(cacheKey, coinInfo, locals),
    loadLongTerm: () => repository.getLongTermCoinInfo(cacheKey, locals),
    fallbackMessage: 'Using long-term cached contract coin info due to:',
    lockKey: lockKeyFor(['coin', platform, contractAddress, currency], locals),
    locals,
  });
};

/**
 * CoinGecko's curated Solana token list (standard token-list schema), cached
 * for the 24 h their terms allow. The authority for "verified" and the
 * search corpus; `coingeckoId` is joined from `coins/list`.
 *
 * @returns {Promise<Array<{address:string, symbol:string, name:string, decimals:number, logoURI?:string}>>}
 * @throws when the source is down and no cached copy exists (never an empty list).
 */
const getSolanaTokenList = async () => {
  const cached = await repository.getSolanaTokenList();
  if (cached && cached.length > 0) {
    return cached;
  }
  const data = await fetchFromCoinGecko(
    SOLANA_TOKEN_LIST_ENDPOINT,
    {},
    10000,
    'CoinGecko Solana token list'
  );
  const tokens = Array.isArray(data?.tokens) ? data.tokens : [];
  if (tokens.length === 0) {
    throw new Error('CoinGecko Solana token list came back empty');
  }
  await repository.saveSolanaTokenList(tokens, CATALOG_TTL_SECONDS);
  return tokens;
};

/**
 * Solana mint → CoinGecko coin id, from `coins/list?include_platform=true`
 * (one ~15k-entry call, cached 24 h).
 *
 * @returns {Promise<Map<string, string>>}
 */
const getSolanaCoinIds = async () => {
  const cached = await repository.getSolanaCoinIds();
  if (cached) {
    return new Map(Object.entries(cached));
  }
  const data = await fetchFromCoinGecko(
    COINS_LIST_ENDPOINT,
    { include_platform: true },
    15000,
    'CoinGecko coins list (platforms)'
  );
  if (!Array.isArray(data)) {
    throw new Error('CoinGecko coins list came back in an unexpected shape');
  }
  const byMint = {};
  for (const coin of data) {
    const mint = coin?.platforms?.solana;
    if (mint && coin.id) {
      byMint[mint] = coin.id;
    }
  }
  if (Object.keys(byMint).length === 0) {
    throw new Error('CoinGecko coins list carried no Solana platform entries');
  }
  await repository.saveSolanaCoinIds(byMint, CATALOG_TTL_SECONDS);
  return new Map(Object.entries(byMint));
};

/**
 * CoinGecko coin id → position (1-based) among the top Solana-ecosystem
 * coins by market cap. Orders the catalog so the real USDC outranks a
 * look-alike, and decides which tokens are `verified`. Cached with the
 * catalog.
 *
 * @returns {Promise<Map<string, number>>}
 * @throws when CoinGecko fails or answers an empty or malformed page (a short
 *   page ends the list): a rank-less or truncated catalog would tag tokens
 *   `community`, so the caller keeps its last good copy instead.
 */
const getSolanaMarketRanks = async () => {
  const cached = await repository.getSolanaMarketRanks();
  if (cached) {
    return new Map(Object.entries(cached));
  }
  const ranks = {};
  for (let page = 1; page <= MARKET_RANK_PAGES; page += 1) {
    const data = await fetchFromCoinGecko(
      COINS_MARKETS_ENDPOINT,
      {
        vs_currency: 'usd',
        category: 'solana-ecosystem',
        order: 'market_cap_desc',
        per_page: MARKET_RANK_PAGE_SIZE,
        page,
      },
      10000,
      `CoinGecko Solana market ranks (page ${page})`
    );
    // A malformed page or an empty first page is a CoinGecko fault. A short or
    // empty later page is the end of the list: the previous page can be the
    // last full one, and CoinGecko errors arrive as HTTP failures instead.
    if (!Array.isArray(data) || (page === 1 && data.length === 0)) {
      throw new Error(`CoinGecko market ranks: page ${page} is empty or not a list`);
    }
    data.forEach((coin, index) => {
      if (coin?.id && ranks[coin.id] === undefined) {
        ranks[coin.id] = (page - 1) * MARKET_RANK_PAGE_SIZE + index + 1;
      }
    });
    if (data.length < MARKET_RANK_PAGE_SIZE) break;
  }
  if (Object.keys(ranks).length > 0) {
    await repository.saveSolanaMarketRanks(ranks, CATALOG_TTL_SECONDS);
  }
  return new Map(Object.entries(ranks));
};

const chunk = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );

/**
 * USD price + 24 h change per Solana mint. Unlisted mints are absent from
 * the map (never a 0 price). Short-cached per mint via `price-cache`.
 *
 * @param {string[]} mints
 * @param {Object} [locals]
 * @returns {Promise<Map<string, {usdPrice:number, priceChange24h:number|null}>>}
 */
const getTokenPrices = async (mints, locals = {}) => {
  const wanted = [...new Set(mints)].filter(Boolean);
  if (wanted.length === 0) {
    return new Map();
  }
  const { hits, misses } = await readCachedQuotes(wanted, locals);
  for (const addresses of chunk(misses, MAX_ADDRESSES_PER_PRICE_CALL)) {
    const data = await fetchFromCoinGecko(
      SOLANA_TOKEN_PRICE_ENDPOINT,
      {
        contract_addresses: addresses.join(','),
        vs_currencies: 'usd',
        include_24hr_change: true,
      },
      8000,
      `CoinGecko token prices (${addresses.length} mints)`,
      locals
    );
    // CoinGecko lower-cases EVM addresses; Solana keys come back verbatim, but
    // match case-insensitively to be safe.
    const byLower = new Map(Object.entries(data || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const fresh = new Map();
    for (const mint of addresses) {
      const entry = byLower.get(mint.toLowerCase());
      if (entry && typeof entry.usd === 'number') {
        const quote = { usdPrice: entry.usd, priceChange24h: entry.usd_24h_change ?? null };
        hits.set(mint, quote);
        fresh.set(mint, quote);
      }
    }
    await setCachedQuotes(fresh, locals);
  }
  return hits;
};

module.exports = {
  BASE_ENDPOINT,
  fetchFromCoinGecko,
  getSolanaTokenList,
  getSolanaCoinIds,
  getSolanaMarketRanks,
  getTokenPrices,
  ATTRIBUTION,
  MAX_ADDRESSES_PER_PRICE_CALL,
  MARKET_RANK_PAGE_SIZE,
  getMarketChart,
  getContractMarketChart,
  getCoinInfo,
  getContractCoinInfo,
  getExchangeRates,
  SUPPORTED_FIAT_CURRENCIES,
  MAX_DAYS_FREE_TIER,
};
