'use strict';

/**
 * Solana swap build service — quote → UNSIGNED transaction.
 *
 * Orchestrates one swap build: validates the amount, resolves Salmon's fee
 * recipient for the output mint, asks the provider the availability gate
 * chose for this caller (`locals.availability.provider`: `0x` or `jupiter`)
 * for instructions,
 * assembles a v0 `VersionedTransaction` (lookup tables + blockhash + priority
 * fee) with the user as fee payer, checks the fee is in it, and returns the
 * serialized bytes. Nothing here signs or broadcasts: the wallet does both
 * (root `AGENTS.md` "Signing boundary").
 *
 * Fee policy is server-side only (`SWAP_FEE_BPS`, `SWAP_FEE_ACCOUNT_OWNER`);
 * callers cannot influence it. The fee is paid to the owner's associated
 * token account for the fee mint (the owner's wallet itself for native SOL).
 * Providers do not create fee accounts, so the side is chosen by which account
 * exists: the OUTPUT token when its account exists (`buy`), else the INPUT
 * token (`sell`), else the swap is built WITHOUT a fee and a greppable error
 * is logged — the user is never blocked by Salmon's own ops gap.
 *
 * A row naming a provider with no configured credential answers 503
 * `upstream_unavailable` and never falls back to the other provider: the
 * table decides who may serve a country, not the credentials at hand.
 */

const { PublicKey } = require('@solana/web3.js');
const { createBudgetedConnection } = require('../budgeted-connection');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const { SOL_ADDRESS, SOL_DECIMALS } = require('../../../constants/solana-constants');
const { getByMints } = require('../solana-ft-service');
const tokenMetadata = require('../token-metadata-service');
const coingecko = require('../../shared/coingecko-service');
const zeroex = require('./zeroex-swap-provider');
const jupiter = require('./jupiter-swap-provider');
const { intermediateAccountCleanup } = require('./intermediate-account-cleanup');
const { readTakerAccounts, balanceMismatch } = require('./balance-guard');
const {
  BUILD_TTL_MS,
  COMMITMENT,
  MAX_COMPUTE_UNIT_LIMIT,
  compileUnsigned,
  serializedSize,
} = require('../powerups/unsigned-transaction-builder');
const { SolanaSwapError, SolanaSwapFeeMismatchError } = require('./solana-swap-errors');
const {
  PowerupProgramMismatchError,
  PowerupSignerMismatchError,
  PowerupSimulationError,
} = require('../powerups/powerup-errors');
const { classifySimulationError } = require('./simulation-errors');

/** Adapters by the provider name the availability table uses. */
const ADAPTERS = { [zeroex.PROVIDER.id]: zeroex, [jupiter.PROVIDER.id]: jupiter };

/**
 * The adapter for the provider the gate chose, or 503 `upstream_unavailable`
 * when the row names one this build cannot call.
 * @throws {SolanaSwapError}
 */
const resolveAdapter = (locals) => {
  const providerId = locals.availability?.provider;
  const adapter = Object.hasOwn(ADAPTERS, providerId) ? ADAPTERS[providerId] : null;
  if (!adapter || !adapter.isConfigured()) {
    console.error('[SWAP_PROVIDER_UNAVAILABLE]', {
      provider: providerId || null,
      reason: adapter ? 'missing_credential' : 'unknown_provider',
    });
    throw new SolanaSwapError(
      'The swap provider for your region is temporarily unavailable.',
      503,
      'upstream_unavailable'
    );
  }
  return adapter;
};
/** Fees in parts per million; 1 bps = 100 ppm. */
const PPM_PER_BPS = 100;
const DEFAULT_SLIPPAGE_BPS = 50;
const MAX_SLIPPAGE_BPS = 10000;
/** u64 has 20 digits and SPL decimals stop at 255: no real uiAmount is longer. */
const MAX_UI_AMOUNT_LENGTH = 300;
/**
 * Bytes 0x leaves free for what we add: two ComputeBudget instructions (52,
 * the docs' worked example) plus a CloseAccount per intermediate account
 * (~8 each; every key it needs is already in the transaction).
 */
const COMPUTE_BUDGET_RESERVE_BYTES = 68;
const U64_MAX = 18446744073709551615n;

/**
 * Every program a swap from either provider invokes at top level (probed
 * live, 2026-10-01). A provider response that invokes anything else — a
 * poisoned URL, a compromised lookup table — is refused after compilation,
 * before the bytes reach the user. The same list the wallet enforces.
 */
const SWAP_ALLOWED_PROGRAMS = new Set([
  'ComputeBudget111111111111111111111111111111',
  '11111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
  'Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m',
]);

