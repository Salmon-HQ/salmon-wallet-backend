'use strict';

/**
 * Solana transaction-service orchestration layer.
 *
 * Sits above `providers/` (Triton) and exposes a
 * provider-agnostic API: `getTransactions`. Each returned tx carries a
 * `_source` discriminator — `'enriched'` when the resolver produced a
 * parsed/decorated tx, `'rpc-standard'` when we fell back to a plain
 * `getParsedTransaction`.
 *
 * `loadEnrichment` batches the per-page lookups the decorator needs
 * (token metadata via the catalog + DAS, NFT metadata via DAS) so a page of N txs
 * costs at most one tokens fetch + one NFT-metadata batch.
 */

const { createBudgetedConnection } = require('./budgeted-connection');
const { PublicKey } = require('@solana/web3.js');
const solanaProvider = require('./providers');

// Gate the enhanced-tx path through the resolver so the service layer stays
// provider-agnostic.
const { getEnhancedTransactionHistory, getNftMetadataBatch, isEnhancedApiSupported } =
  solanaProvider;
const heliusTransactionResource = require('../../resources/solana/helius-transaction-resource');
const { getByMints } = require('./solana-ft-service');
const { loadRpcEnrichment } = require('./solana-rpc-enrichment');
const { RECEIVE } = require('../../constants/transaction-types');
const { isNftTokenStandard } = require('../../constants/token-standards');
const { SOL_ADDRESS } = require('../../constants/solana-constants');
const { toOrigin, toSafeError } = require('../../infrastructure/log-redaction');
const {
  buildCacheKey,
  isFirstPageQuery,
  withCachedTransactionHistory,
} = require('../../infrastructure/cache/transaction-history-cache');

const COMMITMENT = 'confirmed';
// Integer 1, never the string "1": opts this reader into v1 (4096-byte)
// transactions. Without it the RPC answers -32015 for any page that contains
// one once the feature is live on mainnet.
const TRANSACTION_CONFIG = {
  commitment: COMMITMENT,
  maxSupportedTransactionVersion: 1,
};

// NOTE: deliberately NOT the resource's `collectNftMints` — that one is
// per-transaction, keeps duplicates and falsy mints. This one aggregates a
// whole page, dedupes, and drops falsy mints before the metadata batch call.
const collectNftMints = (transactions = []) => {
  const mints = new Set();

  transactions.forEach((transaction) => {
    (transaction.tokenTransfers || []).forEach((transfer) => {
      if (transfer?.mint && isNftTokenStandard(transfer.tokenStandard)) {
        mints.add(transfer.mint);
      }
    });
  });

  return [...mints];
};

/** Every fungible mint moved on the page, deduped. */
const collectFungibleMints = (transactions = []) => {
  const mints = new Set();
  transactions.forEach((transaction) => {
    (transaction.tokenTransfers || []).forEach((transfer) => {
      if (transfer?.mint && !isNftTokenStandard(transfer.tokenStandard)) {
        mints.add(transfer.mint);
      }
    });
  });
  return [...mints];
};

/**
 * mint → token, in the shape the resource reads (`address`, `logoURI`) plus
 * the catalog `tags` the activity spam rule needs.
 */
const toTokenLookup = (tokens) =>
  new Map(
    tokens.map((token) => {
      const address = token.id || token.address;
      return [address, { ...token, address, logoURI: token.icon || token.logoURI }];
    })
  );

const VERIFIED_TAG = 'verified';

/**
 * Activity hides what the balance hides: an incoming transfer of tokens the
 * catalog does not rank as verified (airdrop spam, dust that baits the user
 * into a link), or of an NFT outside a verified collection, whose name and
 * image are whatever its sender wrote. An NFT whose metadata did not load
 * stays: absence of evidence is not evidence of spam. Never anything the user
 * signed, never native SOL. `includeSpam=true` shows everything;
 * `meta.hidden` counts the rest.
 */
const isUnverifiedLeg = (leg, tokenLookup, nftMetadataByMint) =>
  leg.isNft
    ? nftMetadataByMint.get(leg.contract)?.verifiedCollection === false
    : !(tokenLookup.get(leg.contract)?.tags || []).includes(VERIFIED_TAG);

const isSpamReceive = (item, address, tokenLookup, nftMetadataByMint) =>
  item.type === RECEIVE &&
  item.feePayer !== address &&
  item.inputs.length > 0 &&
  item.inputs.every(
    (leg) => leg.contract !== SOL_ADDRESS && isUnverifiedLeg(leg, tokenLookup, nftMetadataByMint)
  );

const wantsSpam = (value) => value === true || String(value).toLowerCase() === 'true';

/**
 * Housekeeping the user does not read as money moving: token accounts closed
 * for their rent (spec 017, owner: "no suma nada"). The rent is in the
 * balance; the row would only need explaining. Counted in `meta.hidden`.
 */
const isHousekeeping = (item) => item.action === 'accounts_closed';

