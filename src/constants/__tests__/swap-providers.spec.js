'use strict';

const { SWAP_PROVIDERS } = require('../swap-providers');

describe('swap provider catalogue', () => {
  it.each(Object.keys(SWAP_PROVIDERS))('%s says whether it screens wallets itself', (id) => {
    expect(typeof SWAP_PROVIDERS[id].screensWallets).toBe('boolean');
  });
});
