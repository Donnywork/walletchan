import { Point } from "@noble/secp256k1";
import { isAddress, type Address, type Hex } from "viem";
import generateStealthAddress from "@scopelift/stealth-address-sdk/dist/utils/crypto/generateStealthAddress.js";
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

export function buildStealthPayment(meta: string, token: Address | null, amount: bigint) {
  if (amount <= 0n || amount >= (1n << 256n)) throw new Error("Invalid payment amount");
  if (token && !isAddress(token)) throw new Error("Invalid token contract");
  const keys = parseMetaAddress(meta);
  const { stealthAddress, ephemeralPublicKey, viewTag } = generateStealthAddress({
    schemeId: VALID_SCHEME_ID.SCHEME_ID_1,
    stealthMetaAddressURI: `st:eth:${keys}`,
  });
  const metadata = token
    ? buildMetadataForERC20({ viewTag, tokenAddress: token, amount })
    : buildMetadataForETH({ viewTag, amount });
  return { stealthAddress, ephemeralPublicKey, metadata };
}
