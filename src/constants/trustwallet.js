'use strict';

/** Trustwallet's public assets CDN, one folder per blockchain. */
const BASE_URL = 'https://assets-cdn.trustwallet.com/blockchains';

/**
 * Build the public CDN URL of the native asset's logo for the given
 * blockchain (no network call).
 * @param {string} blockchain
 * @returns {string}
 */
const getNativeLogo = (blockchain) => `${BASE_URL}/${blockchain}/info/logo.png`;

module.exports = { BASE_URL, getNativeLogo };
