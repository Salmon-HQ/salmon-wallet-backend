'use strict';

const decorateTransaction = require('../bitcoin-transaction-resource');

const WALLET = 'bc1-wallet';
const OTHER = 'bc1-other';
const BTC = { denomination: 'BTC', decimals: 8 };

// The shape `esplora-mappers#toTransaction` produces: amounts in satoshis.
const input = (source, amount) => ({ type: 'utxo_input', ...BTC, source, amount });
const output = (destination, amount) => ({ type: 'utxo_output', ...BTC, destination, amount });
const fee = (amount) => ({ type: 'fee', ...BTC, amount });

const decorate = (events) =>
  decorateTransaction(
    {
      blockchain: 'bitcoin',
      address: WALLET,
      id: 'tx-1',
      date: 1766000000,
      status: 'completed',
      events,
    },
    {},
    undefined,
    { locals: {} }
  );

const leg = (amount, source, destination) => ({
  amount,
  decimals: 8,
  symbol: 'BTC',
  name: 'Bitcoin',
  logo: expect.any(String),
  contract: undefined,
  source,
  destination,
});

describe('bitcoin-transaction-resource', () => {
  it('a send with change is a send of what left the wallet, and the wallet paid the fee', async () => {
    // The wallet always returns its change to its own address, so it is on
    // both sides of every ordinary send.
    const result = await decorate([
      fee(1000),
      input(WALLET, 100000),
      output(OTHER, 60000),
      output(WALLET, 39000),
    ]);

    expect(result).toEqual({
      id: 'tx-1',
      timestamp: 1766000000,
      status: 'completed',
      type: 'send',
      fee: { amount: 1000, decimals: 8, symbol: 'BTC' },
      inputs: [],
      outputs: [leg(60000, WALLET, OTHER)],
    });
  });

  it('a send that spends several of the wallet coins is still a send', async () => {
    const result = await decorate([
      fee(1000),
      input(WALLET, 40000),
      input(WALLET, 60000),
      output(OTHER, 70000),
      output(WALLET, 29000),
    ]);

    expect(result.type).toBe('send');
    expect(result.outputs).toEqual([leg(70000, WALLET, OTHER)]);
    expect(result.inputs).toEqual([]);
    expect(result.fee).toEqual({ amount: 1000, decimals: 8, symbol: 'BTC' });
  });

  it('a send of the whole balance, with no change, still shows the fee the wallet paid', async () => {
    const result = await decorate([fee(1000), input(WALLET, 50000), output(OTHER, 49000)]);

    expect(result.type).toBe('send');
    expect(result.outputs).toEqual([leg(49000, WALLET, OTHER)]);
    expect(result.fee).toEqual({ amount: 1000, decimals: 8, symbol: 'BTC' });
  });

  it('a receive shows what arrived and none of the fee the sender paid', async () => {
    const result = await decorate([
      fee(500),
      input(OTHER, 80000),
      output(WALLET, 30000),
      output(OTHER, 49500),
    ]);

    expect(result.type).toBe('receive');
    expect(result.inputs).toEqual([leg(30000, OTHER, WALLET)]);
    expect(result.outputs).toEqual([]);
    expect(result.fee).toBeUndefined();
  });

  it('a move between the wallet own coins has no leg, only the fee', async () => {
    const result = await decorate([fee(1000), input(WALLET, 50000), output(WALLET, 49000)]);

    expect(result.type).toBe('unknown');
    expect(result.inputs).toEqual([]);
    expect(result.outputs).toEqual([]);
    expect(result.fee).toEqual({ amount: 1000, decimals: 8, symbol: 'BTC' });
  });

  it('a transaction the wallet takes no part in is unknown, with no leg and no fee', async () => {
    const result = await decorate([fee(500), input(OTHER, 80000), output('bc1-third', 79500)]);

    expect(result.type).toBe('unknown');
    expect(result.inputs).toEqual([]);
    expect(result.outputs).toEqual([]);
    expect(result.fee).toBeUndefined();
  });

  it('a transaction with no events does not throw', async () => {
    const result = await decorateTransaction(
      { blockchain: 'bitcoin', address: WALLET, id: 'tx-2', date: 1, status: 'completed' },
      {},
      undefined,
      { locals: {} }
    );

    expect(result.type).toBe('unknown');
    expect(result.inputs).toEqual([]);
    expect(result.outputs).toEqual([]);
  });
});
