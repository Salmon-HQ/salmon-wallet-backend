'use strict';

jest.mock('axios');
jest.mock('../../../infrastructure/providers/provider-client', () => ({
  providerCall: jest.fn((_name, run) => run({ timeout: 10000, signal: undefined })),
}));
jest.mock('../../../infrastructure/cache/cache-helper', () => {
  const store = new Map();
  return {
    __store: store,
    getCacheKeyFor: (entity, property, value) => `${entity}:${property}:${value}`,
    getFromCache: jest.fn(async (key) => store.get(key) ?? null),
    getManyFromCache: jest.fn(async (keys) => new Map(keys.map((k) => [k, store.get(k) ?? null]))),
    storeInCache: jest.fn(async (key, value) => store.set(key, value)),
  };
});

jest.mock('../../shared/coingecko-service', () => ({ getTokenPrices: jest.fn() }));
jest.mock('../token-catalog-service', () => ({ logoOf: jest.fn() }));

const axios = require('axios');
const coingecko = require('../../shared/coingecko-service');
const catalog = require('../token-catalog-service');
const cache = require('../../../infrastructure/cache/cache-helper');
const { getSkrStake, ownerEvents, recordSharePrice } = require('../skr-staking-service');

const OWNER = 'CzNRNm6vbDiJ2MG96Lw4gSZW1gSjeV6DgSEAjCULxXcJ';
const POSITION = '7yFnVkeEk4Qd6jgGsjrU4rhYDd7UQ985ah1VgWNg8m58';
const locals = { network: { environment: 'mainnet', id: 'solana-mainnet' } };
const NOW = Date.parse('2026-10-08T21:00:00Z');

// Recorded on mainnet (see skr-staking-pure.spec.js).
const USER_STAKE =
  'ZjWjawmKV5n+MMd0OFYtRe9beSkvYc8PNRQ1nYzgszbll2atCImxvN6yIuHcuiojh5VFAnTHMZqEqeXH+9oVh5p2yLbnjozFn7gCUtGNtSuONRWJvQL7jRyzJlcF9a4LANKbp5jhwl3hAJAvUAkAAAAAAAAAAAAAAADKmjsAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
const STAKE_CONFIG =
  '7pcrAwuXP7D/99/RmBWIoUKnBCJppz3tD3Kiqm19wGlNrfxqo58KnyMGfFo+Bf5BRxKnour+Qr52ELzZDL9XFid1g3PLitDYpHK7t3HxKVTi9/Qhl74s+E4dlydE1728RBtKSZ5/fy2TQEIPAAAAAAAAowIAAAAAAAxIb2O1gw8AAAAAAAAAAAAWC51EAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACa+OAN8PIRAA==';
const GUARDIAN_POOL =
  'he7/1tcLvRcwx3Q4Vi1F71t5KS9hzw81FDWdjOCzNuWXZq0IibG83gZ8WJTOnorbS50M0/6yYuuZboUVKKTmfwK8/8Gr9hNs99/RmBWIoUKnBCJppz3tD3Kiqm19wGlNrfxqo58KnyMMSG9jtYMPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABYLnUQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AQAAAAAAAAAAAAAAAAAAAAA=';

const INFLATION_STATE =
  'XdCdJsY+qC34AADBb/KGIwBAQg8AQA0DAIc9AAAAowIAAAAAAA7WcmkAAAAABnxaPgX+QUcSp6Lq/kK+dhC82Qy/VxYndYNzy4rQ2KRyu7dx8SlU4vf0IZe+LPhOHZcnRNe9vEQbSkmef38tk/ff0ZgViKFCpwQiaac97Q9yoqptfcBpTa38aqOfCp8jAAAAAAAAAAAAAAAAAAAAAACBAAAAAAAAAAB2XVQcSwIA';

/** The recorded position with an unstake of 5 SKR requested at `ts`. */
const unstakingPosition = (ts) => {
  const buf = Buffer.from(USER_STAKE, 'base64');
  buf.writeBigUInt64LE(5000000n, 153);
  buf.writeBigInt64LE(BigInt(ts), 161);
  return buf.toString('base64');
};

