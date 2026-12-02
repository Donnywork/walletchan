import { numberToHex, type Address, type Hex } from "viem";
import type { StealthClient } from "./rpc";

/** ERC-20 transfers can signal failure with false even when the EVM call did not revert. */
export async function assertTokenTransferSimulation(
  client: StealthClient,
  transfer: { account: Address; to: Address; data: Hex },
) {
  const { data } = await client.call({ ...transfer, blockTag: "pending" });
  // Several established token contracts succeed with empty return data.
  if (data && data !== "0x" && data !== numberToHex(1n, { size: 32 })) {
    throw new Error("Token transfer simulation did not return success");
  }
}
