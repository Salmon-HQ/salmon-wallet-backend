'use strict';

const {
  isValidSolanaAddress,
  isValidSolanaSignature,
  findInvalidAddressParam,
} = require('../solana-address');

const VALID = 'GrqhvnERtNP4Q97s5e2YiPC7zfUBtxQqk6knPa178Cs9';

describe('solana-address', () => {
  describe('isValidSolanaAddress', () => {
    it('accepts a base58 public key', () => {
      expect(isValidSolanaAddress(VALID)).toBe(true);
    });

    it.each([
      ['a non-base58 character', 'owner-1'],
      ['an empty string', ''],
      ['a too-short string', 'abc'],
      ['undefined', undefined],
      ['a number', 42],
      ['an object', {}],
    ])('rejects %s', (_label, value) => {
      expect(isValidSolanaAddress(value)).toBe(false);
    });
  });

  describe('isValidSolanaSignature', () => {
    const SIG =
      '99eUso3aSbE9tqGSTXzo3TLfKb9RkMTURrHKQ1K7Zh3BbeqPevr5E1iCbpTjqHuTFLtfxTTD5ekfVuZFzQyEQf8';

    it('accepts a base58 64-byte signature', () => {
      expect(isValidSolanaSignature(SIG)).toBe(true);
    });

    it.each([
      ['a 32-byte address', VALID],
      ['garbage', 'sig-1'],
      ['non-base58', '0OIl'],
      ['an empty string', ''],
      ['undefined', undefined],
      ['an array', [SIG]],
      ['an object', { sig: SIG }],
    ])('rejects %s', (_label, value) => {
      expect(isValidSolanaSignature(value)).toBe(false);
    });
  });

  describe('findInvalidAddressParam', () => {
    it('returns null when every supplied value is valid', () => {
      expect(findInvalidAddressParam({ owner: VALID, destination: VALID })).toBeNull();
    });

    it('names the offending parameter', () => {
      expect(findInvalidAddressParam({ owner: VALID, destination: 'nope!' })).toBe('destination');
    });

    it('ignores absent values, leaving required-ness to the caller', () => {
      expect(findInvalidAddressParam({ owner: VALID, destination: undefined })).toBeNull();
    });
  });
});