/**
 * Batch the per-page lookups the decorator (`heliusTransactionResource`)
 * needs across an entire page of transactions, so N transactions cost at
 * most one token-list fetch and one NFT-metadata batch instead of N each.
 * Both lookups are skipped (resolve to empty) when the page has no token
 * transfers / no NFT mints to enrich.
 * @returns {Promise<{tokenLookup: Map, nftMetadataByMint: Map}>}
 */
const loadEnrichment = async (transactions, locals, environment) => {
  const fungibleMints = collectFungibleMints(transactions);
  const nftMints = collectNftMints(transactions);

  const [tokens, nftMetadataByMint] = await Promise.all([
    fungibleMints.length > 0 ? getByMints(fungibleMints, locals) : Promise.resolve([]),
    nftMints.length > 0 ? getNftMetadataBatch(nftMints, environment) : Promise.resolve(new Map()),
  ]);

  return {
    tokenLookup: toTokenLookup(tokens),
    nftMetadataByMint,
  };
};

/** Decorate one enriched-provider transaction via the resource layer and tag it `_source: 'enriched'`. */
const buildEnhancedTransaction = async (transaction, address, tokenLookup, nftMetadataByMint) => {
  const transformed = await heliusTransactionResource(transaction, address, tokenLookup, {
    nftMetadataByMint,
  });

  return {
    address,
    signature: transaction.signature,
    ...transformed,
    _source: 'enriched',
  };
};

/** Wrap a bare RPC `getParsedTransaction` result and tag it `_source: 'rpc-standard'`. */
const buildRpcTransaction = (address, signature, transaction) => ({
  address,
  signature,
  ...transaction,
  _source: 'rpc-standard',
});

const logEnhancedHistoryFallback = (address, error) => {
  // `address` is caller input: keep it out of the format-string argument.
  console.error('Enhanced provider error for address', address, toSafeError(error));
  console.log('Falling back to standard RPC');
};

/** Fetch a paged history through the provider resolver and decorate it. */
const getEnhancedHistory = async (address, filters, locals, environment) => {
  const result = await getEnhancedTransactionHistory(address, filters, environment);

  if (!result?.data) {
    return null;
  }

  if (result.data.length === 0) {
    return {
      data: [],
      meta: { nextPageToken: undefined },
    };
  }

  const { tokenLookup, nftMetadataByMint } = await loadEnrichment(result.data, locals, environment);

  const data = await Promise.all(
    result.data.map((transaction) =>
      buildEnhancedTransaction(transaction, address, tokenLookup, nftMetadataByMint)
    )
  );
  const visible = (
    wantsSpam(filters.includeSpam)
      ? data
      : data.filter((item) => !isSpamReceive(item, address, tokenLookup, nftMetadataByMint))
  ).filter((item) => !isHousekeeping(item));

  return {
    data: visible,
    meta: { ...result.meta, hidden: data.length - visible.length },
  };
};

/**
 * @throws {Error} `'No RPC URL configured for network'` when
 *   `locals.network.config.nodeUrl` is not set.
 */
const getRpcUrlFromLocals = (locals) => {
  const rpcUrl = locals.network?.config?.nodeUrl;

  if (!rpcUrl) {
    throw new Error('No RPC URL configured for network');
  }

  return rpcUrl;
};

const RPC_MIN_PAGE_SIZE = 1;
// Same ceiling as the Triton provider's history page (`MAX_HISTORY_BATCH`):
// one fallback page costs at most 1 + 25 Triton calls, each taking a token
// from the shared Triton budget.
const RPC_MAX_PAGE_SIZE = 25;
const DEFAULT_PAGE_SIZE = 10;
// Upper bound for the enriched path; the Triton provider caps a page at 25.
const ENHANCED_MAX_PAGE_SIZE = 100;

// The provider layer's own refusals that the fallback would only repeat: the
// request budget is gone, or Triton's shared budget is spent or its breaker
// is open. The enriched path runs only where Triton hosts the environment
// (`isEnhancedApiSupported`), and there the bare-RPC fallback reads the same
// Triton endpoint under the same gates. A refusal from another provider the
// enriched page reads (the token catalog) still falls back.
const TRITON_REFUSALS = new Set(['upstream_rate_limited', 'upstream_unavailable']);
const failsFast = (error) =>
  error?.errorCode === 'request_budget_exhausted' ||
  (TRITON_REFUSALS.has(error?.errorCode) && error?.provider === 'triton');

/**
 * Normalizes a caller-supplied `pageSize` into the range the target accepts,
 * or `undefined` when it is not a usable number.
 * @param {string|number|undefined} pageSize
 * @param {number} [max=RPC_MAX_PAGE_SIZE]
 * @returns {number|undefined}
 */
const clampPageSize = (pageSize, max = RPC_MAX_PAGE_SIZE) => {
  const parsed = parseInt(pageSize, 10);
  if (Number.isNaN(parsed)) return undefined;
  return Math.min(Math.max(parsed, RPC_MIN_PAGE_SIZE), max);
};

