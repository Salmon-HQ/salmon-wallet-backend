'use strict';
const util = require('util');

jest.mock('@solana/web3.js', () => {
  const getParsedTransaction = jest.fn();
  const getSignaturesForAddress = jest.fn();
  const mockConnection = jest.fn(() => ({
    getParsedTransaction,
    getSignaturesForAddress,
  }));

  return {
    Connection: mockConnection,
    PublicKey: jest.fn((value) => ({ value })),
  };
});

// `solana-transaction-service` now consumes the provider resolver (`./providers`)
// instead of the raw helius-transaction-service. The test stubs the resolver
// methods directly — provider routing is covered by providers.spec.js.
jest.mock('../providers', () => ({
  getEnhancedTransactions: jest.fn(),
  getEnhancedTransactionHistory: jest.fn(),
  getNftMetadataBatch: jest.fn(),
  isTransactionParsed: jest.fn(),
  // Gate moved to resolver — default to true so existing test fixtures keep
  // exercising the enhanced path. Tests that assert the testnet skip override
  // this per-test.
  isEnhancedApiSupported: jest.fn(() => true),
}));

jest.mock('../solana-ft-service', () => ({
  list: jest.fn(),
  getByMints: jest.fn().mockResolvedValue([]),
}));

// The RPC fallback path preloads resource lookups via solana-rpc-enrichment;
// stub its data sources so unit tests stay hermetic.
jest.mock('../solana-nft-service', () => ({
  find: jest.fn(),
}));