let feeDisabledLogged = false;
const feeConfig = () => {
  const bps = Number.parseInt(process.env.SWAP_FEE_BPS, 10);
  const owner = process.env.SWAP_FEE_ACCOUNT_OWNER;
  if (Number.isInteger(bps) && bps > 0 && owner) return { bps, owner };
  if (!feeDisabledLogged) {
    feeDisabledLogged = true;
    console.error('[SWAP_FEE_DISABLED] SWAP_FEE_BPS / SWAP_FEE_ACCOUNT_OWNER missing or invalid');
  }
  return null;
};

/**
 * Decimal digits only, inside u64: `1e3`, `0x10`, `0` and 2^64 are refused
 * here, not by the provider, so a caller cannot farm our own error logs.
 */
const isBaseUnitAmount = (value) => /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= U64_MAX;

/**
 * Resolve the base-unit `amount` from either a raw `amount` or a
 * human-readable `uiAmount` (decimals looked up in the token catalog; SOL
 * short-circuits). Returns `{ amount }` or a 400 error envelope.
 */
const resolveAmount = async ({ amount, uiAmount, inputMint }, locals) => {
  if (amount !== undefined) {
    if (!isBaseUnitAmount(String(amount))) {
      return {
        error: 'invalid_parameter',
        error_description: 'amount must be a positive integer in the token smallest unit',
      };
    }
    return { amount: String(amount) };
  }

  if (!uiAmount) {
    return {
      error: 'missing_parameter',
      error_description: 'Either `amount` (raw) or `uiAmount` (human-readable) is required',
    };
  }

  const invalid = {
    error: 'invalid_parameter',
    error_description:
      "uiAmount must be a positive decimal number within the token's decimals and u64",
  };
  const raw = String(uiAmount);
  if (raw.length > MAX_UI_AMOUNT_LENGTH) {
    return invalid;
  }
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!parts) {
    return invalid;
  }

  let decimals = SOL_DECIMALS;
  if (inputMint !== SOL_ADDRESS) {
    const tokens = await getByMints([inputMint], locals);
    const token = tokens.find((t) => (t.id || t.address) === inputMint);
    // SPL decimals are a u8; anything else is not a mint this can price.
    if (!token || !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) {
      return {
        error: 'unknown_mint',
        error_description: `Could not resolve decimals for inputMint=${inputMint}`,
      };
    }
    decimals = token.decimals;
  }

  // String arithmetic: a float turns 1e-10 SOL into "0" and 1e20 SOL into "1e+29".
  const [, whole] = parts;
  // Trailing zeros carry no value: "1.0000000000" SOL is exactly one SOL.
  // A loop, not /0+$/, which backtracks quadratically on caller input.
  let fraction = parts[2] || '';
  let end = fraction.length;
  while (end > 0 && fraction[end - 1] === '0') end -= 1;
  fraction = fraction.slice(0, end);
  if (fraction.length > decimals) {
    return invalid;
  }
  const baseUnits = BigInt(whole + fraction.padEnd(decimals, '0')).toString();
  return isBaseUnitAmount(baseUnits) ? { amount: baseUnits } : invalid;
};

/** `{ slippageBps }` (default 50) or a 400 error envelope. */
const resolveSlippage = (slippageBps) => {
  if (slippageBps === undefined) {
    return { slippageBps: DEFAULT_SLIPPAGE_BPS };
  }
  const numeric = Number(slippageBps);
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > MAX_SLIPPAGE_BPS) {
    return {
      error: 'invalid_parameter',
      error_description: `slippageBps must be an integer between 0 and ${MAX_SLIPPAGE_BPS}`,
    };
  }
  return { slippageBps: numeric };
};

/**
 * Salmon's fee account for `mint`, or null when it does not exist on-chain.
 * Any token pays the owner's ATA under the mint's own token program (SPL or
 * Token-2022). Native SOL pays the owner wallet directly when the adapter
 * accepts a wallet (0x), else the owner's wrapped-SOL account (Jupiter).
 */
const existingFeeAccount = async (connection, owner, mint, nativeSolAsWallet) => {
  if (mint === SOL_ADDRESS && nativeSolAsWallet) {
    return owner;
  }
  const mintKey = new PublicKey(mint);
  const mintInfo = await connection.getAccountInfo(mintKey, COMMITMENT);
  if (!mintInfo) {
    return null;
  }
  const ata = getAssociatedTokenAddressSync(mintKey, new PublicKey(owner), false, mintInfo.owner);
  const ataInfo = await connection.getAccountInfo(ata, COMMITMENT);
  return ataInfo ? ata.toBase58() : null;
};

/**
 * Pick the fee side by which fee account exists, among the sides the adapter
 * supports: output (`buy`) first, then input (`sell`). Returns null (no fee,
 * logged) when none exists.
 *
 * @returns {Promise<{ recipient: string, bps: number, side: 'buy'|'sell', mint: string }|null>}
 */
