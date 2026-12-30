'use strict';

/**
 * Pins the Token Metadata transactions the NFT write endpoints build with the
 * real library, for the paths `burn-master-edition-equivalence.spec.js` leaves
 * out: the programmable-NFT burn and both `transferV1` shapes.
 *
 * Only the RPC is stubbed. The library reads the accounts below, decodes them,
 * resolves its default accounts and builds the instruction, and each resulting
 * transaction is pinned whole. A library upgrade that changes one account, its
 * order, a flag or the instruction data fails here; so does one that decodes
 * these accounts differently, or words differently the error the "not the
 * owner" answer is recognised by.
 *
 * The account bytes and the transactions were captured with
 * mpl-token-metadata 3.4.0. Regenerate them only when a change to these
 * transactions is intended, never to make an upgrade pass.
 */

const OWNER = '9mpJyg7iEse9rPMP1tdiSdSAYbLJX6nJyGbNkbT3SAd3';
const MINT = 'BuNKhNqwMCRufb7Huqe8YtKFsaGj8uUqyKYXKH67pN1Z';
const DESTINATION = 'GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB';
const COLLECTION_MINT = 'DbF7cjsq6aBifX9ogr2JMAqfbHVhXvNJSzm7nXc3SMq1';
// Any address works as a rule set here: the service forwards it untouched.
const RULE_SET = 'J2xccRtuG43drESLYznHhLhQkLTdfepcKYbiQ9BsJVaf';
const NODE_URL = 'https://rpc.example.com';
const TOKEN_METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const BURN_V1_DATA_HEX = '29000100000000000000';

// Metadata, master edition and token record account data, as the Token
// Metadata serializers of 3.4.0 wrote them, at the sizes the program allocates
// on chain (padded strings, one creator, trailing zeros).
const METADATA_CLASSIC_HEX =
  '0482588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b6a1ff2e3b2d7de50c6f5dca64363b61a0418306e33eb7cb4b5727ad14bdfcc8ec2000000050696e6e6564204e4654000000000000000000000000000000000000000000000a00000050494e00000000000000c800000068747470733a2f2f6578616d706c652e636f6d2f6e66742e6a736f6e00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f401010100000082588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b60164010101fe010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const METADATA_PROGRAMMABLE_HEX =
  '0482588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b6a1ff2e3b2d7de50c6f5dca64363b61a0418306e33eb7cb4b5727ad14bdfcc8ec2000000050696e6e6564204e4654000000000000000000000000000000000000000000000a00000050494e00000000000000c800000068747470733a2f2f6578616d706c652e636f6d2f6e66742e6a736f6e00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f401010100000082588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b60164010101fe0104000000010001fd1724385aa0c75b64fb78cd602fa1d991fdebf76b13c58ed702eac835e9f6180000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const METADATA_PROGRAMMABLE_NO_RULE_SET_HEX =
  '0482588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b6a1ff2e3b2d7de50c6f5dca64363b61a0418306e33eb7cb4b5727ad14bdfcc8ec2000000050696e6e6564204e4654000000000000000000000000000000000000000000000a00000050494e00000000000000c800000068747470733a2f2f6578616d706c652e636f6d2f6e66742e6a736f6e00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f401010100000082588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b60164010101fe010400000001000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const METADATA_PROGRAMMABLE_IN_COLLECTION_HEX =
  '0482588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b6a1ff2e3b2d7de50c6f5dca64363b61a0418306e33eb7cb4b5727ad14bdfcc8ec2000000050696e6e6564204e4654000000000000000000000000000000000000000000000a00000050494e00000000000000c800000068747470733a2f2f6578616d706c652e636f6d2f6e66742e6a736f6e00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f401010100000082588b671acd6fd75d2e707b39ddc9cb9549e36c478340e9a11a35dbf8e6a5b60164010101fe01040101bb11f30fa0d17c9fc2c4e4914d12e731293befb05367de9a63055d3095d73c980000010001fd1724385aa0c75b64fb78cd602fa1d991fdebf76b13c58ed702eac835e9f6180000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const MASTER_EDITION_HEX =
  '060000000000000000010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const TOKEN_RECORD_HEX =
  '0bff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';

