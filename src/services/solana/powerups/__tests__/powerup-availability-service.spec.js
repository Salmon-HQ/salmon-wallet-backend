'use strict';

jest.mock('../powerup-catalog-service', () => ({
  listFor: jest.fn(),
}));

const catalog = require('../powerup-catalog-service');
const { DEFAULT_TABLE } = require('../../../../availability/availability-table');
const { listFor } = require('../powerup-availability-service');

const table = () => JSON.parse(JSON.stringify(DEFAULT_TABLE));

describe('powerup-availability-service.listFor', () => {
  beforeEach(() => {
    catalog.listFor.mockReturnValue([
      { id: 'payments', enabled: true },
      { id: 'memo', enabled: false, reason: 'maintenance' },
      { id: 'swap', enabled: true },
    ]);
  });

  it('merges the per-viewer decision into every enabled catalogue entry', () => {
    expect(listFor(table(), 'solana-mainnet', 'android', 'AR')).toEqual([
      { id: 'payments', enabled: true },
      { id: 'memo', enabled: false, reason: 'maintenance' },
      { id: 'swap', enabled: true, provider: 'jupiter' },
    ]);
    expect(catalog.listFor).toHaveBeenCalledWith('solana-mainnet');
  });

  it('marks swap unavailable by region for a blocked country', () => {
    expect(listFor(table(), 'solana-mainnet', 'ios', 'IR')).toContainEqual({
      id: 'swap',
      enabled: false,
      reason: 'region',
    });
  });

  it('offers swap through 0x in the United States', () => {
    expect(listFor(table(), 'solana-mainnet', 'ios', 'US')).toContainEqual({
      id: 'swap',
      enabled: true,
      provider: '0x',
    });
  });

  it('keeps the stage reason when the stage disables swap, without consulting the table', () => {
    catalog.listFor.mockReturnValue([{ id: 'swap', enabled: false, reason: 'maintenance' }]);
    expect(listFor(table(), 'solana-mainnet', 'ios', 'AR')).toEqual([
      { id: 'swap', enabled: false, reason: 'maintenance' },
    ]);
  });
});
