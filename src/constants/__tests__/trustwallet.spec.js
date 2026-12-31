'use strict';

const { getNativeLogo } = require('../trustwallet');

describe('constants/trustwallet', () => {
  it('builds the native logo URL from the blockchain', () => {
    expect(getNativeLogo('bitcoin')).toBe(
      'https://assets-cdn.trustwallet.com/blockchains/bitcoin/info/logo.png'
    );
  });
});
