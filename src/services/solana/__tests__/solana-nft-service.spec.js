'use strict';

const provider = require('../providers');
const repository = require('../../../repositories/solana/solana-nft-repository');
const burnService = require('../burn-service');
const addressService = require('../solana-address-service');
const service = require('../solana-nft-service');
const { SolanaNftNotFoundError } = require('../solana-nft-burn-errors');

jest.mock('../../../repositories/solana/solana-nft-repository');
jest.mock('../providers', () => ({
  ...jest.requireActual('../providers'),
  getNftsByOwner: jest.fn(),
  getNftByMint: jest.fn(),
}));
jest.mock('../burn-service', () => ({
  burnMasterEditionTransaction: jest.fn(),
  burnEditionsTransaction: jest.fn(),
  burnProgrammableNftTransaction: jest.fn(),
  burnCompressedNftTransaction: jest.fn(),
}));
jest.mock('../solana-address-service');
jest.mock('../nft-metadata-hydrator', () => ({
  hydrateMany: jest.fn(async (nfts) => nfts),
  hydrate: jest.fn(async (nft) => nft),
}));

describe('Solana NFT Service - burn transaction', () => {
  const locals = {
    network: {
      config: {
        nodeUrl: 'http://localhost:8899',
      },
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('throws not found when the NFT does not exist', async () => {
    provider.getNftByMint.mockResolvedValue(null);

    await expect(
      service.createBurnTransaction('missing-mint', 'owner-address', locals)
    ).rejects.toBeInstanceOf(SolanaNftNotFoundError);
  });

  test('uses compressed burn for compressed NFTs', async () => {
    provider.getNftByMint.mockResolvedValue({
      tokenStandard: 'V1_NFT',
      compressed: true,
      edition: { isOriginal: true },
    });
    burnService.burnCompressedNftTransaction.mockResolvedValue({ transaction: 'compressed' });

    const result = await service.createBurnTransaction('compressed-mint', 'owner-address', locals);

    expect(burnService.burnCompressedNftTransaction).toHaveBeenCalledWith(
      'compressed-mint',
      'owner-address',
      locals
    );
    expect(burnService.burnMasterEditionTransaction).not.toHaveBeenCalled();
    expect(burnService.burnEditionsTransaction).not.toHaveBeenCalled();
    expect(result).toEqual({ transaction: 'compressed' });
  });

  test('uses programmable burn for programmable NFTs', async () => {
    provider.getNftByMint.mockResolvedValue({
      tokenStandard: 'ProgrammableNonFungible',
      compressed: false,
      edition: { isOriginal: true },
    });
    burnService.burnProgrammableNftTransaction.mockResolvedValue({ transaction: 'pnft' });

    const result = await service.createBurnTransaction('pnft-mint', 'owner-address', locals);

    expect(burnService.burnProgrammableNftTransaction).toHaveBeenCalledWith(
      'pnft-mint',
      'owner-address',
      locals
    );
    expect(result).toEqual({ transaction: 'pnft' });
  });

  test('uses master edition burn for original editions', async () => {
    provider.getNftByMint.mockResolvedValue({
      tokenStandard: 'V1_NFT',
      compressed: false,
      edition: { isOriginal: true },
    });
    burnService.burnMasterEditionTransaction.mockResolvedValue({ transaction: 'master' });

    const result = await service.createBurnTransaction('master-mint', 'owner-address', locals);

    expect(burnService.burnMasterEditionTransaction).toHaveBeenCalledWith(
      'master-mint',
      'owner-address',
      locals
    );
    expect(result).toEqual({ transaction: 'master' });
  });

  test('uses edition burn for printed editions', async () => {
    provider.getNftByMint.mockResolvedValue({
      tokenStandard: 'V1_NFT',
      compressed: false,
      edition: { isOriginal: false },
    });
    addressService.findAssociatedTokenAddress.mockResolvedValue('ata-address');
    burnService.burnEditionsTransaction.mockResolvedValue({ transaction: 'edition' });

    const result = await service.createBurnTransaction('edition-mint', 'owner-address', locals);

    expect(addressService.findAssociatedTokenAddress).toHaveBeenCalledWith(
      'owner-address',
      'edition-mint'
    );
    expect(burnService.burnEditionsTransaction).toHaveBeenCalledWith(
      'edition-mint',
      'ata-address',
      'owner-address',
      locals
    );
    expect(result).toEqual({ transaction: 'edition' });
  });
});

describe('Solana NFT Service - list', () => {
  it('leaves the page name counts on locals for the resource spam scoring', async () => {
    const page = {
      data: [{ name: 'Limited Drop' }, { name: 'Limited Drop' }, { name: 'Limited Drop #3' }],
      pagination: { total: 3 },
    };
    provider.getNftsByOwner.mockResolvedValue(page);
    const locals = {};

    const result = await service.list({ publicKey: 'owner' }, locals);

    expect(result.data).toEqual(page.data);
    expect(locals.nftNameCounts).toEqual({ 'limited drop': 3 });
  });

  it('passes an empty page through untouched', async () => {
    provider.getNftsByOwner.mockResolvedValue(null);
    const locals = {};

    expect(await service.list({ publicKey: 'owner' }, locals)).toBeNull();
    expect(locals.nftNameCounts).toBeUndefined();
  });
});

describe('Solana NFT Service - filterSpam', () => {
  const service = require('../solana-nft-service');

  const clean = { mint: 'a', spamScore: 0, spamReasons: [] };
  const scored = { mint: 'b', spamScore: 3, spamReasons: ['no_collection'] };
  const blacklisted = { mint: 'c', spamScore: 0, spamReasons: [], blacklisted: true };

  it('drops null entries and spam NFTs by default, counting what it hid', () => {
    expect(service.filterSpam([clean, null, scored, blacklisted])).toEqual({
      data: [clean],
      hidden: { spam: 2, fungible: 1 },
    });
  });

  it('keeps spam NFTs (but not nulls) when includeSpam is true', () => {
    expect(service.filterSpam([clean, null, scored, blacklisted], true)).toEqual({
      data: [clean, scored, blacklisted],
      hidden: { spam: 0, fungible: 1 },
    });
  });
});

describe('Solana NFT Service - find', () => {
  const locals = { network: { id: 'solana-mainnet' } };

  beforeEach(() => {
    jest.clearAllMocks();
    repository.getByAddress.mockResolvedValue(null);
  });

  it('returns the cached NFT without reading the provider', async () => {
    const cached = { mint: { address: 'mint-1' } };
    repository.getByAddress.mockResolvedValue(cached);

    const result = await service.find('mint-1', locals);

    expect(repository.getByAddress).toHaveBeenCalledWith('mint-1', locals);
    expect(result).toBe(cached);
    expect(provider.getNftByMint).not.toHaveBeenCalled();
    expect(repository.saveByAddress).not.toHaveBeenCalled();
  });

  it('reads the provider on a miss and caches what it returns', async () => {
    const transformed = { mint: { address: 'mint-2' }, owner: 'owner-2', name: 'Mint Two' };
    provider.getNftByMint.mockResolvedValue(transformed);

    const result = await service.find('mint-2', locals);

    expect(provider.getNftByMint).toHaveBeenCalledWith('mint-2', locals);
    expect(result).toBe(transformed);
    expect(repository.saveByAddress).toHaveBeenCalledWith('mint-2', transformed, locals);
  });

  it('does not cache when the provider returns null', async () => {
    provider.getNftByMint.mockResolvedValue(null);

    const result = await service.find('mint-3', locals);

    expect(result).toBeNull();
    expect(repository.saveByAddress).not.toHaveBeenCalled();
  });
});
