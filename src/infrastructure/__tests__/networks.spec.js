'use strict';

const util = require('util');

const TOKEN = 'triton-secret-token-1234567890';

const loadNetworks = () => {
  let networks;
  jest.isolateModules(() => {
    networks = require('../networks');
  });
  return networks;
};

describe('the network catalog the server uses', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = {
      ...env,
      TRITON_RPC_URL: `https://tenant.solana-mainnet.rpcpool.com/${TOKEN}`,
      TRITON_RPC_URL_DEVNET: `https://tenant.solana-devnet.rpcpool.com/${TOKEN}`,
    };
  });

  afterEach(() => {
    process.env = env;
  });

  it('keeps the Triton token out of every serialization of the catalog', () => {
    const networks = loadNetworks();

    expect(JSON.stringify(networks)).not.toContain(TOKEN);
    expect(util.inspect(networks, { depth: null })).not.toContain(TOKEN);
    expect(JSON.stringify(networks.map((network) => ({ ...network.config })))).not.toContain(TOKEN);
  });

  it('hands the public cluster to nodeUrl where Triton is not configured', () => {
    delete process.env.TRITON_RPC_URL;
    delete process.env.TRITON_RPC_URL_DEVNET;
    const networks = loadNetworks();

    const nodeUrlOf = (id) => networks.find((network) => network.id === id).config.nodeUrl;
    expect(nodeUrlOf('solana-mainnet')).toBe('https://api.mainnet-beta.solana.com');
    expect(nodeUrlOf('solana-devnet')).toBe('https://api.devnet.solana.com');
    expect(nodeUrlOf('solana-testnet')).toBe('https://api.testnet.solana.com');
  });

  it('has the entries of the constant catalog, in its order, with the same published fields', () => {
    let constant;
    jest.isolateModules(() => {
      constant = require('../../constants/networks');
    });

    expect(JSON.parse(JSON.stringify(loadNetworks()))).toEqual(
      JSON.parse(JSON.stringify(constant))
    );
  });

  it('keeps every other field of a Solana network as the catalog has it', () => {
    const networks = loadNetworks();

    const mainnet = networks.find((network) => network.id === 'solana-mainnet');
    expect(Object.keys(mainnet.config)).toEqual(['publicNodeUrl']);
    expect(mainnet).toEqual(
      expect.objectContaining({ blockchain: 'solana', environment: 'mainnet' })
    );
  });

  it('still hands the token-bearing URL to the code that reads nodeUrl', () => {
    const networks = loadNetworks();

    const mainnet = networks.find((network) => network.id === 'solana-mainnet');
    expect(mainnet.config.nodeUrl).toBe(`https://tenant.solana-mainnet.rpcpool.com/${TOKEN}`);
  });
});
