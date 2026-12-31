'use strict';

const { decorator } = require('../../../packages/api-utils');
const tokenService = require('../../services/solana/solana-ft-service');
const swapBuildService = require('../../services/solana/swap/solana-swap-build-service');
const decorateBatchToken = require('../../resources/solana/solana-ft-batch-resource');
const decorateSwapBuild = require('../../resources/solana/solana-swap-build-resource');
const { findInvalidAddressParam } = require('../../utils/solana-address');
const powerupCatalog = require('../../services/solana/powerups/powerup-catalog-service');

const BUILD_REQUIRED_PARAMS = ['inputMint', 'outputMint', 'publicKey'];
const SWAP_NETWORK = 'solana-mainnet';

/**
 * Swap exists on mainnet only. Mounted before the availability gate so a
 * devnet call answers 400 before any table read or screening call.
 */
const swapNetworkOnly = (req, res, next) => {
  if (res.locals.network?.id !== SWAP_NETWORK) {
    return res.status(400).json({
      error: 'invalid_parameter',
      error_description: `Swap is available on ${SWAP_NETWORK} only`,
    });
  }
  return next();
};

/**
 * Builds an UNSIGNED swap transaction for the client to sign and broadcast
 * (`solana-swap-build` contract; root AGENTS.md "Signing boundary"). Runs
 * behind `swapNetworkOnly`, `validateSwapQuery` and `powerupGate('swap')`,
 * which chose the provider in `res.locals.availability`.
 *
 * @param {import('express').Request} req - Reads `query.inputMint`, `query.outputMint`,
 *   `query.publicKey` (all required), one of `query.amount`/`query.uiAmount`, and the
 *   optional `query.slippageBps`. Fee parameters are never read from the request.
 * @param {import('express').Response} res - Responds 200 with the swap-build resource;
 *   400 `{ error, error_description }` on missing/invalid params. 404 `no_route`,
 *   403 `wallet_restricted`, 502 `provider_fee_mismatch` and 503 `upstream_unavailable`
 *   reach the error middleware from the service.
 * @returns {Promise<void>}
 */
/**
 * The request's own shape, judged before the availability gate screens the
 * wallet: a malformed request never spends a screening or a provider call.
 */
const validateSwapQuery = (req, res, next) => {
  const missing = BUILD_REQUIRED_PARAMS.filter((key) => !req.query[key]);
  if (missing.length > 0) {
    return res.status(400).json({
      error: 'missing_parameter',
      error_description: `Missing required query params: ${missing.join(', ')}`,
    });
  }
  const { inputMint, outputMint, publicKey } = req.query;
  const invalidAddress = findInvalidAddressParam({ inputMint, outputMint, publicKey });
  if (invalidAddress) {
    return res.status(400).json({
      error: 'invalid_parameter',
      error_description: `${invalidAddress} is not a valid Solana address`,
    });
  }
  if (inputMint === outputMint) {
    return res.status(400).json({
      error: 'invalid_parameter',
      error_description: 'inputMint and outputMint must differ',
    });
  }
  // The stage's Powerup switch is binding, not descriptive: an off Swap
  // answers exactly what the catalog says (`community-powerups` contract).
  if (!powerupCatalog.isOffered('swap', SWAP_NETWORK)) {
    return res.status(404).json({
      error: 'not_found',
      error_description: `Powerup swap is not available on ${SWAP_NETWORK}`,
    });
  }
  return next();
};

const build = async (req, res) => {
  const { inputMint, outputMint, publicKey, amount, uiAmount, slippageBps } = req.query;
  const resolvedSlippage = swapBuildService.resolveSlippage(slippageBps);
  if (resolvedSlippage.error) {
    return res.status(400).json(resolvedSlippage);
  }
  const resolvedAmount = await swapBuildService.resolveAmount(
    { amount, uiAmount, inputMint },
    res.locals
  );
  if (resolvedAmount.error) {
    return res.status(400).json(resolvedAmount);
  }

  const data = await swapBuildService.build(
    {
      inputMint,
      outputMint,
      publicKey,
      amount: resolvedAmount.amount,
      slippageBps: resolvedSlippage.slippageBps,
    },
    res.locals
  );
  const review = await swapBuildService.reviewData(data, res.locals);
  const resource = await decorator(decorateSwapBuild, { ...data, ...review }, { req, res });
  res.status(200).send(resource);
};

/**
 * Get verified tokens
 * GET /verified
 *
 * Filters applied:
 * - Excludes NFTs (tokens with decimals === 0)
 *
 * @param {import('express').Request} req - Unused; the list is network-scoped via
 *   `res.locals`.
 * @param {import('express').Response} res - Responds 200 with the decorated
 *   batch-token list resource.
 * @returns {Promise<void>}
 */
const verified = async (req, res) => {
  const data = await tokenService.getVerified(res.locals);
  const resource = await decorator(decorateBatchToken, data, { req, res });
  res.status(200).send(resource);
};

/**
 * Search tokens by query
 * GET /search?query=sol
 *
 * Filters applied:
 * - Excludes NFTs (tokens with decimals === 0)
 *
 * @param {import('express').Request} req - Reads `query.query` (required search term).
 * @param {import('express').Response} res - Responds 200 with the decorated
 *   batch-token list resource; 400 with `{ error: 'missing_parameter',
 *   error_description }` when `query` is missing.
 * @returns {Promise<void>}
 */
const SEARCH_MIN_LENGTH = 2;
const SEARCH_MAX_LENGTH = 64;

const search = async (req, res) => {
  const { query } = req.query;

  if (!query) {
    return res.status(400).json({
      error: 'missing_parameter',
      error_description: 'Query parameter "query" is required',
    });
  }
  // A one-character query matches most of the catalog and costs a metadata
  // batch per spelling; a mint is at most 44 characters.
  const term = String(query).trim();
  if (term.length < SEARCH_MIN_LENGTH || term.length > SEARCH_MAX_LENGTH) {
    return res.status(400).json({
      error: 'invalid_parameter',
      error_description: `query must be ${SEARCH_MIN_LENGTH} to ${SEARCH_MAX_LENGTH} characters`,
    });
  }

  const data = await tokenService.search(term, res.locals);
  const resource = await decorator(decorateBatchToken, data, { req, res });
  res.status(200).send(resource);
};

module.exports = { build, swapNetworkOnly, validateSwapQuery, verified, search };
