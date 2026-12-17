'use strict';

const { BITCOIN, ETHEREUM, SOLANA } = require('./blockchains');

/**
 * Credential-free Solana RPC URL published to wallet clients in the anonymous
 * `/v1/networks` response. The URL the server calls cannot be published
 * because it carries the provider secret, and clients that receive nothing fall back to the
 * public cluster — so set `SOLANA_PUBLIC_RPC_URL_<ENV>` to a proxy or a paid
 * public endpoint to keep clients off the rate-limited default.
 *
 * @param {string} environment - Solana cluster ('mainnet' | 'testnet' | 'devnet').
 * @returns {string} JSON-RPC URL carrying no credential.
 */
const solanaPublicNodeUrl = (environment) => {
  const configured = process.env[`SOLANA_PUBLIC_RPC_URL_${environment.toUpperCase()}`];
  if (configured) return configured;

  return environment === 'mainnet'
    ? 'https://api.mainnet-beta.solana.com'
    : `https://api.${environment}.solana.com`;
};

/**
 * Solana network config as the catalog publishes it. The URL the server
 * itself calls is not here: `src/infrastructure/networks.js` adds it.
 *
 * @param {string} environment - Solana cluster ('mainnet' | 'testnet' | 'devnet').
 * @returns {{ publicNodeUrl: string }}
 */
const solanaConfig = (environment) => ({ publicNodeUrl: solanaPublicNodeUrl(environment) });

const ETHEREUM_MAINNET_RPC_URL = process.env.ETHEREUM_MAINNET_RPC_URL || 'https://eth.llamarpc.com';
const ETHEREUM_SEPOLIA_RPC_URL = process.env.ETHEREUM_SEPOLIA_RPC_URL || 'https://rpc.sepolia.org';

/**
 * Canonical network catalog: one entry per chain+environment pair (`id`),
 * with what may be published. `network-capabilities-${stage}.js` gates which
 * networks are FE-enabled per stage. Code that resolves a request's network
 * reads `src/infrastructure/networks.js`, the same entries plus the node URL
 * the server calls.
 */
module.exports = [
  {
    id: 'bitcoin-mainnet',
    blockchain: BITCOIN,
    environment: 'mainnet',
    name: 'Bitcoin',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/bitcoin/info/logo.png',
    currency: {
      symbol: 'BTC',
      decimals: 8,
    },
    config: {},
  },
  {
    id: 'bitcoin-testnet',
    blockchain: BITCOIN,
    environment: 'testnet',
    name: 'Bitcoin Testnet',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/bitcoin/info/logo.png',
    currency: {
      symbol: 'BTC',
      decimals: 8,
    },
    config: {},
  },
  {
    id: 'solana-mainnet',
    blockchain: SOLANA,
    environment: 'mainnet',
    name: 'Solana',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/solana/info/logo.png',
    currency: {
      symbol: 'SOL',
      decimals: 9,
    },
    config: solanaConfig('mainnet'),
  },
  {
    id: 'solana-testnet',
    blockchain: SOLANA,
    environment: 'testnet',
    name: 'Solana Testnet',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/solana/info/logo.png',
    currency: {
      symbol: 'SOL',
      decimals: 9,
    },
    config: solanaConfig('testnet'),
  },
  {
    id: 'solana-devnet',
    blockchain: SOLANA,
    environment: 'devnet',
    name: 'Solana Devnet',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/solana/info/logo.png',
    currency: {
      symbol: 'SOL',
      decimals: 9,
    },
    config: solanaConfig('devnet'),
  },
  {
    id: 'ethereum-mainnet',
    blockchain: ETHEREUM,
    environment: 'mainnet',
    name: 'Ethereum Mainnet',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/ethereum/info/logo.png',
    currency: {
      symbol: 'ETH',
      decimals: 18,
    },
    config: {
      rpcUrl: ETHEREUM_MAINNET_RPC_URL,
      chainId: 1,
    },
  },
  {
    id: 'ethereum-sepolia',
    blockchain: ETHEREUM,
    environment: 'sepolia',
    name: 'Ethereum Sepolia',
    icon: 'https://assets-cdn.trustwallet.com/blockchains/ethereum/info/logo.png',
    currency: {
      symbol: 'ETH',
      decimals: 18,
    },
    config: {
      rpcUrl: ETHEREUM_SEPOLIA_RPC_URL,
      chainId: 11155111,
    },
  },
];