const rpcWith = ({
  stakeData = USER_STAKE,
  positions = 1,
  signatures = [],
  ownerSignatures = [],
  transactions = {},
} = {}) => {
  axios.post.mockImplementation(async (_url, body) => {
    if (body.method === 'getSignaturesForAddress' && body.params[0] === OWNER) {
      const before = body.params[1]?.before;
      const start = before ? ownerSignatures.findIndex((x) => x.signature === before) + 1 : 0;
      return { data: { result: ownerSignatures.slice(start, start + body.params[1].limit) } };
    }
    if (body.method === 'getTransaction') {
      return { data: { result: transactions[body.params[0]] ?? null } };
    }
    const result = {
      getProgramAccounts: Array.from({ length: positions }, () => ({
        pubkey: POSITION,
        account: { data: [stakeData, 'base64'] },
      })),
      getMultipleAccounts: {
        value: [
          { data: [STAKE_CONFIG, 'base64'] },
          { data: [INFLATION_STATE, 'base64'] },
          { data: [GUARDIAN_POOL, 'base64'] },
        ],
      },
      getAccountInfo: { value: { data: [STAKE_CONFIG, 'base64'] } },
      getSignaturesForAddress: signatures,
      getTokenAccountsByOwner: {
        value: [
          { account: { data: { parsed: { info: { tokenAmount: { amount: '2500000' } } } } } },
          { account: { data: { parsed: { info: { tokenAmount: { amount: '500000' } } } } } },
        ],
      },
    }[body.method];
    return { data: { result } };
  });
};
const calls = (method) => axios.post.mock.calls.filter(([, body]) => body.method === method);

beforeEach(() => {
  jest.clearAllMocks();
  cache.__store.clear();
  coingecko.getTokenPrices.mockResolvedValue(
    new Map([
      ['SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3', { usdPrice: 0.01622, priceChange24h: 1.2 }],
    ])
  );
  process.env.TRITON_RPC_URL = 'https://triton.example/token';
});

test("reads the owner's position with its guardian", async () => {
  rpcWith();

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(result).toMatchObject({
    mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    sharePrice: 1151142678n,
    cooldownSeconds: 172800,
    apy: null,
    usdPrice: 0.01622,
    liquid: 3000000n,
    payouts: {
      intervalSeconds: 172800,
      lastAt: Date.parse('2026-10-08T01:59:42Z'),
      nextAt: Date.parse('2026-10-10T01:59:42Z'),
    },
  });
  const [owner, filter] = calls('getTokenAccountsByOwner')[0][1].params;
  expect(owner).toBe(OWNER);
  expect(filter).toEqual({ mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' });
  expect(result.positions).toEqual([
    {
      address: POSITION,
      staked: 46045707120n,
      earned: 6045707120n,
      guardian: {
        pool: 'DPJ58trLsF9yPrBa2pk6UaRkvqW8hWUYjawe788WBuqr',
        name: 'Solana Mobile Guardian',
        commissionBps: 0,
        active: true,
      },
      unstaking: null,
      stakedSince: null,
      history: [],
    },
  ]);
  const [, filters] = calls('getProgramAccounts')[0][1].params;
  expect(filters.filters).toEqual([{ dataSize: 169 }, { memcmp: { offset: 41, bytes: OWNER } }]);
});

// CzNRNm6v…'s stake event (see skr-staking-pure.spec.js): 40,000 shares at 1.0.
const STAKED =
  'q7FXAAedM1BCdFtfQV7d4NvcKWJq4qRETZazp8e2QL5ezK2PG3PmbjPLQzayLJdBArdHFK2imKRbMNKyBLjAkCjfSW24HiSR79JG1dSyLLwVVSCdFqE8ztW32h7GKJSFcc1qN81A99mz5ySVSsm5fQnrSLJenhUMrnE1PRihxR5JK56AvfhYKkmf1WaLYf6d5PbSexaB9XhHXBTY3zTN5FizqSGKJjYAUPTnzTM7EBXVjZGJCszJbKpJAwZ9uHFa7R4yMFU6iSq8gukZh29ejyyEQ9A2oNTaHMgECEB';
const stakeTx = (blockTime) => ({
  blockTime,
  meta: {
    err: null,
    loadedAddresses: { writable: [], readonly: [] },
    innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, data: STAKED }] }],
  },
  transaction: { message: { accountKeys: [OWNER, 'SKRskrmtL83pcL4YqLWt6iPefDqwXQWHSw9S9vz94BZ'] } },
});

test('records the share price once a day on read, and dates the history from the first record', async () => {
  const yesterday = Date.parse('2026-10-07T09:00:00Z');
  cache.__store.set('skr_share_price:day:2026-10-07', { at: yesterday, sharePrice: '1150500000' });
  rpcWith();

  const first = await getSkrStake(OWNER, locals, NOW);
  await getSkrStake(OWNER, locals, NOW + 60000);

  expect(cache.__store.get('skr_share_price:day:2026-10-08')).toEqual({
    at: NOW,
    sharePrice: '1151142678',
  });
  expect(
    cache.storeInCache.mock.calls.filter(([key]) => key.startsWith('skr_share_price'))
  ).toHaveLength(1);
  expect(first.historySince).toBe(yesterday);
  expect(first.historyAvailable).toBe(true);
  // 40,000 shares × (1.151142678 − 1.1505)
  expect(first.positions[0].history).toEqual([{ at: NOW, earned: 25707120n }]);
});

