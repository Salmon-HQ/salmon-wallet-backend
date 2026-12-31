'use strict';

/**
 * Solana NFT transfer service.
 *
 * Builds unsigned transfer transactions for the supported Metaplex NFT
 * variants. Mirrors `burn-service`: each function returns a serialized
 * transaction ready for the client to sign — the service never signs.
 *
 * Why this exists at all: a plain SPL `transfer` works for a classic NFT but
 * ALWAYS fails for a programmable NFT (pNFT) with `Account is frozen`
 * (SPL Token custom error 0x11). pNFTs deliberately keep their token account
 * frozen so that every move is forced through Token Metadata's `transferV1`,
 * which thaws, moves, re-freezes, and updates the token records while
 * validating the collection's authorization rules.
 *
 * `transferV1` is the unified instruction across token standards — the same
 * builder handles NonFungible and ProgrammableNonFungible; only the extra pNFT
 * accounts (token records + auth rules) differ. See
 * https://metaplex.com/docs/token-metadata/transfer
 */

const { PublicKey } = require('@solana/web3.js');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const {
  createNoopSigner,
  none,
  signerIdentity,
  some,
  unwrapOptionRecursively,
} = require('@metaplex-foundation/umi');
const { createUmi } = require('@metaplex-foundation/umi-bundle-defaults');
const {
  fetchDigitalAssetWithAssociatedToken,
  findTokenRecordPda,
  mplTokenMetadata,
  TokenStandard,
  transferV1,
} = require('@metaplex-foundation/mpl-token-metadata');
const {
  getAssetWithProof,
  mplBubblegum,
  transfer: transferCompressed,
  transferV2: transferCompressedV2,
} = require('@metaplex-foundation/mpl-bubblegum');
const { dasApi } = require('@metaplex-foundation/digital-asset-standard-api');
const { fromWeb3JsPublicKey } = require('@metaplex-foundation/umi-web3js-adapters');
const providers = require('./providers');
const {
  NotOwnedSolanaNftTransferError,
  OversizedSolanaNftTransferTransactionError,
  UnsupportedSolanaNftTransferError,
} = require('./nft-transfer-errors');
const { rethrowAsOwnershipError } = require('./nft-ownership-errors');
const { createBudgetedConnection } = require('./budgeted-connection');
const { usesCompressedLeafSchemaV2 } = require('./compressed-leaf-schema');
const { createTransactionResponseFromUmiBuilder } = require('./transaction-serialization');

/** Umi wired with token-metadata, bubblegum, DAS and a no-op owner signer. */
// No commitment: these reads and the blockhash keep the node's own default,
// as they did when Umi opened the connection itself.
const createTransferUmi = (nodeUrl, signer, locals) => {
  const umi = createUmi(createBudgetedConnection(nodeUrl, locals, null))
    .use(mplTokenMetadata())
    .use(mplBubblegum())
    .use(dasApi());
  umi.use(signerIdentity(signer));
  return umi;
};

const createNoopOwnerSigner = (owner) => {
  return createNoopSigner(fromWeb3JsPublicKey(new PublicKey(owner)));
};

const isProgrammable = (tokenStandard) => {
  return (
    tokenStandard === TokenStandard.ProgrammableNonFungible ||
    tokenStandard === TokenStandard.ProgrammableNonFungibleEdition
  );
};

const buildSingleTransactionResponse = async (umi, builder) => {
  if (typeof builder.fitsInOneTransaction === 'function' && !builder.fitsInOneTransaction(umi)) {
    const size =
      typeof builder.getTransactionSize === 'function'
        ? builder.getTransactionSize(umi)
        : 'unknown';
    throw new OversizedSolanaNftTransferTransactionError(size);
  }

  return createTransactionResponseFromUmiBuilder(umi, builder);
};

/**
 * Build an unsigned transfer for a non-compressed NFT (classic or programmable).
 *
 * @param {string} mintAddress - Mint of the NFT being sent.
 * @param {string} owner - Current owner; also the fee payer and signer.
 * @param {string} destination - Recipient wallet address.
 * @param {Object} locals - Request locals carrying `network.config.nodeUrl`.
 * @returns {Promise<Object>} Serialized transaction for the client to sign.
 * @throws {UnsupportedSolanaNftTransferError} If the asset has no token standard.
 */