const GOLDEN_PROGRAMMABLE_BURN =
  'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAECoJYi2cazW/XXS5wezndycuVSeNsR4NA6aEaNdv45qW24kCU3k8VDk0w6rajXM48BJ2r/bSKzRZSgh8VpqF7OCuCLQZF1mJQL1OCbdCmunT8/RvMuomPbTA2do74+fzwm6H/LjstfeUMb13KZDY7YaBBgwbjPrfLS1cnrRS9/MjsVf9ybOUu2l2NkTKbjNnjOS0UM90HtA1eQxDLJLdKSd08STvrdDDCxxpq8XUOF0pVPKxX8bkH2yijN0elb68JwgtwZbHj0XxFOJ1Sf2sEw81YuGxzGqD9tUm20bwD+ClGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGp9UXGHvRZjXa1ARV/cLAwSTGjyFWdaXbustfCAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpxJrndgN4IFTxep3s6kO0ROug7bEsbx0xxuDkqEvwUusBBg4ABgECAwQGBgYGBQcICQopAAEAAAAAAAAAAA==';
const GOLDEN_PROGRAMMABLE_BURN_IN_COLLECTION =
  'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAEC4JYi2cazW/XXS5wezndycuVSeNsR4NA6aEaNdv45qW2ooQmRHxDauuQul35ITzUHoLBkmmCJdSR5qHPllG9VsPiQJTeTxUOTTDqtqNczjwEnav9tIrNFlKCHxWmoXs4K4ItBkXWYlAvU4Jt0Ka6dPz9G8y6iY9tMDZ2jvj5/PCbof8uOy195QxvXcpkNjthoEGDBuM+t8tLVyetFL38yOxV/3Js5S7aXY2RMpuM2eM5LRQz3Qe0DV5DEMskt0pJ3TxJO+t0MMLHGmrxdQ4XSlU8rFfxuQfbKKM3R6VvrwnCC3BlsePRfEU4nVJ/awTDzVi4bHMaoP21SbbRvAP4KUYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAan1RcYe9FmNdrUBFX9wsDBJMaPIVZ1pdu6y18IAAAABt324ddloZPZy+FGzut5rBy0he1fWzeROoz1hX7/AKnEmud2A3ggVPF6nezqQ7RE66DtsSxvHTHG4OSoS/BS6wEHDgABAgMEBQcHBwcGCAkKCikAAQAAAAAAAAAA';
const GOLDEN_CLASSIC_TRANSFER =
  'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAHC4JYi2cazW/XXS5wezndycuVSeNsR4NA6aEaNdv45qW2Vf9ybOUu2l2NkTKbjNnjOS0UM90HtA1eQxDLJLdKSd2bcwP2nFqcilFi820iLrHdw3vVEVLdxLF/zTyU3e16nOJAlN5PFQ5NMOq2o1zOPASdq/20is0WUoIfFaahezgrC3BlsePRfEU4nVJ/awTDzVi4bHMaoP21SbbRvAP4KUbqSmxj4pxSCr71UHsTLsX5lUd2rr6+e5JCHuppFEbSLKH/LjstfeUMb13KZDY7YaBBgwbjPrfLS1cnrRS9/MjsAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGp9UXGHvRZjXa1ARV/cLAwSTGjyFWdaXbustfCAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FnEmud2A3ggVPF6nezqQ7RE66DtsSxvHTHG4OSoS/BS6wEEEQEAAgUGAwQEBAAABwgJCgQECzEAAQAAAAAAAAAAAA==';
const GOLDEN_PROGRAMMABLE_TRANSFER =
  'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAKEIJYi2cazW/XXS5wezndycuVSeNsR4NA6aEaNdv45qW2Vf9ybOUu2l2NkTKbjNnjOS0UM90HtA1eQxDLJLdKSd2bcwP2nFqcilFi820iLrHdw3vVEVLdxLF/zTyU3e16nOJAlN5PFQ5NMOq2o1zOPASdq/20is0WUoIfFaahezgrPEk763QwwscaavF1DhdKVTysV/G5B9soozdHpW+vCcL31usteLHls4vQ5pFeiwMPYd69m2V/6H1vb27pw4WCdAtwZbHj0XxFOJ1Sf2sEw81YuGxzGqD9tUm20bwD+ClG6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iyh/y47LX3lDG9dymQ2O2GgQYMG4z63y0tXJ60UvfzI7IItBkXWYlAvU4Jt0Ka6dPz9G8y6iY9tMDZ2jvj5/PCbAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGp9UXGHvRZjXa1ARV/cLAwSTGjyFWdaXbustfCAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FkIr/iUw/pnwBY6MPI0oz00Z/A6oWQXMV60uBQnvZum7f0XJDhaoMdbZPt4zWAvodmR/ev3axPFjtcC6sg16fYYxJrndgN4IFTxep3s6kO0ROug7bEsbx0xxuDkqEvwUusBBhEBAAIHCAMJBAUAAAoLDA0ODwsxAAEAAAAAAAAAAAA=';
