'use strict';

jest.mock('axios', () => ({
  get: jest.fn(),
}));

jest.mock('../../repositories/shared/coingecko-repository', () => ({
  getTokensList: jest.fn(),
  saveTokensList: jest.fn(),
  getTokensPrices: jest.fn(),
  saveTokensPrices: jest.fn(),
}));

jest.mock('../../repositories/shared/sanctions-repository', () => ({
  replaceLocalList: jest.fn().mockResolvedValue(undefined),
  getLocalListSize: jest.fn().mockResolvedValue(0),
}));

jest.mock('../../services/solana/skr-staking-service', () => ({
  recordSharePrice: jest.fn().mockResolvedValue(1151142678n),
}));

jest.mock('../../infrastructure/data-source', () => ({
  redis: {
    quit: jest.fn().mockResolvedValue(undefined),
  },
}));

// The provider client is real; only its stores are replaced.
jest.mock('../../infrastructure/providers/circuit-breaker', () => ({
  check: jest.fn(),
  recordSuccess: jest.fn(),
  recordFailure: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../infrastructure/providers/shared-rate-limiter', () => ({
  acquire: jest.fn().mockResolvedValue(0),
}));
jest.mock('../../infrastructure/providers/metrics', () => ({ emit: jest.fn() }));

const http = require('axios');
const breaker = require('../../infrastructure/providers/circuit-breaker');
const limiter = require('../../infrastructure/providers/shared-rate-limiter');
const util = require('util');
const fs = require('fs');
const path = require('path');
const repository = require('../../repositories/shared/coingecko-repository');
const sanctionsRepository = require('../../repositories/shared/sanctions-repository');
const skrStaking = require('../../services/solana/skr-staking-service');
const handler = require('../handler');

const SDN_FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures/sdn-sample.csv'), 'utf8');

const axiosError = (url, headers = {}) => {
  const { AxiosError } = jest.requireActual('axios');
  return new AxiosError(
    'Request failed with status code 500',
    'ERR_BAD_RESPONSE',
    { url, method: 'get', headers },
    { _header: `GET / HTTP/1.1\r\n${Object.entries(headers).map((h) => h.join(': '))}\r\n\r\n` },
    { status: 500, data: {}, headers: {} }
  );
};

