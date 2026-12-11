'use strict';

const { BITCOIN } = require('../../constants/blockchains');
const { SEND, RECEIVE, UNKNOWN } = require('../../constants/transaction-types');
const { getNativeLogo } = require('../../services/shared/trustwallet-service');

const equals = (str1, str2) => str1?.toLowerCase() === str2?.toLowerCase();

const isCoin = ({ type }) => type === 'utxo_input' || type === 'utxo_output';
const total = (events) => events.reduce((sum, { amount }) => sum + Number(amount || 0), 0);

/**
 * What the transaction did to `address`, netted. A wallet with one address is
 * on both sides of every ordinary send, because its change comes back to it,
 * and it may spend several of its coins at once; counting sides, or showing
 * each coin as a leg, reads a send as "unknown" or as a receive of the change.
 *
 * `sent` and `received` leave the fee out: a wallet that spent coins paid it,
 * and it is reported apart.
 * ponytail: a transaction funded by several parties gives the whole fee to
 * `address`; split it by input share if shared transactions need exact rows.
 */
const movementOf = (address, events) => {
  const coins = events.filter(isCoin);
  const spent = coins.filter(
    ({ type, source }) => type === 'utxo_input' && equals(source, address)
  );
  const kept = coins.filter(
    ({ type, destination }) => type === 'utxo_output' && equals(destination, address)
  );
  const feeEvent = spent.length ? events.find(({ type }) => type === 'fee') : undefined;
  const net = total(kept) - total(spent) + Number(feeEvent?.amount || 0);
  return {
    feeEvent,
    sent: Math.max(-net, 0),
    received: Math.max(net, 0),
    // Who the row names: where the coins went, or where they came from.
    counterparty:
      net < 0
        ? coins.find(
            ({ type, destination }) => type === 'utxo_output' && !equals(destination, address)
          )?.destination
        : coins.find(({ type, source }) => type === 'utxo_input' && !equals(source, address))
            ?.source,
    unit: coins[0],
  };
};

/** Maps a raw UTXO event into a transfer leg: `{ amount, decimals, symbol, name, logo, contract, source, destination }`. */
const mapTransfer = (blockchain, event) => {
  const { denomination, amount, decimals, source, destination } = event;

  let symbol, logo, name, contract;

  if (blockchain === BITCOIN) {
    if (denomination === 'BTC') {
      symbol = denomination;
      logo = getNativeLogo(blockchain);
      name = 'Bitcoin';
    } else {
      contract = denomination;
    }
  }

  return {
    amount,
    decimals,
    symbol,
    name,
    logo,
    contract,
    source,
    destination,
  };
};

/** One leg of `amount`, in the unit of the transaction's own coins. */
const legOf = (blockchain, unit, amount, source, destination) =>
  mapTransfer(blockchain, { ...unit, amount, source, destination });

/**
 * Bitcoin transaction resource — public response shape for a single
 * transaction returned from the Bitcoin history/UTXO event feed.
 *
 * @param {Object} transaction - Raw transaction record with `blockchain`,
 *   `address` (the wallet address being viewed), `id`, `date`, `status`,
 *   and `events` (UTXO input/output/fee events).
 * @returns {Promise<Object>} resource
 * @returns {string} resource.id
 * @returns {number} resource.timestamp
 * @returns {string} resource.status
 * @returns {string} resource.type - `SEND` | `RECEIVE`, or `UNKNOWN` when nothing
 *   moved in or out of `address` (it took no part, or moved its own coins)
 * @returns {Object|undefined} resource.fee - `{ amount, decimals, symbol }`, only
 *   when `address` spent coins, so paid it
 * @returns {Array<Object>} resource.inputs - one leg: what `address` received, net
 * @returns {Array<Object>} resource.outputs - one leg: what left `address`, net of
 *   its change and of the fee
 */
module.exports = async (transaction, _include, _key, _context) => {
  // `events = []` rather than undefined: one malformed transaction used to
  // throw inside the bucket helpers and take down the whole page of history.
  const { blockchain, address, id, date, status, events = [] } = transaction;

  const { feeEvent, sent, received, counterparty, unit } = movementOf(address, events);

  const resource = {
    id,
    timestamp: date,
    status,
    type: sent ? SEND : received ? RECEIVE : UNKNOWN,
    fee: feeEvent && {
      amount: feeEvent.amount,
      decimals: feeEvent.decimals,
      symbol: feeEvent.denomination,
    },
    inputs: received ? [legOf(blockchain, unit, received, counterparty, address)] : [],
    outputs: sent ? [legOf(blockchain, unit, sent, address, counterparty)] : [],
  };

  return resource;
};