const GOLDEN_PROGRAMMABLE_TRANSFER_NO_RULE_SET =
  'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAIDoJYi2cazW/XXS5wezndycuVSeNsR4NA6aEaNdv45qW2Vf9ybOUu2l2NkTKbjNnjOS0UM90HtA1eQxDLJLdKSd2bcwP2nFqcilFi820iLrHdw3vVEVLdxLF/zTyU3e16nOJAlN5PFQ5NMOq2o1zOPASdq/20is0WUoIfFaahezgrPEk763QwwscaavF1DhdKVTysV/G5B9soozdHpW+vCcL31usteLHls4vQ5pFeiwMPYd69m2V/6H1vb27pw4WCdAtwZbHj0XxFOJ1Sf2sEw81YuGxzGqD9tUm20bwD+ClG6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iyh/y47LX3lDG9dymQ2O2GgQYMG4z63y0tXJ60UvfzI7IItBkXWYlAvU4Jt0Ka6dPz9G8y6iY9tMDZ2jvj5/PCbAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGp9UXGHvRZjXa1ARV/cLAwSTGjyFWdaXbustfCAAAAAbd9uHXZaGT2cvhRs7reawctIXtX1s3kTqM9YV+/wCpjJclj04kifG7PRApFI4NgwtaE5na/xCEBI572Nvp+FnEmud2A3ggVPF6nezqQ7RE66DtsSxvHTHG4OSoS/BS6wEGEQEAAgcIAwkEBQAACgsMDQYGCzEAAQAAAAAAAAAAAA==';

// What the stubbed RPC serves: address -> { owner, data }. Each test fills it.
const mockChain = new Map();

jest.mock('@metaplex-foundation/umi-bundle-defaults', () => {
  const actual = jest.requireActual('@metaplex-foundation/umi-bundle-defaults');
  return {
    ...actual,
    createUmi: (endpoint) => {
      const umi = actual.createUmi(endpoint);
      const refuse = (method) => () => {
        throw new Error(`unexpected RPC call in an offline test: ${method}`);
      };
      umi.rpc = {
        ...Object.fromEntries(
          Object.entries(umi.rpc).map(([name, member]) => [
            name,
            typeof member === 'function' && !/^get(Endpoint|Cluster)$/.test(name)
              ? refuse(name)
              : member,
          ])
        ),
        // Pin the blockhash so the built transaction is deterministic offline.
        getLatestBlockhash: async () => ({
          blockhash: 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k',
          lastValidBlockHeight: 1,
        }),
        getAccounts: async (publicKeys) =>
          publicKeys.map((publicKey) => {
            const account = mockChain.get(String(publicKey));
            return account
              ? {
                  exists: true,
                  publicKey,
                  executable: false,
                  lamports: { basisPoints: 1n, identifier: 'SOL', decimals: 9 },
                  ...account,
                }
              : { exists: false, publicKey };
          }),
      };
      return umi;
    },
  };
});

const { PublicKey, VersionedTransaction } = require('@solana/web3.js');
const {
  AccountLayout,
  MintLayout,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} = require('@solana/spl-token');
const { createUmi } = require('@metaplex-foundation/umi-bundle-defaults');
const {
  TokenStandard,
  TokenState,
  fetchDigitalAssetWithAssociatedToken,
  findMasterEditionPda,
  findMetadataPda,
  findTokenRecordPda,
  mplTokenMetadata,
} = require('@metaplex-foundation/mpl-token-metadata');
const { unwrapOption } = require('@metaplex-foundation/umi');
const { fromWeb3JsPublicKey } = require('@metaplex-foundation/umi-web3js-adapters');
const burnService = require('../burn-service');
const transferService = require('../nft-transfer-service');

// Built by the stubbed createUmi above: it derives the addresses the stub
// serves and, in the decoding test, reads them back through that same stub.
const referenceUmi = createUmi(NODE_URL).use(mplTokenMetadata());
const toUmi = (address) => fromWeb3JsPublicKey(new PublicKey(address));
const ataOf = (wallet) =>
  getAssociatedTokenAddressSync(new PublicKey(MINT), new PublicKey(wallet), true).toBase58();

const mint = toUmi(MINT);
const METADATA = String(findMetadataPda(referenceUmi, { mint })[0]);
const MASTER_EDITION = String(findMasterEditionPda(referenceUmi, { mint })[0]);
const COLLECTION_METADATA = String(
  findMetadataPda(referenceUmi, { mint: toUmi(COLLECTION_MINT) })[0]
);
const OWNER_ATA = ataOf(OWNER);
const DESTINATION_ATA = ataOf(DESTINATION);
const tokenRecordOf = (ata) =>
  String(findTokenRecordPda(referenceUmi, { mint, token: toUmi(ata) })[0]);