/**
 * Bare-RPC transaction history fallback: lists signatures for `address` via
 * `getSignaturesForAddress`, then fetches each transaction individually with
 * `getParsedTransaction`. Used when the enriched provider path is
 * unavailable or unsupported for the current environment; keeps the wallet
 * functional when the enriched path is unavailable.
 * @returns {Promise<{data: Object[], meta: {nextPageToken?: string}}>}
 */
const getRpcHistory = async (address, filters, locals) => {
  const rpcUrl = getRpcUrlFromLocals(locals);

  const connection = createBudgetedConnection(rpcUrl, locals, COMMITMENT);
  const publicKey = new PublicKey(address);
  const options = {
    before: filters.pageToken,
    // Clamp rather than forward: an out-of-range limit is an RPC error (a
    // 500 for a bad query param), and the RPC's own default is 1000.
    limit: clampPageSize(filters.pageSize) ?? DEFAULT_PAGE_SIZE,
  };
  const signatures = await connection.getSignaturesForAddress(publicKey, options, COMMITMENT);

  const transactions = await Promise.all(
    signatures.map(({ signature }) =>
      connection.getParsedTransaction(signature, TRANSACTION_CONFIG)
    )
  );

  console.log(
    `[getTransactions] Loaded ${signatures.length} transactions from ${toOrigin(rpcUrl)}`
  );

  const data = signatures.map(({ signature, ...rest }, index) => ({
    address,
    ...rest,
    ...buildRpcTransaction(address, signature, transactions[index]),
  }));

  // Preload the lookups the bare-RPC resource reads (tokens, token accounts,
  // per-tx NFT metadata) so decoration downstream stays I/O-free.
  await loadRpcEnrichment(data, locals);

  return {
    data,
    meta: {
      nextPageToken: signatures.at(-1)?.signature,
    },
  };
};

/**
 * Try the enhanced (provider-resolver) path first; fall through to the RPC
 * path on null result, throw, or when the env is not enhanced-supported —
 * except when the provider layer refused in a way the fallback would repeat
 * (`failsFast`).
 */
const withEnhancedThenRpc = async ({ environment, tryEnhanced, runRpc, onError }) => {
  if (isEnhancedApiSupported(environment)) {
    try {
      const result = await tryEnhanced();
      if (result) return result;
    } catch (error) {
      if (failsFast(error)) throw error;
      onError(error);
    }
  }
  return runRpc();
};

/**
 * Fetch a page of transactions through the enriched provider resolver,
 * falling back to standard RPC when the enhanced path is unavailable.
 * @param {string} address
 * @param {{pageToken?: string, pageSize?: number|string}} filters
 * @param {Object} locals
 * @returns {Promise<{data: Array<Object>, meta: {nextPageToken?: string}}>}
 */
const getTransactions = (address, filters, locals) => {
  const { pageToken, pageSize } = filters;
  const environment = locals.network?.environment || 'mainnet';
  return withEnhancedThenRpc({
    environment,
    tryEnhanced: () =>
      getEnhancedHistory(
        address,
        {
          before: pageToken,
          limit: clampPageSize(pageSize, ENHANCED_MAX_PAGE_SIZE) ?? DEFAULT_PAGE_SIZE,
          includeSpam: filters.includeSpam,
        },
        locals,
        environment
      ),
    runRpc: () => getRpcHistory(address, filters, locals),
    onError: (error) => logEnhancedHistoryFallback(address, error),
  });
};

/**
 * What a first-page history answer depends on, in one spelling per value.
 * The route is anonymous and a cache miss is a paid provider call, so the
 * cache key is built from this and never from the raw query: a parameter the
 * service does not read, or a second spelling of one it does (`010`, `TRUE`),
 * would otherwise mint a fresh key on every request.
 *
 * Mirrors `getTransactions`: the page size is read with
 * `parseInt` and no path serves under 1 or over 100; `includeSpam` is on only
 * for `true`.
 *
 * @param {object} query - the request's query.
 * @returns {{pageSize: number|null, includeSpam: boolean}}
 */
const historyCacheParams = (query) => {
  const pageSize = parseInt(query.pageSize, 10);
  return {
    pageSize: Number.isNaN(pageSize) ? null : Math.min(Math.max(pageSize, 1), 100),
    includeSpam: String(query.includeSpam).toLowerCase() === 'true',
  };
};

/**
 * Serves a first page from the short history cache and loads any later page.
 * The caller passes `load` because it shapes the page for its response, and
 * the shaped page is what is kept.
 *
 * @param {string} address
 * @param {object} query - the request's query.
 * @param {Object} locals
 * @param {() => Promise<Object>} load - loads and shapes the page.
 * @returns {Promise<Object>} what `load` resolves to.
 */
const cachedFirstPage = async (address, query, locals, load) =>
  isFirstPageQuery(query)
    ? withCachedTransactionHistory(
        buildCacheKey('solana-transactions', address, historyCacheParams(query), locals),
        load
      )
    : load();

module.exports = { getTransactions, cachedFirstPage };
