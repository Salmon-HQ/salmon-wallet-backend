'use strict';

/**
 * The Powerup catalogue as one caller sees it: what the stage offers on a
 * network (`powerup-catalog-service`), with where each capability is offered
 * to this caller (`availability-decision`) merged in.
 */

const catalog = require('./powerup-catalog-service');
const { decide } = require('../../../availability/availability-decision');

/**
 * The catalogue's `[{ id, enabled, reason? }]` for `networkId` with this
 * caller's decision merged into every enabled entry.
 *
 * @param {object} table - a validated availability table.
 * @param {string} networkId
 * @param {'ios'|'android'|'extension'} platform
 * @param {string|null} country - ISO alpha-2, or null when unresolved.
 * @returns {Array<object>}
 */
const listFor = (table, networkId, platform, country) =>
  catalog
    .listFor(networkId)
    .map((entry) =>
      entry.enabled ? { id: entry.id, ...decide(table, entry.id, platform, country) } : entry
    );

module.exports = { listFor };