const resolveFee = async (connection, fee, inputMint, outputMint, adapterFee) => {
  if (!fee) {
    return null;
  }
  const sides = [
    ['buy', outputMint],
    ['sell', inputMint],
  ].filter(([side]) => adapterFee.sides.includes(side));
  for (const [side, mint] of sides) {
    const recipient = await existingFeeAccount(
      connection,
      fee.owner,
      mint,
      adapterFee.nativeSolAsWallet
    );
    if (recipient) {
      return { recipient, bps: fee.bps, side, mint };
    }
  }
  // The owner is not logged: it comes from the environment (SWAP_FEE_ACCOUNT_OWNER),
  // and ops already know it from SSM.
  console.error('[SWAP_FEE_SKIPPED] no fee token account for either side; swap built without fee', {
    inputMint,
    outputMint,
    fix: 'create the fee owner ATA (SWAP_FEE_ACCOUNT_OWNER) for one of these mints',
  });
  return null;
};

/** The fee only exists if the provider wired the recipient into an instruction. */
const assertFeeInstructionPresent = (instructions, recipient) => {
  if (!recipient) {
    return;
  }
  const referenced = instructions.some((ix) =>
    ix.keys.some((k) => k.pubkey.toBase58() === recipient)
  );
  if (!referenced) {
    throw new SolanaSwapFeeMismatchError(recipient);
  }
};

const MILLION = 1000000n;
const ceilDiv = (a, b) => (a + b - 1n) / b;

/**
 * Fee 0x deducts, in the fee token's base units (0x rounds fees up).
 * `sell`: taken from the input before routing ⇒ ceil(amountIn * ppm / 1e6).
 * `buy`: `amountOut` is already net of it ⇒ gross = net + ceil(gross * ppm / 1e6)
 * ⇒ fee = ceil(net * ppm / (1e6 - ppm)).
 */
const estimateFeeAmount = ({ side, amountIn, amountOut, bps }) => {
  const ppm = BigInt(bps * PPM_PER_BPS);
  if (side === 'sell') {
    return String(ceilDiv(BigInt(amountIn) * ppm, MILLION));
  }
  return String(ceilDiv(BigInt(amountOut) * ppm, MILLION - ppm));
};

/**
 * Refuse Token-2022 mints the router cannot trade (transfer fee, transfer
 * hook, non-transferable) before spending a provider call.
 * @throws {SolanaSwapError} 422 token_not_supported
 */
const assertRoutable = async (mints, locals) => {
  const tokens = await tokenMetadata.getByMints(mints, locals);
  for (const mint of mints) {
    const token = tokens.get(mint);
    if (token && token.swappable === false) {
      throw new SolanaSwapError(
        `${token.symbol || mint} carries a Token-2022 extension the router cannot trade (transfer fee or hook)`,
        422,
        'token_not_supported'
      );
    }
  }
};

/**
 * Refuse a build whose simulation moves the taker's funds beyond the swap
 * (`balance-guard.js`), and one whose effect on them cannot be read.
 * @throws {SolanaSwapError} 502 `provider_bad_response`, 503 `simulation_unavailable`
 */
const assertBalances = ({ built, watched, inputMint, amount, publicKey, provider }) => {
  const after = built.simulation.accounts;
  // The wallet missing after the run is the RPC declining to report it, not a drain.
  if (!Array.isArray(after) || (watched.before.get(publicKey) && !after[0])) {
    throw new SolanaSwapError(
      "The swap's effect on the wallet could not be checked; retry shortly",
      503,
      'simulation_unavailable'
    );
  }
  const reason = balanceMismatch({
    watched,
    after,
    taker: publicKey,
    inputMint,
    amount,
    foreignCreates: watched.foreignCreates,
    signatures: built.requiredSignatures,
    priorityFeeMicroLamports: built.priorityFeeMicroLamports,
    computeUnitLimit: MAX_COMPUTE_UNIT_LIMIT,
  });
  if (reason) {
    console.error('[SWAP_BALANCE_GUARD]', { provider: provider.id, reason });
    throw new SolanaSwapError(
      "The swap would move the wallet's funds beyond the swap itself",
      502,
      'provider_bad_response'
    );
  }
};

/**
 * Build an unsigned swap transaction.
 *
 * @param {Object} params - validated by the controller: `inputMint`, `outputMint`,
 *   `amount` (base units), `publicKey` (taker), `slippageBps`.
 * @param {Object} locals - request locals (`network.config.nodeUrl`).
 * @returns {Promise<Object>} build result; `solana-swap-build-resource` shapes it
 *   together with `reviewData`.
 */
