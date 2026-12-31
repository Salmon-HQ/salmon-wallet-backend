'use strict';

const { DEFAULT_TABLE } = require('../availability-table');
const { decide, screenedBySalmon } = require('../availability-decision');

const table = () => JSON.parse(JSON.stringify(DEFAULT_TABLE));

describe('availability-decision', () => {
  describe('decide', () => {
    it('serves the default provider in a country with no row', () => {
      expect(decide(table(), 'swap', 'android', 'AR')).toEqual({
        enabled: true,
        provider: 'jupiter',
      });
    });

    it('refuses an unavailable country with reason region', () => {
      expect(decide(table(), 'swap', 'android', 'CU')).toEqual({
        enabled: false,
        reason: 'region',
      });
    });

    it('routes the United States to 0x on every platform', () => {
      for (const platform of ['ios', 'android', 'extension']) {
        expect(decide(table(), 'swap', platform, 'US')).toEqual({ enabled: true, provider: '0x' });
      }
    });

    it('routes a country in a provider row to that provider', () => {
      expect(decide(table(), 'swap', 'ios', 'SG')).toEqual({ enabled: true, provider: '0x' });
    });

    // An address the database cannot place could be in a blocked country.
    it('refuses swap when the country is unknown', () => {
      expect(decide(table(), 'swap', 'ios', null)).toEqual({
        enabled: false,
        reason: 'region',
        countryUnknown: true,
      });
    });

    it('keeps an unregulated capability open when the country is unknown', () => {
      expect(decide(table(), 'payments', 'ios', null)).toEqual({ enabled: true });
    });

    it('applies a platform override over the capability values', () => {
      const t = table();
      t.capabilities.swap.platforms.ios = { unavailable: ['CU', 'IR', 'KP', 'SY', 'US', 'AR'] };
      expect(decide(t, 'swap', 'ios', 'AR')).toEqual({ enabled: false, reason: 'region' });
      expect(decide(t, 'swap', 'android', 'AR')).toEqual({ enabled: true, provider: 'jupiter' });
    });

    it('switches a capability off on one platform, with the row reason', () => {
      const t = table();
      t.capabilities.swap.platforms.ios = { enabled: false, reason: 'maintenance' };
      expect(decide(t, 'swap', 'ios', 'AR')).toEqual({ enabled: false, reason: 'maintenance' });
      expect(decide(t, 'swap', 'ios', null)).toEqual({ enabled: false, reason: 'maintenance' });
      expect(decide(t, 'swap', 'android', 'AR')).toEqual({ enabled: true, provider: 'jupiter' });
    });

    it('switches a capability off everywhere, and lets one platform back on', () => {
      const t = table();
      t.capabilities.payments = {
        enabled: false,
        reason: 'deprecated',
        platforms: { extension: { enabled: true } },
      };
      expect(decide(t, 'payments', 'ios', 'AR')).toEqual({ enabled: false, reason: 'deprecated' });
      expect(decide(t, 'payments', 'extension', 'AR')).toEqual({ enabled: true });
    });

    it('leaves a capability the table does not mention enabled, with no provider', () => {
      expect(decide(table(), 'payments', 'ios', 'US')).toEqual({ enabled: true });
    });
  });

  describe('screenedBySalmon', () => {
    it('screens for a provider that does not screen wallets itself', () => {
      expect(screenedBySalmon('jupiter')).toBe(true);
    });

    it('leaves the screening to a provider that declares it does it', () => {
      expect(screenedBySalmon('0x')).toBe(false);
    });

    // Fail closed: a provider nobody described is screened, never waved through.
    it('screens for a provider the catalogue does not know', () => {
      expect(screenedBySalmon('a-new-provider')).toBe(true);
      // Nor anything that is not exactly a described name.
      for (const odd of ['', '0X', ' 0x', '__proto__', 'constructor', 0, false, ['0x'], {}]) {
        expect(screenedBySalmon(odd)).toBe(true);
      }
    });

    it('has nothing to screen where the row names no provider', () => {
      expect(screenedBySalmon(null)).toBe(false);
      expect(screenedBySalmon(undefined)).toBe(false);
    });
  });
});
