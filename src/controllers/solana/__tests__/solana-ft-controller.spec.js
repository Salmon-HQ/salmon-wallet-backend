'use strict';

jest.mock('../../../../packages/api-utils', () => ({
  decorator: jest.fn(async (_resource, data) => data),
}));
jest.mock('../../../services/solana/solana-ft-service', () => ({
  getByMints: jest.fn(),
  getVerified: jest.fn(),
  search: jest.fn(),
  MAX_MINTS_PER_QUERY: 2,
}));
jest.mock('../../../services/solana/swap/solana-swap-build-service', () => ({
  build: jest.fn(),
  reviewData: jest.fn(async () => ({})),
  resolveAmount: jest.fn(),
  resolveSlippage: jest.fn(),
}));
jest.mock('../../../resources/solana/solana-swap-build-resource', () => 'swap-build-resource');
jest.mock('../../../services/solana/powerups/powerup-catalog-service', () => ({
  isOffered: jest.fn(() => true),
}));
const controller = require('../solana-ft-controller');
const swapBuildService = require('../../../services/solana/swap/solana-swap-build-service');
const tokenService = require('../../../services/solana/solana-ft-service');
const powerupCatalog = require('../../../services/solana/powerups/powerup-catalog-service');

const createRes = () => ({
  locals: {
    network: {
      id: 'solana-mainnet',
      environment: 'mainnet',
    },
  },
  status: jest.fn().mockReturnThis(),
  send: jest.fn(),
  json: jest.fn(),
});

describe('solana-ft-controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('delegates verified token reads to solana-ft-service', async () => {
    const tokens = [{ address: 'verified-1', decimals: 6 }];
    tokenService.getVerified.mockResolvedValue(tokens);
    const res = createRes();

    await controller.verified({ query: {} }, res);

    expect(tokenService.getVerified).toHaveBeenCalledWith(res.locals);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(tokens);
  });

  it('delegates search to solana-ft-service and keeps query validation in controller', async () => {
    const missingRes = createRes();
    await controller.search({ query: {} }, missingRes);
    expect(missingRes.status).toHaveBeenCalledWith(400);
    expect(missingRes.json).toHaveBeenCalledWith({
      error: 'missing_parameter',
      error_description: 'Query parameter "query" is required',
    });
    for (const query of ['a', ' a ', 'x'.repeat(65)]) {
      const shortRes = createRes();
      await controller.search({ query: { query } }, shortRes);
      expect(shortRes.status).toHaveBeenCalledWith(400);
      expect(shortRes.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'invalid_parameter' })
      );
    }
    expect(tokenService.search).not.toHaveBeenCalled();

    const tokens = [{ address: 'search-1', decimals: 6 }];
    tokenService.search.mockResolvedValue(tokens);
    const res = createRes();

    await controller.search({ query: { query: 'sol' } }, res);

    expect(tokenService.search).toHaveBeenCalledWith('sol', res.locals);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(tokens);
  });

  describe('build', () => {
    const TAKER = '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY';
    const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const SOL = 'So11111111111111111111111111111111111111112';
    const query = { inputMint: USDC, outputMint: SOL, publicKey: TAKER, amount: '5' };

    beforeEach(() => {
      swapBuildService.resolveSlippage.mockReturnValue({ slippageBps: 50 });
      swapBuildService.resolveAmount.mockResolvedValue({ amount: '5' });
      swapBuildService.build.mockResolvedValue({ transaction: 'AQID' });
    });

    it('answers 404 not_found when the stage switches the swap Powerup off', async () => {
      powerupCatalog.isOffered.mockReturnValueOnce(false);
      const res = createRes();

      const next = jest.fn();
      controller.validateSwapQuery({ query }, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(powerupCatalog.isOffered).toHaveBeenCalledWith('swap', 'solana-mainnet');
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({
        error: 'not_found',
        error_description: 'Powerup swap is not available on solana-mainnet',
      });
      expect(swapBuildService.build).not.toHaveBeenCalled();
      expect(swapBuildService.reviewData).not.toHaveBeenCalled();
    });

    it('rejects missing required params before any service call', async () => {
      const res = createRes();
      controller.validateSwapQuery({ query: { inputMint: USDC } }, res, jest.fn());
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'missing_parameter',
        error_description: 'Missing required query params: outputMint, publicKey',
      });
      expect(swapBuildService.build).not.toHaveBeenCalled();
      expect(swapBuildService.reviewData).not.toHaveBeenCalled();
    });

    it('validateSwapQuery rejects an invalid address and identical mints, and passes a sound query', async () => {
      let res = createRes();
      controller.validateSwapQuery({ query: { ...query, publicKey: 'nope' } }, res, jest.fn());
      expect(res.json).toHaveBeenCalledWith({
        error: 'invalid_parameter',
        error_description: 'publicKey is not a valid Solana address',
      });

      res = createRes();
      controller.validateSwapQuery({ query: { ...query, outputMint: USDC } }, res, jest.fn());
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error_description: 'inputMint and outputMint must differ' })
      );

      expect(swapBuildService.build).not.toHaveBeenCalled();
      expect(swapBuildService.reviewData).not.toHaveBeenCalled();

      const next = jest.fn();
      controller.validateSwapQuery({ query }, createRes(), next);
      expect(next).toHaveBeenCalledWith();
    });

    it('swapNetworkOnly answers 400 off mainnet and passes on mainnet', () => {
      const res = createRes();
      res.locals.network.id = 'solana-devnet';
      const next = jest.fn();
      controller.swapNetworkOnly({ query }, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error_description: 'Swap is available on solana-mainnet only' })
      );
      expect(next).not.toHaveBeenCalled();

      const ok = createRes();
      controller.swapNetworkOnly({ query }, ok, next);
      expect(next).toHaveBeenCalledWith();
    });

    it('propagates the 400 envelopes from slippage/amount resolution', async () => {
      swapBuildService.resolveAmount.mockResolvedValue({
        error: 'unknown_mint',
        error_description: 'x',
      });
      const res = createRes();
      await controller.build({ query }, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'unknown_mint', error_description: 'x' });
      expect(swapBuildService.build).not.toHaveBeenCalled();
      expect(swapBuildService.reviewData).not.toHaveBeenCalled();
    });

    it('builds with the resolved amount/slippage, never forwarding fee params from the query', async () => {
      const res = createRes();
      await controller.build(
        {
          query: { ...query, uiAmount: '1', slippageBps: '100', swapFeeBps: '0', feeAccount: 'x' },
        },
        res
      );

      expect(swapBuildService.resolveSlippage).toHaveBeenCalledWith('100');
      expect(swapBuildService.build).toHaveBeenCalledWith(
        { inputMint: USDC, outputMint: SOL, publicKey: TAKER, amount: '5', slippageBps: 50 },
        res.locals
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith({ transaction: 'AQID' });
    });

    it('shapes the build together with the review data the service loads for it', async () => {
      const review = { tokens: [{ id: USDC }], prices: new Map() };
      swapBuildService.reviewData.mockResolvedValueOnce(review);
      const res = createRes();

      await controller.build({ query }, res);

      expect(swapBuildService.reviewData).toHaveBeenCalledWith({ transaction: 'AQID' }, res.locals);
      expect(res.send).toHaveBeenCalledWith({ transaction: 'AQID', ...review });
    });
  });
});
