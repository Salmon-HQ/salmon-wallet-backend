'use strict';

jest.mock('../../../infrastructure/cache/cache-helper', () => ({
  getCacheKeyFor: jest.fn(() => 'cache-key'),
  getFromCache: jest.fn(),
  storeInCache: jest.fn(),
}));

const helper = require('../../../infrastructure/cache/cache-helper');
const repository = require('../solana-nft-repository');

describe('solana-nft-repository', () => {
  const locals = { network: { id: 'solana-mainnet', environment: 'mainnet' } };

  beforeEach(() => jest.clearAllMocks());

  it('reads an NFT from the cache under its network-scoped mint key', async () => {
    const cached = { mint: { address: 'mint-1' } };
    helper.getFromCache.mockResolvedValue(cached);

    await expect(repository.getByAddress('mint-1', locals)).resolves.toBe(cached);
    expect(helper.getCacheKeyFor).toHaveBeenCalledWith(
      'solana-nfts',
      'mintAddress',
      'mint-1',
      locals
    );
    expect(helper.getFromCache).toHaveBeenCalledWith('cache-key');
  });

  it('stores an NFT under the same key for an hour', async () => {
    const nft = { mint: { address: 'mint-2' } };

    await repository.saveByAddress('mint-2', nft, locals);

    expect(helper.getCacheKeyFor).toHaveBeenCalledWith(
      'solana-nfts',
      'mintAddress',
      'mint-2',
      locals
    );
    expect(helper.storeInCache).toHaveBeenCalledWith('cache-key', nft, 3600);
  });
});
