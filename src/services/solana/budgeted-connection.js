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
 * so a node trickling it is cut off at the deadline too. A call cut off
 * mid-flight is a refusal as well: 503 `request_budget_exhausted` when the
 * budget ended it, 503 `upstream_unavailable` when the profile's own limit
 * did with budget left. A refusal keeps its status and code through the
 * reads web3.js would otherwise rewrap as a plain Error.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const { Connection } = require('@solana/web3.js');
const { providerCall } = require('../../infrastructure/providers/provider-client');
const { budgetExhausted } = require('../../infrastructure/providers/request-deadline');
const { getProfile } = require('../../infrastructure/providers/profiles');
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

const unanswered = (profile) => {
  const error = new Error(`Upstream provider ${profile} did not answer in time, please retry.`);
  error.statusCode = 503;
  error.errorCode = 'upstream_unavailable';
  error.provider = profile;
  return error;
};

// The budget ended the call when it had shortened the profile's limit.
const cutOff = (profile, { timeout }, cause) => {
  const refusal = timeout < getProfile(profile).timeoutMs ? budgetExhausted() : unanswered(profile);
  refusal.cause = cause;
  return refusal;
};

// web3.js rethrows most failed reads as a new Error holding only the text of
// the first (`failed to get info about account …`), which turns a 503 refusal
// of the plumbing into a 500. Each public call runs in its own context: the
// fetch wrapper leaves the refusal there and the call rethrows it as it was.
// A call made from inside another shares the outer one's context.
const calls = new AsyncLocalStorage();

class BudgetedConnection extends Connection {}

for (const name of Object.getOwnPropertyNames(Connection.prototype)) {
  const method = Object.getOwnPropertyDescriptor(Connection.prototype, name).value;
  if (typeof method !== 'function' || name === 'constructor' || name.startsWith('_')) continue;
  const budgeted = function (...args) {
    const call = calls.getStore() ?? {};
    return calls.run(call, () => {
      const result = method.apply(this, args);
      if (typeof result?.catch !== 'function') return result;
      return result.catch((error) => {
        throw call.refusal && !error?.errorCode ? call.refusal : error;
      });
    });
  };
  Object.defineProperty(budgeted, 'name', { value: name });
  // Like a class method: writable, not enumerable.
  Object.defineProperty(BudgetedConnection.prototype, name, {
    value: budgeted,
    writable: true,
    configurable: true,
  });
}

/**
 * @param {string} rpcUrl
 * @param {Object} locals - request locals carrying `deadline` and
 *   `network.environment` (the cluster `rpcUrl` belongs to; default mainnet).
 * @param {string|null} [commitment='confirmed'] - `null` sends none, and the
 *   node applies its own default.
 * @returns {Connection}
 */
const createBudgetedConnection = (rpcUrl, locals, commitment = 'confirmed') => {
  const environment = locals?.network?.environment || 'mainnet';
  const profile = tritonClient.isConfigured(environment) ? 'triton' : 'solana-public';
  return new BudgetedConnection(rpcUrl, {
    commitment,
    disableRetryOnRateLimit: true,
    fetch: (input, init) => {
      // The limits of each attempt our own deadline aborted, by the error it
      // threw: the failure that comes out may be a later attempt's.
      const aborted = new WeakMap();
      const attempt = async (limits) => {
        try {
          return await fetchBuffered(input, init, limits.signal);
        } catch (error) {
          if (limits.signal.aborted && error instanceof Error) aborted.set(error, limits);
          throw error;
        }
      };
      return providerCall(profile, attempt, {
        locals,
        environment,
        operationName: `${profile} RPC (connection)`,
      }).catch((error) => {
        // Named here, after the provider client has counted the failure as
        // the outage it is: a code on it earlier would exempt it from the
        // breaker and from the retry.
        const refusal = aborted.has(error) ? cutOff(profile, aborted.get(error), error) : error;
        const call = calls.getStore();
        if (call && refusal.errorCode) call.refusal = refusal;
        throw refusal;
      });
    },
  });
};

module.exports = { createBudgetedConnection };
