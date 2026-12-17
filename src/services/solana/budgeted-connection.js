'use strict';

/**
 * A `@solana/web3.js` Connection whose every HTTP call goes through
 * `providerCall`: the request budget, the circuit breaker and the shared rate
 * limit apply exactly as they do to the axios provider calls.
 *
 * The profile follows the environment the request is for: `triton` where
 * Triton hosts it (`tritonClient.isConfigured`, the same test that picks the
 * URL in `infrastructure/networks.js` and `triton-client.getRpcUrl`), otherwise
 * `solana-public`, the public cluster's own small bucket, so testnet traffic
 * never spends the Triton budget mainnet depends on.
 *
 * A plain Connection has no timeout, retries 429s on its own and resolves on
 * any HTTP status. Here each call refuses to start once the budget is spent
 * (503 `request_budget_exhausted`), while the breaker is open (503
 * `upstream_unavailable`) or when no shared token frees up (503
 * `upstream_rate_limited`); a 429 or 5xx answer is thrown with
 * `error.response.status` so the provider layer classifies it (a 5xx counts
 * toward the breaker, a 429 does not); and the body is read inside the call,
 * so a node trickling it is cut off at the deadline too. A refusal keeps its
 * status and code through the blockhash reads, which web3.js would otherwise
 * rewrap as a plain Error.
 */

const { Connection } = require('@solana/web3.js');
const { providerCall } = require('../../infrastructure/providers/provider-client');
const tritonClient = require('../../infrastructure/triton-client');

const fetchBuffered = async (input, init, signal) => {
  const response = await fetch(input, { ...init, signal });
  const body = await response.arrayBuffer();
  if (response.status === 429 || response.status >= 500) {
    const error = new Error(`Solana RPC answered ${response.status}`);
    error.response = { status: response.status, headers: Object.fromEntries(response.headers) };
    throw error;
  }
  return new global.Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};

// web3.js rethrows a failed blockhash read as a new Error holding only the
// text of the first, which turns a 503 refusal of the plumbing into a 500.
const keepRefusal = (last) => (error) => {
  throw last.refusal && error.message.includes(last.refusal.message) ? last.refusal : error;
};

class BudgetedConnection extends Connection {
  constructor(rpcUrl, config, last) {
    super(rpcUrl, config);
    this.lastRefusal = last;
  }

  getLatestBlockhash(...args) {
    return super.getLatestBlockhash(...args).catch(keepRefusal(this.lastRefusal));
  }

  getLatestBlockhashAndContext(...args) {
    return super.getLatestBlockhashAndContext(...args).catch(keepRefusal(this.lastRefusal));
  }
}

/**
 * @param {string} rpcUrl
 * @param {Object} locals - request locals carrying `deadline` and
 *   `network.environment` (the cluster `rpcUrl` belongs to; default mainnet).
 * @param {string} [commitment='confirmed']
 * @returns {Connection}
 */
const createBudgetedConnection = (rpcUrl, locals, commitment = 'confirmed') => {
  const environment = locals?.network?.environment || 'mainnet';
  const profile = tritonClient.isConfigured(environment) ? 'triton' : 'solana-public';
  const last = {};
  return new BudgetedConnection(
    rpcUrl,
    {
      commitment,
      disableRetryOnRateLimit: true,
      fetch: (input, init) =>
        providerCall(profile, ({ signal }) => fetchBuffered(input, init, signal), {
          locals,
          environment,
          operationName: `${profile} RPC (connection)`,
        }).catch((error) => {
          if (error.errorCode) last.refusal = error;
          throw error;
        }),
    },
    last
  );
};

module.exports = { createBudgetedConnection };