describe('jobs/handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // No list held yet, unless a test says otherwise: an answer one test set
    // is not the next test's starting point.
    sanctionsRepository.getLocalListSize.mockResolvedValue(0);
    breaker.check.mockResolvedValue();
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'jest';
  });

  afterEach(() => {
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    delete process.env.COINGECKO_API_KEY;
    jest.useRealTimers();
  });

  it('listTokensJob sends the CoinGecko API key', async () => {
    process.env.COINGECKO_API_KEY = 'test-key';
    http.get.mockResolvedValue({ data: [] });
    repository.getTokensList.mockResolvedValue(null);

    await handler.listTokensJob({ platform: 'bitcoin' });

    expect(http.get).toHaveBeenCalledWith(
      expect.stringContaining('/api/v3/coins/list'),
      expect.objectContaining({ headers: { 'x-cg-demo-api-key': 'test-key' } })
    );
  });

  it('refreshPricesJob sends the CoinGecko API key', async () => {
    process.env.COINGECKO_API_KEY = 'test-key';
    http.get.mockResolvedValue({ data: { bitcoin: { usd: 1 } } });
    repository.getTokensList.mockResolvedValue([{ id: 'bitcoin', last_updated: null }]);
    repository.getTokensPrices.mockResolvedValue([]);

    await handler.refreshPricesJob({ platform: 'bitcoin' });

    expect(http.get).toHaveBeenCalledWith(
      expect.stringContaining('/api/v3/simple/price'),
      expect.objectContaining({ headers: { 'x-cg-demo-api-key': 'test-key' } })
    );
  });

  describe('a failed CoinGecko call', () => {
    const KEY = 'cg-secret-key-1234567890';
    let error;

    beforeEach(() => {
      error = jest.spyOn(console, 'error').mockImplementation(() => {});
      http.get.mockRejectedValue(
        axiosError('https://pro-api.coingecko.com/api/v3/coins/list', { 'x-cg-pro-api-key': KEY })
      );
      repository.getTokensList.mockResolvedValue(null);
    });
    afterEach(() => error.mockRestore());

    it.each(['listTokensJob', 'refreshPricesJob'])('%s never logs the API key', async (job) => {
      await handler[job]({ platform: 'bitcoin' });

      const printed = error.mock.calls.map((args) => util.format(...args)).join('\n');
      expect(printed).toContain('Request failed with status code 500');
      expect(printed).not.toContain(KEY);
    });
  });

  it('listTokensJob filters tokens by platform and preserves existing timestamps', async () => {
    http.get.mockResolvedValue({
      data: [
        { id: 'solana', symbol: 'sol', platforms: { solana: 'So111' } },
        { id: 'bonk', symbol: 'bonk', platforms: { solana: 'DezX' } },
        { id: 'ethereum', symbol: 'eth', platforms: { ethereum: '0x1' } },
      ],
    });
    repository.getTokensList.mockResolvedValue([
      { id: 'bonk', last_updated: '2024-01-01T00:00:00.000Z' },
    ]);

    const response = await handler.listTokensJob({ platform: 'solana' });

    expect(repository.saveTokensList).toHaveBeenCalledWith(
      [
        {
          id: 'solana',
          symbol: 'sol',
          platforms: { solana: 'So111' },
          last_updated: null,
        },
        {
          id: 'bonk',
          symbol: 'bonk',
          platforms: { solana: 'DezX' },
          last_updated: '2024-01-01T00:00:00.000Z',
        },
      ],
      'solana'
    );
    expect(response).toEqual({
      statusCode: 200,
      body: JSON.stringify({ message: 'Token list job completed!' }),
    });
  });

  it('refreshPricesJob updates only outdated token timestamps before saving', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-22T12:00:00.000Z'));

    repository.getTokensList.mockResolvedValue([
      { id: 'btc-token', symbol: 'btc', last_updated: '2026-04-20T00:00:00.000Z' },
      { id: 'ordinals', symbol: 'ordi', last_updated: null },
    ]);
    repository.getTokensPrices.mockResolvedValue([
      { id: 'btc-token', price: { usd: 70000 }, last_updated: '2026-04-20T00:00:00.000Z' },
    ]);
    http.get.mockResolvedValue({
      data: {
        ordinals: { usd: 12.5, usd_24h_change: 3.1 },
      },
    });

    const response = await handler.refreshPricesJob({ platform: 'bitcoin' });

    expect(repository.saveTokensPrices).toHaveBeenCalledWith(
      [
        { id: 'btc-token', price: { usd: 70000 }, last_updated: '2026-04-20T00:00:00.000Z' },
        {
          id: 'ordinals',
          symbol: 'ordi',
          last_updated: '2026-04-22T12:00:00.000Z',
          price: { usd: 12.5, usd_24h_change: 3.1 },
        },
      ],
      'bitcoin'
    );
    expect(repository.saveTokensList).toHaveBeenCalledWith(
      [
        { id: 'btc-token', symbol: 'btc', last_updated: '2026-04-20T00:00:00.000Z' },
        { id: 'ordinals', symbol: 'ordi', last_updated: '2026-04-22T12:00:00.000Z' },
      ],
      'bitcoin'
    );
    expect(response).toEqual({
      statusCode: 200,
      body: JSON.stringify({ message: 'Prices refresh job completed!' }),
    });
  });

  describe('every job reads its provider through the provider client', () => {
    const open = () =>
      breaker.check.mockRejectedValue(
        Object.assign(new Error('open'), { statusCode: 503, errorCode: 'upstream_unavailable' })
      );
    const profilesUsed = () => limiter.acquire.mock.calls.map(([profile]) => profile.name);
    let error;

    beforeEach(() => {
      error = jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => error.mockRestore());

    it('listTokensJob takes a CoinGecko token and reads under a deadline', async () => {
      http.get.mockResolvedValue({ data: [] });
      repository.getTokensList.mockResolvedValue(null);

      await handler.listTokensJob({ platform: 'bitcoin' });

      expect(profilesUsed()).toEqual(['coingecko']);
      const [, options] = http.get.mock.calls[0];
      expect(options.timeout).toBeGreaterThan(0);
      expect(options.timeout).toBeLessThanOrEqual(15000);
      expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it('refreshPricesJob takes a CoinGecko token and keeps its 2 s limit', async () => {
      http.get.mockResolvedValue({ data: { bitcoin: { usd: 1 } } });
      repository.getTokensList.mockResolvedValue([{ id: 'bitcoin', last_updated: null }]);
      repository.getTokensPrices.mockResolvedValue([]);

      await handler.refreshPricesJob({ platform: 'bitcoin' });

      expect(profilesUsed()).toEqual(['coingecko']);
      const [, options] = http.get.mock.calls[0];
      expect(options.timeout).toBeGreaterThan(0);
      expect(options.timeout).toBeLessThanOrEqual(2000);
      expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it('refreshSanctionsJob gives its download 100 s, past the 25 s a request gets', async () => {
      http.get.mockResolvedValue({ data: SDN_FIXTURE });

      await handler.refreshSanctionsJob();

      expect(profilesUsed()).toEqual(['ofac-sdn']);
      const [, options] = http.get.mock.calls[0];
      expect(options.timeout).toBeGreaterThan(95000);
      expect(options.timeout).toBeLessThanOrEqual(100000);
      expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it.each(['listTokensJob', 'refreshPricesJob'])(
      '%s tries CoinGecko once and never waits for a token: its next run is the retry',
      async (job) => {
        http.get.mockRejectedValue(
          Object.assign(new Error('bad gateway'), { response: { status: 502 } })
        );
        repository.getTokensList.mockResolvedValue(
          job === 'listTokensJob' ? null : [{ id: 'bitcoin', last_updated: null }]
        );
        repository.getTokensPrices.mockResolvedValue([]);

        await expect(handler[job]({ platform: 'bitcoin' })).resolves.toMatchObject({
          statusCode: 200,
        });

        expect(http.get).toHaveBeenCalledTimes(1);
        expect(limiter.acquire.mock.calls[0][2]).toEqual({ maxWaitMs: 0 });
        expect(breaker.recordFailure).toHaveBeenCalledTimes(1);
        expect(repository.saveTokensList).not.toHaveBeenCalled();
        expect(repository.saveTokensPrices).not.toHaveBeenCalled();
      }
    );

    it('a sanctions download still arriving at 100 s is cut, fails the invocation and keeps the set held', async () => {
      jest.useFakeTimers();
      http.get.mockImplementation(
        (url, { signal }) =>
          new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('canceled')));
          })
      );

      const run = handler.refreshSanctionsJob();
      const settled = expect(run).rejects.toThrow('canceled');
      await jest.advanceTimersByTimeAsync(99000);
      expect(error).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);
      await settled;

      expect(sanctionsRepository.replaceLocalList).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        '[SANCTIONS_REFRESH]',
        expect.objectContaining({ outcome: 'failed' })
      );
    });

    it('the sanctions download is tried once: tomorrow runs again, and the set held stays', async () => {
      http.get.mockRejectedValue(
        Object.assign(new Error('bad gateway'), { response: { status: 502 } })
      );

      await expect(handler.refreshSanctionsJob()).rejects.toThrow('bad gateway');

      expect(http.get).toHaveBeenCalledTimes(1);
      expect(sanctionsRepository.replaceLocalList).not.toHaveBeenCalled();
    });

    it.each([
      ['listTokensJob', null],
      ['refreshPricesJob', null],
      ['refreshPricesJob', [{ id: 'bitcoin', last_updated: null }]],
    ])(
      '%s makes no CoinGecko call while its breaker is open, and still ends (list held: %j)',
      async (job, list) => {
        open();
        repository.getTokensList.mockResolvedValue(list);
        repository.getTokensPrices.mockResolvedValue([]);

        await expect(handler[job]({ platform: 'bitcoin' })).resolves.toMatchObject({
          statusCode: 200,
        });

        expect(http.get).not.toHaveBeenCalled();
        expect(repository.saveTokensList).not.toHaveBeenCalled();
        expect(repository.saveTokensPrices).not.toHaveBeenCalled();
      }
    );
  });

  describe('recordSkrSharePriceJob', () => {
    it("records SKR's share price for Solana mainnet, where the SKR tab reads it", async () => {
      const result = await handler.recordSkrSharePriceJob();

      const [locals] = skrStaking.recordSharePrice.mock.calls[0];
      expect(locals.network.id).toBe('solana-mainnet');
      expect(JSON.parse(result.body).message).toMatch(/1151142678/);
    });

    it('fails the invocation without the Triton token in its log or its error', async () => {
      const token = 'triton-secret-token-1234567890';
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      skrStaking.recordSharePrice.mockRejectedValueOnce(
        axiosError(`https://tenant.solana-mainnet.rpcpool.com/${token}`)
      );

      const thrown = await handler.recordSkrSharePriceJob().catch((e) => e);

      expect(thrown).toBeInstanceOf(Error);
      // The Lambda runtime logs a rejected invocation with JSON.stringify.
      expect(JSON.stringify(thrown)).not.toContain(token);
      expect(util.inspect(thrown)).not.toContain(token);
      const printed = error.mock.calls.map((args) => util.format(...args)).join('\n');
      expect(printed).toContain('Request failed with status code 500');
      expect(printed).not.toContain(token);
      error.mockRestore();
    });

    it('redacts a Triton token the failure message carries', async () => {
      const token = 'triton-secret-token-1234567890';
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      const failure = axiosError(`https://tenant.solana-mainnet.rpcpool.com/${token}`);
      failure.message = `request to https://tenant.solana-mainnet.rpcpool.com/${token} failed`;
      failure.stack = `AxiosError: ${failure.message}\n    at post`;
      skrStaking.recordSharePrice.mockRejectedValueOnce(failure);

      const thrown = await handler.recordSkrSharePriceJob().catch((e) => e);

      expect(thrown.message).toContain('rpcpool.com/[REDACTED]');
      expect(JSON.stringify(thrown)).not.toContain(token);
      expect(util.inspect(thrown)).not.toContain(token);
      expect(error.mock.calls.map((args) => util.format(...args)).join('\n')).not.toContain(token);
      error.mockRestore();
    });

    it('still fails the invocation when the failure is not an object', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      skrStaking.recordSharePrice.mockRejectedValueOnce(null);

      const thrown = await handler.recordSkrSharePriceJob().catch((e) => e);

      expect(thrown).toBeInstanceOf(Error);
      expect(thrown).not.toBeInstanceOf(TypeError);
      expect(thrown.message).toBe('null');
      error.mockRestore();
    });
  });

  describe('refreshSanctionsJob', () => {
    let error;
    beforeEach(() => {
      error = jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => error.mockRestore());

    it('extracts every digital-currency address from the SDN CSV, any chain, and replaces the set', async () => {
      http.get.mockResolvedValue({ data: SDN_FIXTURE });

      const result = await handler.refreshSanctionsJob();

      expect(http.get).toHaveBeenCalledWith(
        'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV',
        expect.objectContaining({ responseType: 'text', maxRedirects: 5 })
      );
      const [addresses] = sanctionsRepository.replaceLocalList.mock.calls[0];
      expect(addresses).toContain('42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi'); // SOL
      expect(addresses).toContain('37fKFZQGMqdBkjSUub1jCDWGgSHwv9VxfZ'); // XBT
      expect(addresses).toContain('TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81'); // TRX
      expect(new Set(addresses).size).toBe(addresses.length);
      expect(addresses.length).toBeGreaterThan(10);
      expect(JSON.parse(result.body).message).toMatch(/completed: \d+ addresses/);
    });

    it('keeps the live set when the download parses to zero addresses', async () => {
      http.get.mockResolvedValue({ data: 'ent_num,name\n1,"nobody"\n' });

      await expect(handler.refreshSanctionsJob()).rejects.toThrow(/zero/);

      expect(sanctionsRepository.replaceLocalList).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        '[SANCTIONS_REFRESH]',
        expect.objectContaining({ outcome: 'failed' })
      );
    });

    it('keeps the live set and fails the invocation when the download fails', async () => {
      http.get.mockRejectedValue(new Error('ETIMEDOUT'));
      await expect(handler.refreshSanctionsJob()).rejects.toThrow('ETIMEDOUT');
      expect(sanctionsRepository.replaceLocalList).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        '[SANCTIONS_REFRESH]',
        expect.objectContaining({ outcome: 'failed' })
      );
    });

    it('fails the invocation without the source URL or its headers in the error', async () => {
      const credential = 'sanctions-source-credential-123';
      http.get.mockRejectedValue(
        axiosError(`https://lists.example/sdn.csv?key=${credential}`, {
          authorization: `Bearer ${credential}`,
        })
      );

      const thrown = await handler.refreshSanctionsJob().catch((e) => e);

      expect(thrown).toBeInstanceOf(Error);
      // The Lambda runtime logs a rejected invocation with JSON.stringify.
      expect(JSON.stringify(thrown)).not.toContain(credential);
      expect(util.inspect(thrown)).not.toContain(credential);
    });

    it('refuses a list far smaller than the one held, as a truncated download', async () => {
      http.get.mockResolvedValue({ data: SDN_FIXTURE });
      sanctionsRepository.getLocalListSize.mockResolvedValue(500);
      await expect(handler.refreshSanctionsJob()).rejects.toThrow(/below 50%/);
      expect(sanctionsRepository.replaceLocalList).not.toHaveBeenCalled();
    });
  });
});
