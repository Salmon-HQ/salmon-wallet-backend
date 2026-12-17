'use strict';

/**
 * The swap providers this build knows, by the name the availability table
 * uses. One entry per adapter in `src/services/solana/swap/`.
 *
 * `screensWallets`: whether the provider checks the caller's wallet against
 * sanctions lists on its side. Where it does not, Salmon screens before the
 * call (`powerup-gate`). Anything but `true` means Salmon screens, so a
 * provider added without this line is screened, never waved through.
 */
const SWAP_PROVIDERS = Object.freeze({
  // Jupiter leaves the screening to the integrator (its terms §7.3/§7.4).
  jupiter: Object.freeze({ screensWallets: false }),
  '0x': Object.freeze({ screensWallets: true }),
});

module.exports = { SWAP_PROVIDERS };