const transferNftTransaction = async (mintAddress, owner, destination, locals) => {
  const { nodeUrl } = locals.network.config;
  const ownerSigner = createNoopOwnerSigner(owner);
  const umi = createTransferUmi(nodeUrl, ownerSigner, locals);

  const mintPublicKey = fromWeb3JsPublicKey(new PublicKey(mintAddress));
  const destinationPublicKey = fromWeb3JsPublicKey(new PublicKey(destination));

  const digitalAsset = await fetchDigitalAssetWithAssociatedToken(
    umi,
    mintPublicKey,
    ownerSigner.publicKey
  ).catch(
    rethrowAsOwnershipError(
      NotOwnedSolanaNftTransferError,
      'Only the current owner can transfer this NFT.'
    )
  );

  const tokenStandard = unwrapOptionRecursively(digitalAsset.metadata.tokenStandard);
  if (tokenStandard == null) {
    throw new UnsupportedSolanaNftTransferError('NFT metadata is missing token standard.');
  }

  const parameters = {
    mint: mintPublicKey,
    authority: ownerSigner,
    tokenOwner: ownerSigner.publicKey,
    destinationOwner: destinationPublicKey,
    tokenStandard,
  };

  // A pNFT additionally needs both token records and the collection's rule set.
  // Classic NFTs must NOT carry them.
  if (isProgrammable(tokenStandard)) {
    // Derive the recipient's ATA with spl-token so we don't pull in mpl-toolbox
    // just for findAssociatedTokenPda.
    const destinationAta = getAssociatedTokenAddressSync(
      new PublicKey(mintAddress),
      new PublicKey(destination),
      true
    );

    parameters.tokenRecord = digitalAsset.tokenRecord?.publicKey;
    parameters.destinationTokenRecord = findTokenRecordPda(umi, {
      mint: mintPublicKey,
      token: fromWeb3JsPublicKey(destinationAta),
    });
    parameters.authorizationRules =
      unwrapOptionRecursively(digitalAsset.metadata.programmableConfig)?.ruleSet ?? undefined;
  }

  const builder = transferV1(umi, parameters).setFeePayer(ownerSigner).useV0();

  return buildSingleTransactionResponse(umi, builder);
};

/**
 * Build an unsigned transfer for a compressed NFT (cNFT) via Bubblegum.
 *
 * @param {string} assetId - DAS asset id of the compressed NFT.
 * @param {string} owner - Current leaf owner; also the fee payer.
 * @param {string} destination - Recipient wallet address.
 * @param {Object} locals - Request locals carrying `network.config.nodeUrl`.
 * @returns {Promise<Object>} Serialized transaction for the client to sign.
 * @throws {NotOwnedSolanaNftTransferError} If the caller is not the leaf owner.
 */
const transferCompressedNftTransaction = async (assetId, owner, destination, locals) => {
  const { nodeUrl } = locals.network.config;
  const environment = locals.network?.environment || 'mainnet';
  const ownerSigner = createNoopOwnerSigner(owner);
  const umi = createTransferUmi(nodeUrl, ownerSigner, locals);
  const assetPublicKey = fromWeb3JsPublicKey(new PublicKey(assetId));

  // See burn-service: the proof lookup is routed through the resolver so it
  // gets Triton's DAS URL and logging; the builder keeps using `nodeUrl`.
  const assetWithProof = await providers.dispatchDasRpc(
    'getAssetWithProof',
    environment,
    (rpcUrl) =>
      getAssetWithProof(createTransferUmi(rpcUrl, ownerSigner, locals), assetPublicKey, {
        truncateCanopy: true,
      })
  );

  if (String(assetWithProof.leafOwner) !== String(ownerSigner.publicKey)) {
    throw new NotOwnedSolanaNftTransferError(
      'Only the current owner can transfer this compressed NFT.'
    );
  }

  const newLeafOwner = fromWeb3JsPublicKey(new PublicKey(destination));
  // A V2 leaf refuses the V1 `transfer` (`UnsupportedSchemaVersion`); pick the
  // instruction by the leaf's schema, as the burn does.
  const instruction = usesCompressedLeafSchemaV2(assetWithProof)
    ? transferCompressedV2(umi, {
        payer: ownerSigner,
        authority: ownerSigner,
        leafOwner: assetWithProof.leafOwner,
        leafDelegate: assetWithProof.leafDelegate,
        newLeafOwner,
        merkleTree: assetWithProof.merkleTree,
        root: assetWithProof.root,
        dataHash: assetWithProof.dataHash,
        creatorHash: assetWithProof.creatorHash,
        assetDataHash: assetWithProof.asset_data_hash
          ? some(assetWithProof.asset_data_hash)
          : none(),
        flags: assetWithProof.flags == null ? none() : some(assetWithProof.flags),
        nonce: assetWithProof.nonce,
        index: assetWithProof.index,
        proof: assetWithProof.proof,
      })
    : transferCompressed(umi, {
        ...assetWithProof,
        leafOwner: ownerSigner,
        newLeafOwner,
      });
  const builder = instruction.setFeePayer(ownerSigner).useV0();

  return buildSingleTransactionResponse(umi, builder);
};

module.exports = {
  transferNftTransaction,
  transferCompressedNftTransaction,
};
