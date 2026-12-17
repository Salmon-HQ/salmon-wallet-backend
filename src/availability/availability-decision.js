'use strict';

/**
 * Where a capability is offered to this caller (spec 018): the table row
 * for (capability, platform, country) → enabled, a reason when not, and the
 * routing provider when the capability has one. Decided per request, never
 * stored.
 */

const { SWAP_PROVIDERS } = require('../constants/swap-providers');
const { rowsFor, REGULATED } = require('./availability-table');

/**
 * Whether Salmon screens the caller's wallet on a row served by `provider`:
 * always, unless the provider declares that it screens on its side. A row
 * with no provider has no swap call to screen for.
 * @param {string|null|undefined} provider
 * @returns {boolean}
 */
const screenedBySalmon = (provider) =>
  provider != null &&
  !(
    typeof provider === 'string' &&
    Object.hasOwn(SWAP_PROVIDERS, provider) &&
    SWAP_PROVIDERS[provider].screensWallets === true
  );

/**
 * @param {object} table - a validated availability table.
 * @param {string} capability
 * @param {'ios'|'android'|'extension'} platform
 * @param {string|null} country - ISO alpha-2, or null when unresolved.
 * @returns {{ enabled: boolean, reason?: 'region'|'maintenance'|'deprecated', countryUnknown?: true, provider?: string }}
 */
const decide = (table, capability, platform, country) => {
  const entry = table.capabilities?.[capability];
  if (!entry) return { enabled: true };
  const rows = rowsFor(entry, platform);
  if (!rows.enabled) return { enabled: false, reason: rows.reason };
  // A regulated capability is offered only where the country is known: an
  // address the database cannot place could be in a blocked country.
  // `countryUnknown` lets the wallet say "could not check your region" rather
  // than "not offered in your region"; `reason` stays `region` for the
  // wallets already installed, which drop any reason they do not know.
  if (!country && REGULATED.includes(capability)) {
    return { enabled: false, reason: 'region', countryUnknown: true };
  }
  if (country && rows.unavailable.includes(country)) return { enabled: false, reason: 'region' };
  let provider = rows.default;
  if (country) {
    for (const [name, countries] of Object.entries(rows.providers)) {
      if (countries.includes(country)) {
        provider = name;
        break;
      }
    }
  }
  return provider ? { enabled: true, provider } : { enabled: true };
};

module.exports = { decide, screenedBySalmon };
