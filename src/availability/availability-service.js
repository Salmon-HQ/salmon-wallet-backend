'use strict';

/**
 * Where a capability is offered to this caller (spec 018): the table row
 * for (capability, platform, country) → enabled, a reason when not, and the
 * routing provider when the capability has one. Decided per request, never
 * stored.
 */

const catalog = require('../services/solana/powerups/powerup-catalog-service');
const { rowsFor, REGULATED } = require('./availability-table');

/** Providers that do not screen wallets themselves, so Salmon screens (Jupiter §7.3/§7.4). */
const SCREENED_BY_SALMON = ['jupiter'];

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

/**
 * The catalogue's `[{ id, enabled, reason? }]` for `networkId` with this
 * caller's decision merged into every enabled entry.
 */
const listFor = (table, networkId, platform, country) =>
  catalog
    .listFor(networkId)
    .map((entry) =>
      entry.enabled ? { id: entry.id, ...decide(table, entry.id, platform, country) } : entry
    );

module.exports = { decide, listFor, SCREENED_BY_SALMON };
