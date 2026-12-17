'use strict';

// The two public lists are read through the provider client. The client is
// real here; only the network, the caches and the client's stores are replaced.
jest.mock('axios', () => ({ get: jest.fn() }));
jest.mock('../../../repositories/shared/scam-repository', () => ({
  getUrls: jest.fn().mockResolvedValue(null),
  saveUrls: jest.fn(),
}));
jest.mock('../../../repositories/shared/trustwallet-repository', () => ({
  getTokens: jest.fn().mockResolvedValue(null),
  saveTokens: jest.fn(),
}));
jest.mock('../../../infrastructure/providers/circuit-breaker', () => ({
  check: jest.fn(),
  recordSuccess: jest.fn(),
  recordFailure: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../../infrastructure/providers/shared-rate-limiter', () => ({
  acquire: jest.fn().mockResolvedValue(0),
}));
jest.mock('../../../infrastructure/providers/metrics', () => ({ emit: jest.fn() }));

const http = require('axios');
const breaker = require('../../../infrastructure/providers/circuit-breaker');
const limiter = require('../../../infrastructure/providers/shared-rate-limiter');
const scamService = require('../scam-service');
const trustwalletService = require('../trustwallet-service');

const lists = {
  'scam list': {
    profile: 'phantom-blocklist',
    read: (locals) => scamService.listUrls('solana', locals),
    answer: { data: '- url: example.com\n' },
  },
  'token list': {
    profile: 'trustwallet',
    read: (locals) => trustwalletService.listTokens('ethereum', locals),
    answer: { data: { tokens: [] } },
  },
};
const names = Object.keys(lists);
const locals = (budgetMs = 10000) => ({ deadline: Date.now() + budgetMs });

describe('the public lists are read through the provider client', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    breaker.check.mockResolvedValue();
  });

  it.each(names)(
    '%s: takes a token of its own profile and reads under a deadline',
    async (name) => {
      const { profile, read, answer } = lists[name];
      http.get.mockResolvedValue(answer);

      await read(locals());

      expect(limiter.acquire.mock.calls.map(([used]) => used.name)).toEqual([profile]);
      const [, options] = http.get.mock.calls[0];
      expect(options.timeout).toBeGreaterThan(0);
      expect(options.timeout).toBeLessThanOrEqual(10000);
      expect(options.signal).toBeInstanceOf(AbortSignal);
    }
  );

  it('token list: reads without request locals, as its caller does', async () => {
    http.get.mockResolvedValue({ data: { tokens: [{ address: '0x1' }] } });

    await expect(trustwalletService.listTokens('ethereum')).resolves.toEqual([{ address: '0x1' }]);
    expect(http.get.mock.calls[0][1].timeout).toBeGreaterThan(0);
  });

  it.each(names)('%s: no call leaves while the breaker is open', async (name) => {
    breaker.check.mockRejectedValue(
      Object.assign(new Error('open'), { statusCode: 503, errorCode: 'upstream_unavailable' })
    );

    await expect(lists[name].read(locals())).rejects.toMatchObject({
      errorCode: 'upstream_unavailable',
    });
    expect(http.get).not.toHaveBeenCalled();
  });

  it.each(names)('%s: nothing starts once the request budget is spent', async (name) => {
    await expect(lists[name].read(locals(-1))).rejects.toMatchObject({
      errorCode: 'request_budget_exhausted',
    });
    expect(http.get).not.toHaveBeenCalled();
  });

  it.each(names)('%s: a failed read counts toward the breaker', async (name) => {
    http.get.mockRejectedValue(Object.assign(new Error('boom'), { response: { status: 502 } }));

    await expect(lists[name].read(locals())).rejects.toThrow();
    expect(breaker.recordFailure).toHaveBeenCalled();
  });
});
