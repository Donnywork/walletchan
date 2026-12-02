// Frozen public test keys. Never use these profiles for a payment.
import { strict as assert } from "node:assert";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import check from "@scopelift/stealth-address-sdk/dist/utils/crypto/checkStealthAddress.js";
import compute from "@scopelift/stealth-address-sdk/dist/utils/crypto/computeStealthKey.js";
import generate, {
  getStealthPublicKey,
} from "@scopelift/stealth-address-sdk/dist/utils/crypto/generateStealthAddress.js";
import { VALID_SCHEME_ID } from "@scopelift/stealth-address-sdk/dist/utils/crypto/types/index.js";
import { hexToBytes, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const schemeId = VALID_SCHEME_ID.SCHEME_ID_1;

function compressed(privateKey: Hex): Hex {
  const raw = privateKeyToAccount(privateKey).publicKey;
  const prefix = (BigInt(raw) & 1n) === 0n ? "02" : "03";
  return `0x${prefix}${raw.slice(4, 68)}`;
}

export function sdkVectors() {
  const vectors = [
    [1n, 2n, 3n],
    [7n, 11n, 13n],
    [order - 1n, order - 2n, 19n],
  ].map((scalars) => {
    const [spendingPrivateKey, viewingPrivateKey, ephemeralPrivateKey] = scalars.map((value) =>
      toHex(value, { size: 32 }),
    );
    const spendingPublicKey = compressed(spendingPrivateKey);
    const metaAddress = spendingPublicKey + compressed(viewingPrivateKey).slice(2);
    const { ephemeralPublicKey, viewTag, stealthAddress } = generate({
      schemeId,
      ephemeralPrivateKey: hexToBytes(ephemeralPrivateKey),
      stealthMetaAddressURI: `st:eth:${metaAddress}`,
    });
    assert(
      check({
        schemeId,
        ephemeralPublicKey,
        spendingPublicKey,
        viewingPrivateKey,
        viewTag,
        userStealthAddress: stealthAddress,
      }),
    );
    const stealthPrivateKey = compute({
      schemeId,
      ephemeralPublicKey,
      viewingPrivateKey,
      spendingPrivateKey,
    });
    assert.equal(
      privateKeyToAccount(stealthPrivateKey).address.toLowerCase(),
      stealthAddress.toLowerCase(),
    );
    return {
      spendingPrivateKey,
      viewingPrivateKey,
      metaAddress,
      ephemeralPrivateKey,
      ephemeralPublicKey,
      viewTag,
      stealthAddress,
      stealthPrivateKey,
    };
  });

  // These impossible-to-search Keccak preimages are tested at the SDK's
  // scalar boundary and replayed at the same boundary in Go.
  const rejectedScalars = [0n, order, order + 1n].map((n) => toHex(n, { size: 32 }));
  for (const hashedSharedSecret of rejectedScalars) {
    assert.throws(() =>
      getStealthPublicKey({
        schemeId,
        hashedSharedSecret,
        spendingPublicKey: hexToBytes(compressed(vectors[0].spendingPrivateKey)),
      }),
    );
  }
  return { sdk: "@scopelift/stealth-address-sdk@1.0.0-beta.5", vectors, rejectedScalars };
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  console.log(JSON.stringify(sdkVectors(), null, 2));
}
