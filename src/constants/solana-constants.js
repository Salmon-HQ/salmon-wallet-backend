// Display name of native SOL everywhere (balance, history); the catalog's
// "Wrapped SOL" is the token-account wrapper, not what the user holds.
const SOL_NAME = 'Solana';
const SOL_SYMBOL = 'SOL';
const SOL_DECIMALS = 9;
const SOL_ADDRESS = 'So11111111111111111111111111111111111111112';
const SOL_LOGO = `https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/${SOL_ADDRESS}/logo.png`;
// Integer 1, never the string "1": opts a reader into version 1 (4096-byte)
// transactions. A reader capped lower gets -32015 from the RPC for one.
const MAX_TRANSACTION_VERSION = 1;

module.exports = {
  SOL_NAME,
  SOL_SYMBOL,
  SOL_DECIMALS,
  SOL_ADDRESS,
  SOL_LOGO,
  MAX_TRANSACTION_VERSION,
};
