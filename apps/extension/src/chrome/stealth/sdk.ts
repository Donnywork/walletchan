import { Point, getSharedSecret } from "@noble/secp256k1";
import { bytesToHex, hexToBytes, isAddress, type Address, type Hex } from "viem";
import generateStealthAddress, { generatePrivateKey, getHashedSharedSecret, getStealthPublicKey } from "@scopelift/stealth-address-sdk/dist/utils/crypto/generateStealthAddress.js";
import { VALID_SCHEME_ID } from "@scopelift/stealth-address-sdk/dist/utils/crypto/types/index.js";
import { buildMetadataForERC20, buildMetadataForETH } from "@scopelift/stealth-address-sdk/dist/utils/helpers/buildMetadata.js";

export function parseMetaAddress(text: string): Hex {
  const match = /^st:[^:\s]+:0x((?:02|03)[0-9a-fA-F]{64})((?:02|03)[0-9a-fA-F]{64})$/.exec(text.trim());
  if (!match) throw new Error("Enter a stealth meta-address with two compressed public keys");
  const spending = match[1].toLowerCase();
  const viewing = match[2].toLowerCase();
  if (spending === viewing) throw new Error("Spending and viewing keys must differ");
  try {
    Point.fromHex(spending);
    Point.fromHex(viewing);
  } catch {
    throw new Error("Invalid stealth meta-address curve point");
  }
  return `0x${spending}${viewing}`;
}

export function buildStealthPayment(meta: string, token: Address | null, amount: bigint, includeRecipientKey = false) {
  if (amount <= 0n || amount >= (1n << 256n)) throw new Error("Invalid payment amount");
  if (token && !isAddress(token)) throw new Error("Invalid token contract");
  const keys = parseMetaAddress(meta);
  const schemeId = VALID_SCHEME_ID.SCHEME_ID_1;
  // The vault checks the funded address against this public key for data-bearing ETH.
  const ephemeralPrivateKey = includeRecipientKey ? generatePrivateKey({ schemeId }) : undefined;
  let recipientPublicKey: Hex | undefined;
  let payment;
  try {
    payment = generateStealthAddress({ schemeId, stealthMetaAddressURI: `st:eth:${keys}`, ephemeralPrivateKey });
    if (ephemeralPrivateKey) {
      const sharedSecret = getSharedSecret(ephemeralPrivateKey, keys.slice(68));
      const hashedSharedSecret = getHashedSharedSecret({ sharedSecret, schemeId });
      const key = getStealthPublicKey({ spendingPublicKey: hexToBytes(`0x${keys.slice(2, 68)}`), hashedSharedSecret, schemeId });
      recipientPublicKey = bytesToHex(Point.fromHex(key).toRawBytes(true));
    }
  } finally {
    ephemeralPrivateKey?.fill(0);
  }
  const { stealthAddress, ephemeralPublicKey, viewTag } = payment;
  const metadata = token
    ? buildMetadataForERC20({ viewTag, tokenAddress: token, amount })
    : buildMetadataForETH({ viewTag, amount });
  return { stealthAddress, ephemeralPublicKey, metadata, ...(recipientPublicKey && { recipientPublicKey }) };
}
