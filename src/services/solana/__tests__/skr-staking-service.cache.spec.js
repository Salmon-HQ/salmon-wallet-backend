'use strict';

jest.mock('../../../infrastructure/cache/cache-helper', () => ({
  withSingleFlight: jest.fn(async (_key, { rebuild }) => rebuild()),
  getCacheKeyFor: (entity, property, value, locals) =>
    `${locals.network.id}:${entity}:${property}:${value}`,
}));

const { withSingleFlight } = require('../../../infrastructure/cache/cache-helper');
const { cachedStake } = require('../skr-staking-service');

describe('skr-staking-service.cachedStake', () => {
  it('keeps one entry per network and owner, with the stake lifetimes, rebuilt by the loader', async () => {
    const locals = { network: { id: 'solana-mainnet' } };
    const load = jest.fn(async () => ({ shaped: true }));

    await expect(cachedStake('OWNER', locals, load)).resolves.toEqual({ shaped: true });
    expect(withSingleFlight).toHaveBeenCalledWith('solana-mainnet:skr_stake:owner:OWNER', {
      ttl: 60,
      staleTtl: 600,
      lockMs: 10000,
      rebuild: load,
      locals,
    });
  });
});