jest.mock('../solana-address-service', () => ({
  getTokenAccounts: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../resources/solana/helius-transaction-resource', () => {
  const mock = jest.fn();
  // The service imports the real shared helper from the resource module.
  mock.buildTokenLookup = jest.requireActual(
    '../../../resources/solana/helius-transaction-resource'
  ).buildTokenLookup;
  return mock;
});

const { Connection } = require('@solana/web3.js');
const heliusService = require('../providers');
const solanaFtService = require('../solana-ft-service');
const heliusTransactionResource = require('../../../resources/solana/helius-transaction-resource');
const service = require('../solana-transaction-service');

describe('Solana Transaction Service - unit tests', () => {
  const locals = {
    network: {
      id: 'solana-mainnet',
      environment: 'mainnet',
      config: {
        nodeUrl: 'https://mainnet.helius-rpc.com/?api-key=test-helius-key',
      },
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('should batch NFT metadata per page and reuse it for each transformed transaction', async () => {
    const address = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
    const nftMetadataByMint = new Map([
      ['nft-1', { name: 'NFT One' }],
      ['nft-2', { name: 'NFT Two' }],
    ]);

    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [
        {
          signature: 'sig-1',
          timestamp: 123,
          tokenTransfers: [{ mint: 'nft-1', tokenStandard: 'NonFungible' }],
        },
        {
          signature: 'sig-2',
          timestamp: 122,
          tokenTransfers: [
            { mint: 'nft-1', tokenStandard: 'NonFungible' },
            { mint: 'nft-2', tokenStandard: 'NonFungibleEdition' },
          ],
        },
      ],
      meta: {
        nextPageToken: 'sig-2',
      },
    });

    heliusService.getNftMetadataBatch.mockResolvedValue(nftMetadataByMint);
    solanaFtService.getByMints.mockResolvedValue([{ id: 'token-1', name: 'USD Coin' }]);
    heliusTransactionResource.mockImplementation(async (tx, txAddress, tokenLookup, options) => ({
      id: tx.signature,
      timestamp: tx.timestamp,
      status: 'completed',
      type: 'receive',
      inputs: [],
      outputs: [],
      hasMetadata: options.nftMetadataByMint === nftMetadataByMint,
      hasTokenLookup: tokenLookup instanceof Map,
      txAddress,
    }));

    const result = await service.getTransactions(address, { pageSize: 10 }, locals);

    expect(heliusService.getEnhancedTransactionHistory).toHaveBeenCalledWith(
      address,
      { before: undefined, limit: 10 },
      'mainnet'
    );
    expect(heliusService.getNftMetadataBatch).toHaveBeenCalledTimes(1);
    expect(heliusService.getNftMetadataBatch).toHaveBeenCalledWith(
      expect.arrayContaining(['nft-1', 'nft-2']),
      'mainnet'
    );
    expect(heliusTransactionResource).toHaveBeenCalledTimes(2);
    expect(result.data).toHaveLength(2);
    result.data.forEach((tx) => {
      expect(tx._source).toBe('enriched');
      expect(tx.hasMetadata).toBe(true);
      expect(tx.hasTokenLookup).toBe(true);
    });
  });

  test('should skip token list loading when the page has only native transfers', async () => {
    const address = '9mpJyg7iEse9rPMP1tdiSdSAYbLJX6nJyGbNkbT3SAd3';

    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [
        {
          signature: 'sig-native',
          timestamp: 123,
          type: 'TRANSFER',
          nativeTransfers: [
            {
              amount: 1000,
              fromUserAccount: 'sender-address',
              toUserAccount: address,
            },
          ],
          tokenTransfers: [],
        },
      ],
      meta: {
        nextPageToken: 'sig-native',
      },
    });

    heliusTransactionResource.mockImplementation(async (tx, txAddress, tokenLookup, options) => ({
      id: tx.signature,
      timestamp: tx.timestamp,
      status: 'completed',
      type: 'receive',
      inputs: [],
      outputs: [],
      hasTokenLookup: tokenLookup instanceof Map,
      metadataSize: options.nftMetadataByMint.size,
      txAddress,
    }));

    const result = await service.getTransactions(address, { pageSize: 10 }, locals);

    expect(solanaFtService.getByMints).not.toHaveBeenCalled();
    expect(heliusService.getNftMetadataBatch).not.toHaveBeenCalled();
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      _source: 'enriched',
      hasTokenLookup: true,
      metadataSize: 0,
    });
  });

  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const SPAM = 'SPAMmint111111111111111111111111111111111111';
  const address = '9mpJyg7iEse9rPMP1tdiSdSAYbLJX6nJyGbNkbT3SAd3';
  const receiveOf = (signature, mint) => ({
    signature,
    timestamp: 1,
    type: 'TRANSFER',
    feePayer: 'airdropper',
    tokenTransfers: [
      { fromUserAccount: 'airdropper', toUserAccount: address, mint, tokenStandard: 'Fungible' },
    ],
    nativeTransfers: [],
  });
  const passThroughResource = () =>
    heliusTransactionResource.mockImplementation(async (tx, _address, tokenLookup) => ({
      id: tx.signature,
      type: 'receive',
      feePayer: tx.feePayer,
      inputs: tx.tokenTransfers.map((t) => ({ contract: t.mint })),
      outputs: [],
      token: tokenLookup.get(tx.tokenTransfers[0].mint),
    }));

  test('resolves page metadata per mint (catalog + DAS) in the shape the resource reads', async () => {
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [receiveOf('sig-usdc', USDC)],
      meta: {},
    });
    solanaFtService.getByMints.mockResolvedValue([
      { id: USDC, symbol: 'USDC', decimals: 6, icon: 'https://cdn/usdc.png', tags: ['verified'] },
    ]);
    passThroughResource();

    const result = await service.getTransactions(address, { pageSize: 10 }, locals);

    expect(solanaFtService.getByMints).toHaveBeenCalledWith([USDC], locals);
    expect(result.data[0].token).toMatchObject({
      address: USDC,
      symbol: 'USDC',
      decimals: 6,
      logoURI: 'https://cdn/usdc.png',
    });
  });

  test('hides an incoming transfer of an unverified token unless includeSpam=true', async () => {
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [receiveOf('sig-usdc', USDC), receiveOf('sig-spam', SPAM)],
      meta: { nextPageToken: 'next' },
    });
    solanaFtService.getByMints.mockResolvedValue([
      { id: USDC, symbol: 'USDC', decimals: 6, tags: ['verified'] },
      { id: SPAM, symbol: 'SPAM', decimals: 0, tags: [] },
    ]);
    passThroughResource();

    const hidden = await service.getTransactions(address, { pageSize: 10 }, locals);
    expect(hidden.data.map((t) => t.id)).toEqual(['sig-usdc']);
    expect(hidden.meta).toEqual({ nextPageToken: 'next', hidden: 1 });

    const shown = await service.getTransactions(
      address,
      { pageSize: 10, includeSpam: 'true' },
      locals
    );
    expect(shown.data.map((t) => t.id)).toEqual(['sig-usdc', 'sig-spam']);
    expect(shown.meta.hidden).toBe(0);
  });

  test('hides housekeeping — token accounts closed for their rent — and counts it', async () => {
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [receiveOf('sig-usdc', USDC), { ...receiveOf('sig-cleanup', USDC), feePayer: address }],
      meta: {},
    });
    solanaFtService.getByMints.mockResolvedValue([
      { id: USDC, symbol: 'USDC', decimals: 6, tags: ['verified'] },
    ]);
    heliusTransactionResource.mockImplementation(async (tx) => ({
      id: tx.signature,
      type: tx.feePayer === address ? 'interaction' : 'receive',
      action: tx.feePayer === address ? 'accounts_closed' : undefined,
      feePayer: tx.feePayer,
      inputs: [{ contract: USDC }],
      outputs: [],
    }));

    const result = await service.getTransactions(address, { pageSize: 10 }, locals);
    expect(result.data.map((t) => t.id)).toEqual(['sig-usdc']);
    expect(result.meta.hidden).toBe(1);
  });

  test('hides a received NFT with no verified collection; keeps one whose metadata did not load', async () => {
    const nftReceive = (signature, mint) => ({
      ...receiveOf(signature, mint),
      tokenTransfers: [
        {
          fromUserAccount: 'airdropper',
          toUserAccount: address,
          mint,
          tokenStandard: 'NonFungible',
        },
      ],
    });
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [
        nftReceive('sig-real', 'real'),
        nftReceive('sig-bait', 'bait'),
        nftReceive('sig-unknown', 'unknown'),
      ],
      meta: {},
    });
    heliusService.getNftMetadataBatch.mockResolvedValue(
      new Map([
        ['real', { name: 'Real', verifiedCollection: true }],
        ['bait', { name: 'USDC reward', verifiedCollection: false }],
      ])
    );
    heliusTransactionResource.mockImplementation(async (tx) => ({
      id: tx.signature,
      type: 'receive',
      feePayer: tx.feePayer,
      inputs: tx.tokenTransfers.map((t) => ({ contract: t.mint, isNft: true })),
      outputs: [],
    }));

    const hidden = await service.getTransactions(address, { pageSize: 10 }, locals);
    expect(hidden.data.map((t) => t.id)).toEqual(['sig-real', 'sig-unknown']);
    expect(hidden.meta.hidden).toBe(1);

    const shown = await service.getTransactions(
      address,
      { pageSize: 10, includeSpam: 'true' },
      locals
    );
    expect(shown.data).toHaveLength(3);
  });

  test('never hides a transfer the user signed, even of an unverified token', async () => {
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({
      data: [{ ...receiveOf('sig-self', SPAM), feePayer: address }],
      meta: {},
    });
    solanaFtService.getByMints.mockResolvedValue([{ id: SPAM, tags: [] }]);
    passThroughResource();

    const result = await service.getTransactions(address, { pageSize: 10 }, locals);
    expect(result.data.map((t) => t.id)).toEqual(['sig-self']);
    expect(result.meta.hidden).toBe(0);
  });

  test('falls back to RPC history, bounded by the request budget, when the enriched history fails', async () => {
    const address = 'fallback-history-address';
    const getParsedTransaction = jest.fn().mockResolvedValue({ slot: 321, meta: { err: null } });
    const getSignaturesForAddress = jest.fn().mockResolvedValue([{ signature: 'sig-1' }]);

    heliusService.getEnhancedTransactionHistory.mockRejectedValue(new Error('timeout'));
    Connection.mockImplementation(() => ({
      getSignaturesForAddress,
      getParsedTransaction,
    }));

    const result = await service.getTransactions(address, { pageSize: 1 }, locals);

    expect(Connection).toHaveBeenCalledWith(
      locals.network.config.nodeUrl,
      expect.objectContaining({ commitment: 'confirmed', disableRetryOnRateLimit: true })
    );
    expect(getSignaturesForAddress).toHaveBeenCalled();
    expect(getParsedTransaction).toHaveBeenCalledWith('sig-1', {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 1,
    });
    expect(result).toEqual({
      data: [
        {
          address,
          signature: 'sig-1',
          slot: 321,
          meta: { err: null },
          _source: 'rpc-standard',
        },
      ],
      meta: {
        nextPageToken: 'sig-1',
      },
    });
  });

  test('never logs the Triton token when falling back to RPC history', async () => {
    const token = 'triton-secret-token-1234567890';
    const nodeUrl = `https://tenant.solana-mainnet.rpcpool.com/${token}`;
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    heliusService.getEnhancedTransactionHistory.mockRejectedValue(
      new Error(`request to ${nodeUrl} failed`)
    );
    Connection.mockImplementation(() => ({
      getSignaturesForAddress: jest.fn().mockResolvedValue([{ signature: 'sig-1' }]),
      getParsedTransaction: jest.fn().mockResolvedValue({ slot: 1, meta: { err: null } }),
    }));

    await service.getTransactions(
      'fallback-history-address',
      { pageSize: 1 },
      { network: { ...locals.network, config: { nodeUrl } } }
    );

    const printed = [...log.mock.calls, ...error.mock.calls]
      .map((args) => util.format(...args))
      .join('\n');
    expect(printed).toContain('tenant.solana-mainnet.rpcpool.com');
    expect(printed).not.toContain(token);
    log.mockRestore();
    error.mockRestore();
  });

  test('skips enhanced path entirely when isEnhancedApiSupported returns false (testnet)', async () => {
    const address = 'testnet-address';
    heliusService.isEnhancedApiSupported.mockReturnValueOnce(false);

    const getParsedTransaction = jest.fn().mockResolvedValue({ slot: 999, meta: { err: null } });
    const getSignaturesForAddress = jest.fn().mockResolvedValue([{ signature: 'tn-sig' }]);
    Connection.mockImplementation(() => ({
      getSignaturesForAddress,
      getParsedTransaction,
    }));

    const result = await service.getTransactions(
      address,
      { pageSize: 1 },
      {
        network: {
          id: 'solana-testnet',
          environment: 'testnet',
          config: { nodeUrl: 'https://testnet.solana.com' },
        },
      }
    );

    expect(heliusService.getEnhancedTransactionHistory).not.toHaveBeenCalled();
    expect(getSignaturesForAddress).toHaveBeenCalled();
    expect(result.data[0]).toMatchObject({ signature: 'tn-sig', _source: 'rpc-standard' });
  });

  test('should throw when RPC fallback is required but nodeUrl is missing', async () => {
    heliusService.getEnhancedTransactionHistory.mockRejectedValue(new Error('timeout'));

    await expect(
      service.getTransactions(
        'address-without-rpc',
        { pageSize: 1 },
        {
          network: {
            id: 'solana-mainnet',
            environment: 'mainnet',
            config: {},
          },
        }
      )
    ).rejects.toThrow('No RPC URL configured for network');
  });

  test('caps the enhanced page size at the Helius maximum', async () => {
    heliusService.getEnhancedTransactionHistory.mockResolvedValue({ data: [], meta: {} });

    await service.getTransactions('capped-address', { pageSize: 5000 }, locals);

    expect(heliusService.getEnhancedTransactionHistory).toHaveBeenCalledWith(
      'capped-address',
      { before: undefined, limit: 100 },
      'mainnet'
    );
  });

  test('caps the RPC fallback page at the enriched maximum and defaults it like the enriched path', async () => {
    const getSignaturesForAddress = jest.fn().mockResolvedValue([]);
    heliusService.getEnhancedTransactionHistory.mockRejectedValue(new Error('timeout'));
    Connection.mockImplementation(() => ({
      getSignaturesForAddress,
      getParsedTransaction: jest.fn(),
    }));

    await service.getTransactions('capped-rpc-address', { pageSize: 1000 }, locals);
    await service.getTransactions('default-rpc-address', {}, locals);

    expect(getSignaturesForAddress.mock.calls[0][1]).toMatchObject({ limit: 25 });
    expect(getSignaturesForAddress.mock.calls[1][1]).toMatchObject({ limit: 10 });
  });

  test.each([
    ['upstream_rate_limited', 'triton'],
    ['upstream_unavailable', 'triton'],
    ['request_budget_exhausted', undefined],
  ])(
    'fails fast instead of falling back to RPC when the enriched path answers %s (%s)',
    async (errorCode, provider) => {
      const refused = Object.assign(new Error('refused'), { statusCode: 503, errorCode, provider });
      heliusService.getEnhancedTransactionHistory.mockRejectedValue(refused);

      await expect(service.getTransactions('busy-address', { pageSize: 20 }, locals)).rejects.toBe(
        refused
      );
      expect(Connection).not.toHaveBeenCalled();
    }
  );

  // The enriched page also reads the token catalog (CoinGecko); its refusal
  // says nothing about Triton, which the fallback reads.
  test('still falls back to RPC when another provider refused', async () => {
    const getSignaturesForAddress = jest.fn().mockResolvedValue([]);
    heliusService.getEnhancedTransactionHistory.mockRejectedValue(
      Object.assign(new Error('open'), {
        statusCode: 503,
        errorCode: 'upstream_unavailable',
        provider: 'coingecko',
      })
    );
    Connection.mockImplementation(() => ({
      getSignaturesForAddress,
      getParsedTransaction: jest.fn(),
    }));

    await service.getTransactions('catalog-down-address', { pageSize: 20 }, locals);

    expect(getSignaturesForAddress).toHaveBeenCalled();
  });
});
