'use strict';

const { cachedFirstPage } = require('../solana-transaction-service');
const {
  clearTransactionHistoryCache,
} = require('../../../infrastructure/cache/transaction-history-cache');

const ADDRESS = 'GrqhvnERtNP4Q97s5e2YiPC7zfUBtxQqk6knPa178Cs9';
const locals = { network: { id: 'solana-mainnet' } };

describe('solana-transaction-service.cachedFirstPage', () => {
  beforeEach(() => clearTransactionHistoryCache());

  it('loads a first page once and serves what the loader shaped', async () => {
    const load = jest.fn(async () => ({ data: ['shaped'] }));

    const first = await cachedFirstPage(ADDRESS, { pageSize: '10' }, locals, load);
    const second = await cachedFirstPage(ADDRESS, { pageSize: '010', unread: 'x' }, locals, load);

    expect(first).toEqual({ data: ['shaped'] });
    expect(second).toEqual(first);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never caches a later page', async () => {
    const load = jest.fn(async () => ({ data: [] }));

    await cachedFirstPage(ADDRESS, { pageToken: 'abc' }, locals, load);
    await cachedFirstPage(ADDRESS, { pageToken: 'abc' }, locals, load);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('rejects when the loader throws, on either path', async () => {
    const load = () => {
      throw new Error('boom');
    };

    await expect(cachedFirstPage(ADDRESS, {}, locals, load)).rejects.toThrow('boom');
    await expect(cachedFirstPage(ADDRESS, { pageToken: 'abc' }, locals, load)).rejects.toThrow(
      'boom'
    );
  });
});
