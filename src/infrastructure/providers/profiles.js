'use strict';

/**
 * One row per upstream provider: rate budget, timeout, retry policy and
 * circuit-breaker thresholds. Adding a provider is adding a row; the
 * plumbing in `provider-client.js` reads nothing else.
 *
 * `<PROVIDER>_MAX_RPS` (e.g. `TRITON_MAX_RPS`, `SOLANA_PUBLIC_MAX_RPS`) overrides the sustained rate
 * at runtime; burst never drops below the rate so one second of traffic
 * always fits.
 */

const RETRY_NONE = { maxAttempts: 1, baseMs: 0, maxMs: 0, honorRetryAfter: false };
const BREAKER_DEFAULT = { failures: 5, cooldownMs: 30000 };

// A Demo key still runs on the public host at 30 req/min; only a paid plan
// (pro-api host) gets the paid budget.
const coingeckoTier = () =>
  process.env.COINGECKO_API_KEY && (process.env.COINGECKO_API_URL || '').includes('pro-api')
    ? { rps: 500 / 60, burst: 100 }
    : { rps: 25 / 60, burst: 30 };

const PROFILES = {
  coingecko: {
    tier: coingeckoTier,
    timeoutMs: 15000,
    retry: { maxAttempts: 6, baseMs: 2000, maxMs: 60000, honorRetryAfter: true },
    breaker: BREAKER_DEFAULT,
  },
  triton: {
    tier: () => ({ rps: 50, burst: 100 }),
    timeoutMs: 30000,
    retry: { maxAttempts: 2, baseMs: 500, maxMs: 2000, honorRetryAfter: true },
    breaker: BREAKER_DEFAULT,
  },
  // The public Solana clusters, read when Triton does not host the
  // environment (testnet always, devnet without TRITON_RPC_URL_DEVNET). Its
  // own bucket, so traffic there never spends Triton's. Solana publishes 40
  // requests per 10 s per IP for a single method
  // (solana.com/docs/references/clusters); 4 rps stays within it.
  'solana-public': {
    tier: () => ({ rps: 4, burst: 10 }),
    timeoutMs: 5000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  // Bitcoin (Esplora). No retry: `esplora-client` moves to the other host
  // instead. Neither public host publishes a rate; 10 rps stays well under
  // what they serve anonymous clients. 10 s: a busy address's history page
  // has been measured at ~6.5 s on mempool.space.
  mempool: {
    tier: () => ({ rps: 10, burst: 20 }),
    timeoutMs: 10000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  blockstream: {
    tier: () => ({ rps: 10, burst: 20 }),
    timeoutMs: 10000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  // Every dapp is a different host, so a breaker would let one broken dapp
  // hide every other one; the fetch is already SSRF-guarded and bounded.
  dapp: {
    tier: () => ({ rps: 10, burst: 20 }),
    timeoutMs: 5000,
    retry: RETRY_NONE,
    breaker: null,
  },
  // TRM Labs sanctions screening: 60/min without a key. No retry — the
  // sanctions service falls back to the local SDN copy.
  trm: {
    tier: () => ({ rps: 1, burst: 5 }),
    timeoutMs: 5000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  // Two public lists, each read only when its cache is empty. Neither host
  // publishes a rate for anonymous reads; 5 per second is far above what the
  // caches let through and far below anything a public host would refuse.
  // No retry: the callers go on without the list.
  'phantom-blocklist': {
    tier: () => ({ rps: 5, burst: 10 }),
    timeoutMs: 5000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  // 10 s: a chain's token list is one large JSON file.
  trustwallet: {
    tier: () => ({ rps: 5, burst: 10 }),
    timeoutMs: 10000,
    retry: RETRY_NONE,
    breaker: BREAKER_DEFAULT,
  },
  // US Treasury SDN list: one download a day by `refreshSanctionsJob`, which
  // gives the call this time as its own deadline. 100 s for the whole
  // download, inside the function's 120 s: the limit it replaced was 60 s
  // without data, so a slow download that kept arriving could take longer.
  // No retry: the job runs again tomorrow and the set held stays. No breaker:
  // one call a day never reaches a count of failures.
  'ofac-sdn': {
    tier: () => ({ rps: 1, burst: 2 }),
    timeoutMs: 100000,
    retry: RETRY_NONE,
    breaker: null,
  },
  // Jupiter Swap API, Developer plan (10 rps).
  jupiter: {
    tier: () => ({ rps: 10, burst: 10 }),
    timeoutMs: 10000,
    retry: { maxAttempts: 3, baseMs: 500, maxMs: 5000, honorRetryAfter: true },
    breaker: BREAKER_DEFAULT,
  },
  // 0x Swap API, Standard plan (5 rps).
  zeroex: {
    tier: () => ({ rps: 5, burst: 5 }),
    timeoutMs: 10000,
    retry: { maxAttempts: 3, baseMs: 500, maxMs: 5000, honorRetryAfter: true },
    breaker: BREAKER_DEFAULT,
  },
};

/**
 * @param {string} name - a key of `PROFILES`.
 * @returns {{ name: string, rps: number, burst: number, timeoutMs: number, retry: Object, breaker: Object|null }}
 */
const getProfile = (name) => {
  const profile = PROFILES[name];
  if (!profile) throw new Error(`Unknown provider profile: ${name}`);
  const tier = profile.tier();
  const override = Number(process.env[`${name.toUpperCase().replaceAll('-', '_')}_MAX_RPS`]);
  const rps = override > 0 ? override : tier.rps;
  const burst = override > 0 ? Math.max(Math.ceil(override), tier.burst) : tier.burst;
  return {
    name,
    rps,
    burst,
    timeoutMs: profile.timeoutMs,
    retry: profile.retry,
    breaker: profile.breaker,
  };
};

module.exports = { getProfile, PROVIDER_NAMES: Object.keys(PROFILES) };
