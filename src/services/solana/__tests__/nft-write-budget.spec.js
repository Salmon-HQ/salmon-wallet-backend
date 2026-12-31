'use strict';

// The burn and transfer builders read the Solana node through the shared
// provider plumbing. The libraries are real here; only the network and the
// plumbing's stores are replaced.
jest.mock('../../../infrastructure/providers/circuit-breaker', () => ({
  check: jest.fn(),
  recordSuccess: jest.fn(),
  recordFailure: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../../infrastructure/providers/shared-rate-limiter', () => ({
  acquire: jest.fn().mockResolvedValue(0),
}));
jest.mock('../../../infrastructure/providers/metrics', () => ({ emit: jest.fn() }));

const { Keypair } = require('@solana/web3.js');
const breaker = require('../../../infrastructure/providers/circuit-breaker');
const limiter = require('../../../infrastructure/providers/shared-rate-limiter');
const burnService = require('../burn-service');
const transferService = require('../nft-transfer-service');

const address = () => Keypair.generate().publicKey.toBase58();
const locals = () => ({
  deadline: Date.now() + 10000,
  network: { environment: 'testnet', config: { nodeUrl: 'https://rpc.example' } },
});

const builders = {
  'edition burn': (l) => burnService.burnEditionsTransaction(address(), address(), address(), l),
  'master edition burn': (l) => burnService.burnMasterEditionTransaction(address(), address(), l),
  'programmable burn': (l) => burnService.burnProgrammableNftTransaction(address(), address(), l),
  'compressed burn': (l) => burnService.burnCompressedNftTransaction(address(), address(), l),
  transfer: (l) => transferService.transferNftTransaction(address(), address(), address(), l),
  'compressed transfer': (l) =>
    transferService.transferCompressedNftTransaction(address(), address(), address(), l),
};
const names = Object.keys(builders);

describe('NFT burn and transfer builders read the node through the provider budget', () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    // Every read is answered "nothing there", so a builder goes as far as its
    // reads take it before it gives up.
    global.fetch = jest.fn(async (_url, init) => {
      const { id } = JSON.parse(init.body);
      return new global.Response(JSON.stringify({ jsonrpc: '2.0', id, result: null }));
    });
  });
  afterEach(() => {
    global.fetch = realFetch;
    jest.clearAllMocks();
  });

  it.each(names)('%s: no call leaves while the breaker is open', async (name) => {
    breaker.check.mockRejectedValue(
      Object.assign(new Error('open'), { statusCode: 503, errorCode: 'upstream_unavailable' })
    );

    await expect(builders[name](locals())).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'upstream_unavailable',
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(names)('%s: nothing starts once the request budget is spent', async (name) => {
    breaker.check.mockResolvedValue();

    await expect(builders[name]({ ...locals(), deadline: Date.now() - 1 })).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'request_budget_exhausted',
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(names)('%s: every call that leaves took a token of the shared rate', async (name) => {
    breaker.check.mockResolvedValue();

    await builders[name](locals()).catch(() => {});
    expect(global.fetch).toHaveBeenCalled();
    expect(limiter.acquire).toHaveBeenCalledTimes(global.fetch.mock.calls.length);
  });
});
