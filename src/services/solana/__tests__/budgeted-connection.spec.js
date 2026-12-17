'use strict';

jest.mock('../../../infrastructure/providers/circuit-breaker', () => ({
  check: jest.fn(),
  recordSuccess: jest.fn(),
  recordFailure: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../../infrastructure/providers/shared-rate-limiter', () => ({
  acquire: jest.fn().mockResolvedValue(0),
}));
jest.mock('../../../infrastructure/providers/metrics', () => ({ emit: jest.fn() }));

const breaker = require('../../../infrastructure/providers/circuit-breaker');
const limiter = require('../../../infrastructure/providers/shared-rate-limiter');
const { PublicKey, SystemProgram } = require('@solana/web3.js');
const { createBudgetedConnection } = require('../budgeted-connection');

const rpcAnswer = (result) =>
  jest.fn(async (_url, init) => {
    const { id } = JSON.parse(init.body);
    return new global.Response(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });

// Testnet is never Triton-hosted, so its calls run on the public profile,
// which never retries: one answer per call keeps these tests exact.
const testnet = (budgetMs = 10000) => ({
  deadline: Date.now() + budgetMs,
  network: { environment: 'testnet' },
});

describe('createBudgetedConnection', () => {
  const realFetch = global.fetch;
  const savedTritonUrl = process.env.TRITON_RPC_URL;

  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
    if (savedTritonUrl === undefined) delete process.env.TRITON_RPC_URL;
    else process.env.TRITON_RPC_URL = savedTritonUrl;
    jest.clearAllMocks();
  });

  it('takes each call from the shared Triton budget behind its breaker', async () => {
    process.env.TRITON_RPC_URL = 'https://tenant.solana-mainnet.rpcpool.com/token';
    global.fetch = rpcAnswer(7);
    const connection = createBudgetedConnection('https://rpc.example', {
      deadline: Date.now() + 10000,
      network: { environment: 'mainnet' },
    });

    await expect(connection.getSlot()).resolves.toBe(7);
    expect(breaker.check).toHaveBeenCalledWith('triton', 'mainnet', expect.any(Object));
    expect(limiter.acquire.mock.calls.map(([profile]) => profile.name)).toEqual(['triton']);
  });

  // The public cluster is not Triton: drawing its calls from the Triton
  // bucket let one address paging testnet history starve mainnet for all.
  it('runs a testnet history page on its own public budget', async () => {
    global.fetch = rpcAnswer([]);
    const connection = createBudgetedConnection('https://api.testnet.solana.com', testnet());

    await expect(
      connection.getSignaturesForAddress(new PublicKey(SystemProgram.programId), { limit: 25 })
    ).resolves.toEqual([]);
    const buckets = limiter.acquire.mock.calls.map(([profile]) => profile.name);
    expect(buckets.length).toBeGreaterThan(0);
    expect(buckets.every((name) => name === 'solana-public')).toBe(true);
  });

  it('never reaches the node while the breaker is open', async () => {
    const open = Object.assign(new Error('open'), {
      statusCode: 503,
      errorCode: 'upstream_unavailable',
    });
    breaker.check.mockRejectedValueOnce(open);
    global.fetch = jest.fn();
    const connection = createBudgetedConnection('https://rpc.example', testnet());

    await expect(connection.getSlot()).rejects.toMatchObject({ errorCode: 'upstream_unavailable' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // fetch resolves on any status, so without this a node answering 5xx was
  // recorded as a success and the breaker never opened.
  it('counts a 5xx answer against the breaker', async () => {
    global.fetch = jest.fn(async () => new global.Response('down', { status: 503 }));
    const connection = createBudgetedConnection('https://rpc.example', testnet());

    await expect(connection.getSlot()).rejects.toThrow(/503/);
    expect(breaker.recordFailure).toHaveBeenCalledWith(
      'solana-public',
      'testnet',
      expect.any(Object)
    );
    expect(breaker.recordSuccess).not.toHaveBeenCalled();
  });

  it('treats a 429 as the throttle it is: no success, no outage', async () => {
    global.fetch = jest.fn(async () => new global.Response('Too Many Requests', { status: 429 }));
    const connection = createBudgetedConnection('https://rpc.example', testnet());

    await expect(connection.getSlot()).rejects.toThrow(/429/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(breaker.recordSuccess).not.toHaveBeenCalled();
    expect(breaker.recordFailure).not.toHaveBeenCalled();
  });

  it('aborts each RPC call when the request budget runs out', async () => {
    global.fetch = jest.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const connection = createBudgetedConnection('https://rpc.example', testnet(50));

    const started = Date.now();
    await expect(connection.getSlot()).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'request_budget_exhausted',
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(breaker.recordFailure).toHaveBeenCalledTimes(1);
  });

  it('names the provider when a call is cut at its own limit with budget left', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const connection = createBudgetedConnection('https://rpc.example', testnet(20000));

    const cut = expect(connection.getSlot()).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'upstream_unavailable',
      provider: 'solana-public',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await cut;

    expect(breaker.recordFailure).toHaveBeenCalledTimes(1);
  });

  describe('on Triton, which tries twice', () => {
    const hangThen = (second) => {
      let calls = 0;
      return jest.fn((url, init) => {
        calls += 1;
        if (calls > 1) return second(url, init);
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
      });
    };
    const mainnet = () => {
      process.env.TRITON_RPC_URL = 'https://tenant.solana-mainnet.rpcpool.com/token';
      return createBudgetedConnection('https://rpc.example', {
        deadline: Date.now() + 100000,
        network: { environment: 'mainnet' },
      });
    };

    it('answers what the second try answers after a first one cut off', async () => {
      jest.useFakeTimers();
      global.fetch = hangThen(rpcAnswer(7));

      const slot = expect(mainnet().getSlot()).resolves.toBe(7);
      await jest.advanceTimersByTimeAsync(31000);
      await slot;

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(breaker.recordFailure).toHaveBeenCalledTimes(1);
    });

    it('reports the failure of the second try as it is, not the cut of the first', async () => {
      jest.useFakeTimers();
      global.fetch = hangThen(async () => new global.Response('{}', { status: 400 }));

      const failed = mainnet()
        .getSlot()
        .then(
          () => null,
          (error) => error
        );
      await jest.advanceTimersByTimeAsync(31000);
      const error = await failed;

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(error).toBeInstanceOf(Error);
      expect(error.errorCode).toBeUndefined();
      expect(error.statusCode).toBeUndefined();
    });
  });

  it('keeps a call cut off apart from one that is answered at the same time', async () => {
    global.fetch = jest.fn((url, init) => {
      const { id, method } = JSON.parse(init.body);
      if (method === 'getSlot')
        return Promise.resolve(
          new global.Response(JSON.stringify({ jsonrpc: '2.0', id, result: 7 }))
        );
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const connection = createBudgetedConnection('https://rpc.example', testnet(50));

    const [slot, height] = await Promise.allSettled([
      connection.getSlot(),
      connection.getBlockHeight(),
    ]);

    expect(slot).toEqual({ status: 'fulfilled', value: 7 });
    expect(height.reason).toMatchObject({ errorCode: 'request_budget_exhausted' });
  });

  it('keeps the cut through a read web3.js rewraps', async () => {
    global.fetch = jest.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const connection = createBudgetedConnection('https://rpc.example', testnet(50));

    await expect(connection.getAccountInfo(SystemProgram.programId)).rejects.toMatchObject({
      errorCode: 'request_budget_exhausted',
    });
  });

  // The headers arriving is not the end of the call: a node trickling its
  // body must still be cut off at the deadline.
  it('reads the body inside the deadline', async () => {
    global.fetch = jest.fn(async (_url, init) => {
      const body = new global.ReadableStream({
        start(controller) {
          controller.enqueue(new global.TextEncoder().encode('{"jsonrpc":'));
          init.signal.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new global.Response(body, { status: 200 });
    });
    const connection = createBudgetedConnection('https://rpc.example', testnet(50));

    const started = Date.now();
    await expect(connection.getSlot()).rejects.toMatchObject({
      errorCode: 'request_budget_exhausted',
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('refuses to start a call once the budget is spent', async () => {
    global.fetch = jest.fn();
    const connection = createBudgetedConnection('https://rpc.example', testnet(-1));

    await expect(connection.getSlot()).rejects.toThrow(/time budget is spent/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(['getLatestBlockhash', 'getAccountInfo', 'getMultipleAccountsInfo', 'getBalance'])(
    'keeps the refusal, status and code, through %s',
    async (method) => {
      global.fetch = rpcAnswer({});
      const connection = createBudgetedConnection('https://rpc.example', testnet(-1));
      const args = {
        getLatestBlockhash: [],
        getMultipleAccountsInfo: [[SystemProgram.programId]],
      }[method] ?? [SystemProgram.programId];

      await expect(connection[method](...args)).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'request_budget_exhausted',
      });
      expect(global.fetch).not.toHaveBeenCalled();
    }
  );

  it('leaves any other failure as web3.js reports it, also after an earlier refusal', async () => {
    const locals = testnet(-1);
    const connection = createBudgetedConnection('https://rpc.example', locals);
    await expect(connection.getLatestBlockhash()).rejects.toMatchObject({ statusCode: 503 });

    locals.deadline = Date.now() + 10000;
    global.fetch = jest.fn(async (_url, init) => {
      const { id } = JSON.parse(init.body);
      const error = { code: -32005, message: 'node is behind' };
      return new global.Response(JSON.stringify({ jsonrpc: '2.0', id, error }));
    });
    const failure = await connection.getLatestBlockhash().catch((error) => error);
    expect(failure.message).toMatch(/failed to get recent blockhash/);
    expect(failure.errorCode).toBeUndefined();
  });

  it('keeps each of two calls at once apart', async () => {
    const connection = createBudgetedConnection('https://rpc.example', testnet());
    limiter.acquire.mockRejectedValueOnce(
      Object.assign(new Error('No shared rate-limit token.'), {
        statusCode: 503,
        errorCode: 'upstream_rate_limited',
      })
    );
    global.fetch = rpcAnswer(7);

    const [refused, answered] = await Promise.allSettled([
      connection.getBalance(SystemProgram.programId),
      connection.getSlot(),
    ]);
    expect(refused.reason).toMatchObject({ errorCode: 'upstream_rate_limited' });
    expect(answered).toEqual({ status: 'fulfilled', value: 7 });
  });

  it('keeps a refused call and one that fails another way apart', async () => {
    const connection = createBudgetedConnection('https://rpc.example', testnet());
    limiter.acquire.mockRejectedValueOnce(
      Object.assign(new Error('No shared rate-limit token.'), {
        statusCode: 503,
        errorCode: 'upstream_rate_limited',
      })
    );
    global.fetch = jest.fn(async (_url, init) => {
      const { id } = JSON.parse(init.body);
      const error = { code: -32005, message: 'node is behind' };
      return new global.Response(JSON.stringify({ jsonrpc: '2.0', id, error }));
    });

    const [refused, failed] = await Promise.allSettled([
      connection.getBalance(SystemProgram.programId),
      connection.getAccountInfo(SystemProgram.programId),
    ]);
    expect(refused.reason).toMatchObject({ errorCode: 'upstream_rate_limited' });
    expect(failed.reason.message).toMatch(/node is behind/);
    expect(failed.reason.errorCode).toBeUndefined();
  });

  it('keeps each method looking like the one it wraps', () => {
    const connection = createBudgetedConnection('https://rpc.example', testnet());

    expect(connection.getAccountInfo.name).toBe('getAccountInfo');
    expect(Object.keys(Object.getPrototypeOf(connection))).toEqual([]);
  });

  it('sends no commitment when asked for none', async () => {
    global.fetch = rpcAnswer(7);
    const connection = createBudgetedConnection('https://rpc.example', testnet(), null);

    await connection.getSlot();
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).params).toEqual([]);
  });
});
