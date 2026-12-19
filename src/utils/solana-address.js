'use strict';

/**
 * Base58 address validation for Solana request parameters.
 *
 * Without it, a malformed address reaches `new PublicKey(...)` deep inside a
 * service and surfaces as `500 server_error` ("Non-base58 character"): the
 * caller cannot tell their input was wrong, and every typo is recorded as a
 * backend incident. Validating at the controller turns that into a 400 and
 * saves the upstream call.
 */

const { PublicKey } = require('@solana/web3.js');
const bs58 = require('bs58');

/**
 * @param {unknown} value
 * @returns {boolean} true when `value` is a valid base58 Solana public key.
 */
const isValidSolanaAddress = (value) => {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * Finds the first invalid address among the given `{name: value}` pairs.
 * Absent values are ignored — required-ness is the caller's decision, this
 * only rules on the values that were actually supplied.
 *
 * @param {Object<string, unknown>} params
 * @returns {string|null} the offending parameter name, or null when all valid.
 */
const findInvalidAddressParam = (params) => {
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (!isValidSolanaAddress(value)) return name;
  }
  return null;
};

/**
 * A Solana signature is 64 bytes, base58-encoded. Format only — existence
 * is the provider's answer, not this check's. A 32-byte address must fail,
 * so this cannot reuse the PublicKey check above.
 *
 * @param {unknown} value
 * @returns {boolean} true when `value` base58-decodes to exactly 64 bytes.
 */
const isValidSolanaSignature = (value) => {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    return (bs58.default || bs58).decode(value).length === 64;
  } catch {
    return false;
  }
};

module.exports = { isValidSolanaAddress, isValidSolanaSignature, findInvalidAddressParam };
