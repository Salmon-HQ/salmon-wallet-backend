'use strict';

/**
 * Trustwallet asset registry wrapper.
 *
 * Fetches the per-blockchain `tokenlist.json` from Trustwallet's public
 * assets CDN. Token lists are
 * cached through `trustwallet-repository`.
 */

const http = require('axios');
const repository = require('../../repositories/shared/trustwallet-repository');
const { providerCall } = require('../../infrastructure/providers/provider-client');

const { BASE_URL } = require('../../constants/trustwallet');

/**
 * Return the Trustwallet token list for the given blockchain. Cached
 * results are served when available; otherwise the upstream JSON is
 * fetched and persisted before returning.
 * @param {string} blockchain - Trustwallet blockchain slug (e.g. `ethereum`).
 * @param {Object} locals - Request locals (used by the cache repository).
 * @returns {Promise<Array<Object>>} Trustwallet token entries.
 */
const listTokens = async (blockchain, locals) => {
  const cachedTokens = await repository.getTokens(blockchain, locals);
  if (cachedTokens) {
    return cachedTokens;
  }

  const { data } = await providerCall(
    'trustwallet',
    ({ timeout, signal }) =>
      http.get(`${BASE_URL}/${blockchain}/tokenlist.json`, { timeout, signal }),
    { locals, environment: 'global', operationName: 'token list' }
  );

  const { tokens } = data;

  await repository.saveTokens(blockchain, tokens, locals);

  return tokens;
};

module.exports = { listTokens };
