'use strict';

const TOKEN = 'triton-secret-token-1234567890';

describe('the constant network catalog', () => {
  const env = process.env;

  afterEach(() => {
    process.env = env;
  });

  it('holds no server-side node URL, whatever the provider settings say', () => {
    process.env = { ...env, TRITON_RPC_URL: `https://tenant.solana-mainnet.rpcpool.com/${TOKEN}` };
    let networks;
    jest.isolateModules(() => {
      networks = require('../networks');
    });

    for (const network of networks) {
      expect(Object.getOwnPropertyNames(network.config)).not.toContain('nodeUrl');
    }
    expect(JSON.stringify(networks)).not.toContain(TOKEN);
  });
});
