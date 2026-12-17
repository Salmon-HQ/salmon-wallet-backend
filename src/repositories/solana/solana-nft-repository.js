'use strict';

const {
  getCacheKeyFor,
  getFromCache,
  storeInCache,
} = require('../../infrastructure/cache/cache-helper');

const ttl = 3600;

/**
 * NFT repository: the cache of single NFTs by mint address (1h TTL,
 * network-scoped key). The NFT service reads the provider on a miss and
 * saves what it gets here.
 */

const getKey = (mintAddress, locals) =>
  getCacheKeyFor('solana-nfts', 'mintAddress', mintAddress, locals);

/**
 * Cached NFT for a mint address.
 *
 * @param {string} mintAddress
 * @param {object} locals
 * @returns {Promise<object|null>} wallet-canonical NFT shape, or `null` on a
 *   cache miss.
 */
const getByAddress = async (mintAddress, locals) => getFromCache(getKey(mintAddress, locals));

/**
 * Cache an NFT under its mint address.
 *
 * @param {string} mintAddress
 * @param {object} nft - wallet-canonical NFT shape.
 * @param {object} locals
 * @returns {Promise<void>}
 */
const saveByAddress = async (mintAddress, nft, locals) => {
  await storeInCache(getKey(mintAddress, locals), nft, ttl);
};

module.exports = { getByAddress, saveByAddress };