const OWNER_TOKEN_RECORD = tokenRecordOf(OWNER_ATA);
const DESTINATION_TOKEN_RECORD = tokenRecordOf(DESTINATION_ATA);

const locals = { network: { config: { nodeUrl: NODE_URL } } };

// The mint and token accounts use the SPL Token layouts, which do not come
// from the library under test.
const mintAccountData = () => {
  const data = Buffer.alloc(MintLayout.span);
  MintLayout.encode(
    {
      mintAuthorityOption: 1,
      mintAuthority: new PublicKey(MASTER_EDITION),
      supply: 1n,
      decimals: 0,
      isInitialized: true,
      freezeAuthorityOption: 1,
      freezeAuthority: new PublicKey(MASTER_EDITION),
    },
    data
  );
  return data;
};

const FROZEN = 2;

const tokenAccountData = ({ frozen }) => {
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint: new PublicKey(MINT),
      owner: new PublicKey(OWNER),
      amount: 1n,
      delegateOption: 0,
      delegate: PublicKey.default,
      // The Token Metadata program keeps a programmable NFT's token frozen.
      state: frozen ? FROZEN : 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data
  );
  return data;
};

/** Put one NFT on the stubbed chain: its mint, token, edition and metadata. */
const serveNft = (metadataHex, { programmable }) => {
  const tokenProgram = fromWeb3JsPublicKey(TOKEN_PROGRAM_ID);
  const metadataProgram = toUmi(TOKEN_METADATA_PROGRAM);
  const fromHex = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

  mockChain.clear();
  mockChain.set(MINT, { owner: tokenProgram, data: Uint8Array.from(mintAccountData()) });
  mockChain.set(OWNER_ATA, {
    owner: tokenProgram,
    data: Uint8Array.from(tokenAccountData({ frozen: programmable })),
  });
  mockChain.set(METADATA, { owner: metadataProgram, data: fromHex(metadataHex) });
  mockChain.set(MASTER_EDITION, { owner: metadataProgram, data: fromHex(MASTER_EDITION_HEX) });
  if (programmable) {
    mockChain.set(OWNER_TOKEN_RECORD, { owner: metadataProgram, data: fromHex(TOKEN_RECORD_HEX) });
  }
};

/** Decode the single instruction of a serialized v0 transaction. */
const decodeInstruction = (base64) => {
  const { message } = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'));
  const keys = message.staticAccountKeys;
  const [instruction, ...rest] = message.compiledInstructions;

  return {
    extraInstructions: rest.length,
    programId: keys[instruction.programIdIndex].toBase58(),
    accounts: instruction.accountKeyIndexes.map(
      (index) =>
        `${keys[index].toBase58()} signer=${message.isAccountSigner(index)} writable=${message.isAccountWritable(index)}`
    ),
    data: Buffer.from(instruction.data).toString('hex'),
  };
};

const placeholder = `${TOKEN_METADATA_PROGRAM} signer=false writable=false`;
const addressesOf = (decoded) => decoded.accounts.map((account) => account.split(' ')[0]);

afterEach(() => mockChain.clear());

describe('programmable-NFT burn transaction', () => {
  test('is the pinned Token Metadata Burn, with the owner token record', async () => {
    serveNft(METADATA_PROGRAMMABLE_HEX, { programmable: true });

    const { transaction } = await burnService.burnProgrammableNftTransaction(MINT, OWNER, locals);
    const decoded = decodeInstruction(transaction);

    expect(decoded.extraInstructions).toBe(0);
    expect(decoded.programId).toBe(TOKEN_METADATA_PROGRAM);
    expect(decoded.data).toBe(BURN_V1_DATA_HEX);
    expect(decoded.accounts).toHaveLength(14);
    expect(decoded.accounts[0]).toBe(`${OWNER} signer=true writable=true`);
    // Slot 1 is the optional collection metadata; absent means "program id".
    expect(decoded.accounts[1]).toBe(placeholder);
    expect(decoded.accounts).toContain(`${OWNER_TOKEN_RECORD} signer=false writable=true`);
    expect(transaction).toBe(GOLDEN_PROGRAMMABLE_BURN);
  });

  test('adds the collection metadata account for an NFT that names a collection', async () => {
    serveNft(METADATA_PROGRAMMABLE_IN_COLLECTION_HEX, { programmable: true });

    const { transaction } = await burnService.burnProgrammableNftTransaction(MINT, OWNER, locals);
    const decoded = decodeInstruction(transaction);

    expect(decoded.accounts[1]).toBe(`${COLLECTION_METADATA} signer=false writable=true`);
    expect(transaction).toBe(GOLDEN_PROGRAMMABLE_BURN_IN_COLLECTION);
  });
});

