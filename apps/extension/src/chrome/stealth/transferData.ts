import { getAddress, type Address, type Hex } from "viem";
import { publicKeyToAddress } from "viem/accounts";
import { Point } from "@noble/secp256k1";
import { parseTransactionData } from "../../lib/transactionData";
import type { StealthClient } from "./rpc";

export function paymentData(asset: unknown, value: unknown): Hex | undefined {
  if (value === undefined) return;
  const data = typeof value === "string" ? parseTransactionData(value) : null;
  if (data === null) throw Error("Invalid ETH transaction data");
  if (data === "0x") return;
  if (asset !== "eth") throw Error("Custom transaction data requires an ETH payment");
  return data;
}

export function verifyRecipientKey(address: Address, key?: Hex) {
  if (!key || !/^0x0[23][a-f0-9]{64}$/i.test(key) ||
      publicKeyToAddress(`0x${Point.fromHex(key.slice(2)).toHex(false)}`) !== getAddress(address))
    throw Error("The payment public key does not match the ETH recipient");
}

export async function checkRecipientCode(client: StealthClient, address: Address) {
  const code = await client.getCode({ address, blockTag: "pending" });
  if (code && code !== "0x") throw Error("The one-time address has executable code. Prepare a new payment.");
}