const build = async ({ inputMint, outputMint, amount, publicKey, slippageBps }, locals) => {
  const adapter = resolveAdapter(locals);
  await assertRoutable([inputMint, outputMint], locals);
  const connection = createBudgetedConnection(locals.network.config.nodeUrl, locals, COMMITMENT);
  const fee = await resolveFee(connection, feeConfig(), inputMint, outputMint, adapter.FEE);

  const quote = await adapter.requestSwapInstructions({
    inputMint,
    outputMint,
    amount,
    taker: publicKey,
    slippageBps,
    fee: fee ? { recipient: fee.recipient, bps: fee.bps, side: fee.side } : null,
    reserveBytes: COMPUTE_BUDGET_RESERVE_BYTES,
    // Lets an adapter that picks among answers (Jupiter) drop one too big to send.
    measure: (instructions, lookupTableAddresses) =>
      serializedSize(connection, { payer: publicKey, instructions, lookupTableAddresses }),
  });

  assertFeeInstructionPresent(quote.instructions, fee?.recipient);

  // Refund the rent of intermediate token accounts in the same transaction;
  // the builder ships without it if the runtime rejects the close.
  const cleanup = await intermediateAccountCleanup(connection, quote.instructions, {
    taker: publicKey,
    inputMint,
    outputMint,
  });
  const watched = await readTakerAccounts(connection, publicKey, [
    ...quote.instructions,
    ...cleanup,
  ]);
  const built = await compileUnsigned({
    connection,
    payer: publicKey,
    instructions: quote.instructions,
    lookupTableAddresses: quote.lookupTableAddresses,
    cleanup,
    watchAccounts: watched.addresses,
    minContextSlot: watched.minContextSlot,
    // A quote the runtime rejects (slippage already exceeded, a stale pool)
    // is refused here: the user must never sign bytes that are known to fail
    // and pay the fee to watch them fail.
    simulationFallback: false,
  });
  const undeclared = built.programIds.find((programId) => !SWAP_ALLOWED_PROGRAMS.has(programId));
  if (undeclared) {
    console.error('[POWERUP_PROGRAM_MISMATCH] swap invokes an undeclared program', {
      provider: adapter.PROVIDER.id,
      programId: undeclared,
    });
    throw new PowerupProgramMismatchError('swap', undeclared);
  }
  if (built.requiredSignatures !== 1) {
    throw new PowerupSignerMismatchError('swap', built.requiredSignatures);
  }
  if (built.simulation.err) {
    throw classifySimulationError(built.simulation) || new PowerupSimulationError(built.simulation);
  }
  assertBalances({
    built,
    watched,
    inputMint,
    amount,
    publicKey,
    provider: adapter.PROVIDER,
  });

  return {
    provider: adapter.PROVIDER,
    providerRequestId: quote.providerRequestId ?? null,
    routeFee: quote.routeFee ?? null,
    transaction: built.transaction,
    expiresAt: new Date(Date.now() + BUILD_TTL_MS).toISOString(),
    inputMint,
    outputMint,
    amountIn: amount,
    amountOut: quote.amountOut,
    minAmountOut: quote.minAmountOut,
    slippageBps,
    priorityFeeMicroLamports: built.priorityFeeMicroLamports,
    computeUnitLimit: built.computeUnitLimit,
    intermediateAccountsClosed: built.cleanup.length,
    routePlan: quote.routePlan,
    salmonFee: fee
      ? {
          amount: estimateFeeAmount({
            side: fee.side,
            amountIn: amount,
            amountOut: quote.amountOut,
            bps: fee.bps,
          }),
          mint: fee.mint,
          side: fee.side === 'sell' ? 'input' : 'output',
          bps: fee.bps,
        }
      : null,
  };
};

/**
 * What the review screen shows beside a build: the two tokens' metadata
 * (catalog + on-chain) and their USD prices (CoinGecko). Prices are optional:
 * when they cannot be read the build still goes out, with no USD values.
 *
 * @param {{inputMint: string, outputMint: string}} built - a `build` result.
 * @param {Object} locals - request locals.
 * @returns {Promise<{tokens: Object[], prices: Map<string, {usdPrice: number}>}>}
 */
const reviewData = async ({ inputMint, outputMint }, locals) => {
  const mints = [...new Set([inputMint, outputMint])];
  const [tokens, prices] = await Promise.all([
    getByMints(mints, locals),
    coingecko.getTokenPrices(mints, locals).catch((error) => {
      console.warn('Swap build: USD prices unavailable:', error.message);
      return new Map();
    }),
  ]);
  return { tokens, prices };
};

module.exports = {
  build,
  reviewData,
  resolveAmount,
  resolveSlippage,
  estimateFeeAmount,
  ADAPTER_IDS: Object.keys(ADAPTERS),
};