test("counts a stake's shares in the history only from the moment it was made", async () => {
  cache.__store.set('skr_share_price:day:2026-10-07', {
    at: Date.parse('2026-10-07T09:00:00Z'),
    sharePrice: '1150500000',
  });
  const at = Date.parse('2026-10-08T12:00:00Z') / 1000;
  rpcWith({
    ownerSignatures: [{ signature: 'stake', blockTime: at, err: null }],
    transactions: { stake: stakeTx(at) },
  });

  const { positions } = await getSkrStake(OWNER, locals, NOW);

  // No shares before the stake; 40,000 shares × (1.151142678 − 1.0) after it.
  expect(positions[0].history).toEqual([{ at: NOW, earned: 6045707120n }]);
});

test("leaves the history out, not inexact, when the owner's transactions cannot be read", async () => {
  cache.__store.set('skr_share_price:day:2026-10-07', {
    at: Date.parse('2026-10-07T09:00:00Z'),
    sharePrice: '1150500000',
  });
  rpcWith();
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, body) => {
    if (body.method === 'getSignaturesForAddress' && body.params[0] === OWNER) {
      throw new Error('429');
    }
    return post(url, body);
  });
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(result.positions[0].history).toEqual([]);
  expect(result.historyAvailable).toBe(false);
  expect(result.positions[0].staked).toBe(46045707120n);
  warn.mockRestore();
});

test("leaves the history out when a transaction of the owner's cannot be read yet", async () => {
  cache.__store.set('skr_share_price:day:2026-10-07', {
    at: Date.parse('2026-10-07T09:00:00Z'),
    sharePrice: '1150500000',
  });
  rpcWith({
    ownerSignatures: [
      { signature: 'lagging', blockTime: Date.parse('2026-10-08T08:00:00Z') / 1000, err: null },
    ],
  });
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(result.positions[0].history).toEqual([]);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('[SKR_HISTORY]'));
  expect(cache.__store.has('skr_tx_events:signature:lagging')).toBe(false);
  warn.mockRestore();
});

test('an owner with more transactions than are read gets the history of the days fully read', async () => {
  const day = (iso, sharePrice) =>
    cache.__store.set(`skr_share_price:day:${iso.slice(0, 10)}`, {
      at: Date.parse(iso),
      sharePrice,
    });
  day('2026-10-05T09:00:00Z', '1000000000');
  day('2026-10-06T09:00:00Z', '1100000000');
  day('2026-10-07T09:00:00Z', '1150500000');
  const busy = Date.parse('2026-10-06T12:00:00Z') / 1000;
  const staked = Date.parse('2026-10-06T10:00:00Z') / 1000;
  const other = { ...stakeTx(busy), transaction: { message: { accountKeys: [OWNER, OWNER] } } };
  const noise = Array.from({ length: 200 }, (_, i) => `noise-${i}`);
  rpcWith({
    ownerSignatures: [
      ...noise.map((signature) => ({ signature, blockTime: busy, err: null })),
      { signature: 'stake', blockTime: staked, err: null },
    ],
    transactions: {
      ...Object.fromEntries(noise.map((signature) => [signature, other])),
      stake: stakeTx(staked),
    },
  });

  const result = await getSkrStake(OWNER, locals, NOW);

  // The stake is the 201st transaction and is not read: the day before it
  // (2026-10-06) would be paid on shares not yet held, so it is left out.
  expect(calls('getTransaction')).toHaveLength(200);
  expect(result.positions[0].history).toEqual([{ at: NOW, earned: 25707120n }]);
  expect(result.historySince).toBe(Date.parse('2026-10-07T09:00:00Z'));
});

test('the daily job records the share price, replacing a record read before the payout', async () => {
  cache.__store.set('skr_share_price:day:2026-10-08', {
    at: Date.parse('2026-10-08T00:30:00Z'),
    sharePrice: '1150000000',
  });
  rpcWith();

  await recordSharePrice(locals, NOW);

  expect(cache.__store.get('skr_share_price:day:2026-10-08')).toEqual({
    at: NOW,
    sharePrice: '1151142678',
  });
});

test('says how much is unstaking and when it can be withdrawn', async () => {
  const requested = Math.floor(NOW / 1000) - 3600;
  rpcWith({ stakeData: unstakingPosition(requested) });

  const { positions } = await getSkrStake(OWNER, locals, NOW);

  expect(positions[0].unstaking).toEqual({
    amount: 5000000n,
    withdrawableAt: (requested + 172800) * 1000,
  });
});

