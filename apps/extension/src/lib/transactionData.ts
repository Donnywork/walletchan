import type { Hex } from "viem";

/** Empty input is an ordinary transfer. Nonempty calldata is a sequence of whole bytes. */
export function parseTransactionData(input: string): Hex | null {
  const value = input.trim();
  if (!value || value.toLowerCase() === "0x") return "0x";
  return /^0x(?:[\da-fA-F]{2})+$/.test(value) ? value.toLowerCase() as Hex : null;
}

// Both unsigned copies and the notice must fit LocalVault's 32 KiB JSON envelope.
export const LOCAL_VAULT_PAYMENT_DATA_BYTES = 7680;