describe('NFT transfer transaction', () => {
  const transfer = () => transferService.transferNftTransaction(MINT, OWNER, DESTINATION, locals);

  test('a classic NFT moves with transferV1 and carries no token record', async () => {
    serveNft(METADATA_CLASSIC_HEX, { programmable: false });

    const { transaction } = await transfer();
    const decoded = decodeInstruction(transaction);

    expect(decoded.extraInstructions).toBe(0);
    expect(decoded.programId).toBe(TOKEN_METADATA_PROGRAM);
    expect(addressesOf(decoded)).toEqual(
      expect.arrayContaining([OWNER, DESTINATION, OWNER_ATA, DESTINATION_ATA])
    );
    expect(addressesOf(decoded)).not.toContain(OWNER_TOKEN_RECORD);
    expect(addressesOf(decoded)).not.toContain(DESTINATION_TOKEN_RECORD);
    expect(transaction).toBe(GOLDEN_CLASSIC_TRANSFER);
  });

  test('a programmable NFT carries both token records and its rule set', async () => {
    serveNft(METADATA_PROGRAMMABLE_HEX, { programmable: true });

    const { transaction } = await transfer();
    const decoded = decodeInstruction(transaction);

    expect(decoded.extraInstructions).toBe(0);
    expect(decoded.accounts).toEqual(
      expect.arrayContaining([
        `${OWNER_TOKEN_RECORD} signer=false writable=true`,
        `${DESTINATION_TOKEN_RECORD} signer=false writable=true`,
        `${RULE_SET} signer=false writable=false`,
      ])
    );
    expect(transaction).toBe(GOLDEN_PROGRAMMABLE_TRANSFER);
  });

  test('a programmable NFT without a rule set sends none', async () => {
    serveNft(METADATA_PROGRAMMABLE_NO_RULE_SET_HEX, { programmable: true });

    const { transaction } = await transfer();
    const decoded = decodeInstruction(transaction);

    expect(addressesOf(decoded)).not.toContain(RULE_SET);
    expect(decoded.accounts).toContain(`${OWNER_TOKEN_RECORD} signer=false writable=true`);
    expect(transaction).toBe(GOLDEN_PROGRAMMABLE_TRANSFER_NO_RULE_SET);
  });
});

describe('what the library reads from the pinned accounts', () => {
  test('decodes to the values the accounts were written with', async () => {
    serveNft(METADATA_PROGRAMMABLE_IN_COLLECTION_HEX, { programmable: true });

    const asset = await fetchDigitalAssetWithAssociatedToken(referenceUmi, mint, toUmi(OWNER));

    expect(unwrapOption(asset.metadata.tokenStandard)).toBe(TokenStandard.ProgrammableNonFungible);
    expect(unwrapOption(asset.metadata.collection)).toEqual({
      verified: true,
      key: COLLECTION_MINT,
    });
    expect(unwrapOption(unwrapOption(asset.metadata.programmableConfig).ruleSet)).toBe(RULE_SET);
    expect(unwrapOption(asset.metadata.creators)).toEqual([
      { address: OWNER, verified: true, share: 100 },
    ]);
    expect(asset.metadata.name).toBe('Pinned NFT');
    expect(asset.edition.isOriginal).toBe(true);
    expect(asset.mint.supply).toBe(1n);
    expect(asset.mint.decimals).toBe(0);
    expect(asset.token.amount).toBe(1n);
    expect(String(asset.token.owner)).toBe(OWNER);
    expect(asset.token.state).toBe(FROZEN);
    expect(String(asset.tokenRecord.publicKey)).toBe(OWNER_TOKEN_RECORD);
    expect(asset.tokenRecord.state).toBe(TokenState.Unlocked);
  });
});

describe('a wallet with no token account for the NFT', () => {
  // The services recognise this case by the wording of the library's error.
  const serveWithoutOwnerToken = () => {
    serveNft(METADATA_PROGRAMMABLE_HEX, { programmable: true });
    mockChain.delete(OWNER_ATA);
  };

  test('is refused the burn as not the owner', async () => {
    serveWithoutOwnerToken();

    await expect(burnService.burnProgrammableNftTransaction(MINT, OWNER, locals)).rejects.toThrow(
      'Only the current owner can burn this NFT.'
    );
  });

  test('is refused the transfer as not the owner', async () => {
    serveWithoutOwnerToken();

    await expect(
      transferService.transferNftTransaction(MINT, OWNER, DESTINATION, locals)
    ).rejects.toThrow('Only the current owner can transfer this NFT.');
  });
});