test('dates the stake from its oldest indexed transaction, and caches it', async () => {
  rpcWith({
    signatures: [
      { signature: 'b', blockTime: 1790000000 },
      { signature: 'a', blockTime: 1768977867 },
    ],
  });

  const first = await getSkrStake(OWNER, locals, NOW);
  axios.post.mockClear();
  await getSkrStake(OWNER, locals, NOW);

  expect(first.positions[0].stakedSince).toBe(1768977867000);
  expect(calls('getSignaturesForAddress')).toHaveLength(0);
});

test('a wallet without positions answers the global figures and no positions', async () => {
  rpcWith({ positions: 0 });

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(result.positions).toEqual([]);
  expect(result.sharePrice).toBe(1151142678n);
  // Every share in the program at today's share price: 5.03B SKR.
  expect(result.totalStaked).toBe(5026970696857042n);
});

test('answers without a price when the price lookup fails', async () => {
  coingecko.getTokenPrices.mockRejectedValue(new Error('429'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  rpcWith();

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(result.usdPrice).toBeNull();
  expect(result.positions).toHaveLength(1);
  warn.mockRestore();
});

test("carries SKR's logo from the token catalog, whatever the wallet holds", async () => {
  catalog.logoOf.mockResolvedValue('https://assets.coingecko.com/seeker-logo.jpg');
  rpcWith({ positions: 0 });

  const result = await getSkrStake(OWNER, locals, NOW);

  expect(catalog.logoOf).toHaveBeenCalledWith('SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3');
  expect(result.logo).toBe('https://assets.coingecko.com/seeker-logo.jpg');
});

describe('ownerEvents', () => {
  const PROGRAM = 'SKRskrmtL83pcL4YqLWt6iPefDqwXQWHSw9S9vz94BZ';
  // CzNRNm6v…'s stake event (see skr-staking-pure.spec.js).
  const STAKED =
    'q7FXAAedM1BCdFtfQV7d4NvcKWJq4qRETZazp8e2QL5ezK2PG3PmbjPLQzayLJdBArdHFK2imKRbMNKyBLjAkCjfSW24HiSR79JG1dSyLLwVVSCdFqE8ztW32h7GKJSFcc1qN81A99mz5ySVSsm5fQnrSLJenhUMrnE1PRihxR5JK56AvfhYKkmf1WaLYf6d5PbSexaB9XhHXBTY3zTN5FizqSGKJjYAUPTnzTM7EBXVjZGJCszJbKpJAwZ9uHFa7R4yMFU6iSq8gukZh29ejyyEQ9A2oNTaHMgECEB';
  const SINCE = Date.parse('2026-10-01T00:00:00Z');
  const sec = (iso) => Date.parse(iso) / 1000;
  const tx = (blockTime, { err = null, program = PROGRAM } = {}) => ({
    blockTime,
    meta: {
      err,
      loadedAddresses: { writable: [], readonly: [] },
      innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, data: STAKED }] }],
    },
    transaction: { message: { accountKeys: [OWNER, program] } },
  });

  test("reads the share changes in the owner's own transactions since a date, once each", async () => {
    rpcWith({
      ownerSignatures: [
        { signature: 'stake', blockTime: sec('2026-10-05T12:00:00Z'), err: null },
        {
          signature: 'failed',
          blockTime: sec('2026-10-04T12:00:00Z'),
          err: { InstructionError: [] },
        },
        { signature: 'transfer', blockTime: sec('2026-10-03T12:00:00Z'), err: null },
        { signature: 'old', blockTime: sec('2026-09-20T12:00:00Z'), err: null },
      ],
      transactions: {
        stake: tx(sec('2026-10-05T12:00:00Z')),
        transfer: tx(sec('2026-10-03T12:00:00Z'), { program: '11111111111111111111111111111111' }),
      },
    });

    const { events, completeFrom } = await ownerEvents(OWNER, SINCE, locals);

    expect(completeFrom).toBe(SINCE);
    expect(events).toEqual([
      {
        at: Date.parse('2026-10-05T12:00:00Z'),
        position: POSITION,
        sharesDelta: 40000000000n,
        sharePrice: 1000000000n,
      },
    ]);
    // The failed one and the one before `since` are never fetched.
    expect(calls('getTransaction').map(([, body]) => body.params[0])).toEqual([
      'stake',
      'transfer',
    ]);
    // Version 1 is live on mainnet: a reader capped at 0 gets -32015 for one.
    for (const [, body] of calls('getTransaction')) {
      expect(body.params[1].maxSupportedTransactionVersion).toBe(1);
    }

    await ownerEvents(OWNER, SINCE, locals);
    expect(calls('getTransaction')).toHaveLength(2);
  });
});
