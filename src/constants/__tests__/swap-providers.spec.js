'use strict';

const fs = require('fs');
const path = require('path');
const { SWAP_PROVIDERS } = require('../swap-providers');

const names = Object.keys(SWAP_PROVIDERS).sort();

describe('swap provider catalogue', () => {
  it.each(names)('%s says whether it screens wallets itself', (id) => {
    expect(typeof SWAP_PROVIDERS[id].screensWallets).toBe('boolean');
  });

  it.each(names)('%s has an adapter that carries its name', (id) => {
    const file = { '0x': 'zeroex' }[id] ?? id;
    const adapter = require(`../../services/solana/swap/${file}-swap-provider`);
    expect(adapter.PROVIDER.id).toBe(id);
  });

  // The published schema lists the providers a response may name.
  it('is what the API description lists wherever it lists providers', () => {
    const openapi = fs.readFileSync(path.join(__dirname, '../../../docs/openapi.yaml'), 'utf8');
    const lists = [...openapi.matchAll(/enum: \[([^\]]*)\]/g)]
      .map((match) => match[1].split(',').map((item) => item.trim().replace(/^'|'$/g, '')))
      .filter((list) => list.includes('jupiter'));

    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect([...list].sort()).toEqual(names);
  });
});
