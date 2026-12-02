# ERC-5564 sender SDK dependency review

SA1 uses ScopeLift’s `@scopelift/stealth-address-sdk@1.0.0-beta.5` in the WalletChan background worker. The published tarball’s SHA-512 matches the lockfile. Its integrity is `sha512-u0fi0A03FbPTdDo6W2M00yzUNK5qInq+N5d2BK90GkiskRtJvcR0J/oXG3boA98bNNBILRgUhG5eJ7r8Sk8Ssw==`. The package contains compiled ESM, type declarations, a README, changelog and MIT license. Its manifest defines development scripts and has no install or prepare hook. [Published package](https://www.npmjs.com/package/@scopelift/stealth-address-sdk/v/1.0.0-beta.5)

## Reviewed runtime imports

| Compiled SDK module | Use in WalletChan |
| --- | --- |
| `dist/utils/crypto/generateStealthAddress.js` | Generates an ephemeral key and computes the scheme-1 stealth address and view tag. |
| `dist/utils/crypto/types/index.js` | Supplies the scheme-1 discriminator. |
| `dist/utils/helpers/buildMetadata.js` | Formats ETH or ERC-20 announcement metadata. |

The package declares `@noble/secp256k1`, `viem` and `graphql-request`. The lockfile resolves these to 2.3.0, 2.45.1 and 7.4.0 respectively. Only the first two are used by the three runtime modules. None of these SDK modules opens a connection, reads extension storage, signs a transaction or logs key material. The Vite build checks every rendered SDK module against the table and rejects `graphql-request` in the background and renderer bundles. The renderer obtains public payment data through the wallet message handler. [Background adapter](../apps/extension/src/chrome/stealth/sdk.ts) · [Build check](../apps/extension/scripts/stealth-sdk-boundary.ts)

WalletChan reuses the pinned `@noble/secp256k1@2.3.0` implementation to validate both compressed curve points and requires two distinct keys before SDK invocation. The SDK itself accepts a one-key form. Production code omits the optional ephemeral private key so that Noble uses the browser’s `crypto.getRandomValues`. Noble returns compressed ECDH bytes. The SDK computes Keccak-256 over all 33 bytes, takes the first hash byte for the view tag, and converts the full hash to a secp256k1 scalar for the public-key addition. The resulting payment record contains the one-time address, ephemeral public key and metadata. JavaScript garbage collection controls the lifetime of the temporary private scalar in process memory.

Metadata is 57 bytes. Its fields are the one-byte view tag, four-byte ETH identifier or token transfer selector, 20-byte ETH sentinel or token address, and 32-byte unsigned amount. WalletChan requires a positive amount smaller than 2²⁵⁶. The SDK’s metadata builder validates lengths and fixed-width encoding.

The SDK’s registry, announcement, GraphQL and signing clients are outside these imports. The independently implemented Go recipient reads frozen vectors generated using the SDK’s check and derivation modules in a development script. These additional imports are confined to test tooling. [Vector generator](../apps/extension/scripts/stealth-sdk-vectors.ts) · [Frozen fixtures](../apps/extension/tests/stealth/sdk_vectors.json)

## Licensing and repeatable checks

The SDK tarball contains the MIT license with the 2024 ScopeLift copyright. The Noble and viem packages also contain MIT licenses. All three notices are included in the extension’s packaged `THIRD_PARTY_NOTICES.txt`. [Source notices](../apps/extension/THIRD_PARTY_NOTICES.md)

From `apps/extension`, run the following with the pinned workspace dependencies installed. The first check builds the production SDK adapter in memory and verifies that the renderer rejects an SDK import. The package step uses the selected browser build directory.

```sh
pnpm exec tsx --test tests/stealth/sdkBundle.test.ts tests/stealth/sdkVectors.test.ts
pnpm build
cmp THIRD_PARTY_NOTICES.md build/THIRD_PARTY_NOTICES.txt
```
