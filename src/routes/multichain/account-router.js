'use strict';

/**
 * Cross-chain account balance surface, mounted at `/v1` under
 * `src/routes/multichain/index.js` (see `src/index.js`).
 *
 * Endpoints:
 *   - GET /:networkId/account/:address/balance — array-shape balance
 *     response with native/token branching per `multichain-account-balance`
 *     (no-cache).
 *
 * Gated by `multinetwork({ blockchains: BALANCE_CHAINS })`: resolves
 * `:networkId` into `res.locals.network` and 400s on an unknown network id;
 * chains not in `BALANCE_CHAINS` fall through unmatched (see allowlist
 * comment below).
 */

const express = require('express');
const { safe } = require('../../../packages/api-utils');
const { cacheControl } = require('../../../packages/middleware');
const multinetwork = require('../../middlewares/multinetwork');
const controller = require('../../controllers/multichain/account-controller');
const { BITCOIN, SOLANA } = require('../../constants/blockchains');

const router = express.Router();

// Allowlist of chains for which the multichain balance endpoint is
// publicly exposed. Add a new chain here ONLY after:
//   1. its networks are gated in via network-capabilities-${stage}.js
//   2. its balance provider is registered in
//      src/services/multichain/balance-providers/index.js#PROVIDERS_BY_CHAIN
//      (there is no default; an unregistered chain throws).
// DO NOT add ETHEREUM without confirming the network entries are
// intentional and the FE is ready.
const BALANCE_CHAINS = [BITCOIN, SOLANA];

// The multichain `:networkId` segment: `multinetwork` resolves it into
// `res.locals.network`. Written into the path as a template so the contract
// check reads it as a built segment and keys this route once per chain.
const NETWORK_ID = ':networkId';

router.get(
  `/${NETWORK_ID}/account/:address/balance`,
  multinetwork({ blockchains: BALANCE_CHAINS }),
  cacheControl('no-cache'),
  safe(controller.showBalance)
);

module.exports = router;
