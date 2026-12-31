'use strict';

/**
 * The network catalog as the server uses it: every entry of
 * `src/constants/networks.js`, and for a Solana network also `config.nodeUrl`,
 * the JSON-RPC URL the server calls. The middleware, the chain mounts and the
 * jobs resolve a network from here, so `locals.network.config.nodeUrl` is set
 * wherever a service reads it.
 */

const NETWORKS = require('../constants/networks');
const { SOLANA } = require('../constants/blockchains');
const tritonClient = require('./triton-client');

/**
 * Returns the canonical Solana RPC URL for the given environment: Triton when
 * configured, else the public cluster. The bare-RPC history reader and the
 * Connection objects in burn-service / solana-address-service all read it
 * as `nodeUrl`. Evaluated at module load, so an unconfigured mainnet must not
 * throw here — the provider resolver is what refuses to run without Triton.
 *
 * @param {string} environment - Solana cluster ('mainnet' | 'testnet' | 'devnet').
 * @returns {string} JSON-RPC URL for the resolved provider.
 */
const solanaNodeUrl = (environment) => {
  if (tritonClient.isConfigured(environment)) {
    return tritonClient.getRpcUrl(environment);
  }
  return environment === 'mainnet'
    ? 'https://api.mainnet-beta.solana.com'
    : `https://api.${environment}.solana.com`;
};

/**
 * `nodeUrl` carries the provider secret, so it is readable but not
 * enumerable: JSON.stringify, util.inspect and spread skip it, and a network
 * object that reaches a log or a response cannot carry it.
 */
const withNodeUrl = (network) => ({
  ...network,
  config: Object.defineProperty({ ...network.config }, 'nodeUrl', {
    value: solanaNodeUrl(network.environment),
    enumerable: false,
  }),
});

module.exports = NETWORKS.map((network) =>
  network.blockchain === SOLANA ? withNodeUrl(network) : network
);
