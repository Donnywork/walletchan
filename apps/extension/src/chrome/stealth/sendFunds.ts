import { Point } from "@noble/secp256k1";
import { buildMetadataForETH } from "@scopelift/stealth-address-sdk/dist/utils/helpers/buildMetadata.js";
import { bytesToHex, erc20Abi, getAddress, isAddress, maxUint256, zeroAddress, type Address, type Hex } from "viem";
import { estimateFeeTiers } from "../gas/feeEstimator";
import type { StealthClient } from "./rpc";
import { estimatePaymentGas, paymentCalls } from "./send";

export interface SendFunds {
  balance: string;
  /** Worst-tier network fees, in wei. Tokens pay their fees separately in ETH. */
  fees: string | null;
}

export async function readSendFunds(client: StealthClient, account: Address, asset: unknown, transferData?: Hex): Promise<SendFunds> {
  if (asset !== "eth" && (typeof asset !== "string" || !isAddress(asset) || asset === zeroAddress))
    throw Error("Invalid payment asset");
  if (await client.getChainId() !== 11155111) throw Error("Stealth payments require Ethereum Sepolia");
  if (asset !== "eth") {
    const balance = await client.readContract({
      address: getAddress(asset), abi: erc20Abi, functionName: "balanceOf", args: [account], blockTag: "pending",
    });
    return { balance: balance.toString(), fees: "0" };
  }
  const balance = await client.getBalance({ address: account, blockTag: "pending" });
  if (!balance) return { balance: "0", fees: "0" };
  try {
    // Price a nonzero transfer to a fresh address and a full-size announcement.
    // These are estimates only. MAX works before the recipient has been entered.
    const calls = paymentCalls({
      account, asset, transferData, amount: "1", topUpWei: "0", atomic: false,
      stealthAddress: getAddress(bytesToHex(crypto.getRandomValues(new Uint8Array(20)))),
      ephemeralPublicKey: `0x${Point.BASE.toHex(true)}`,
      metadata: buildMetadataForETH({ viewTag: "0xff", amount: maxUint256 }),
    });
    const [prices, transferGas, announcementGas] = await Promise.all([
      estimateFeeTiers(client, 11155111),
      estimatePaymentGas(client, account, calls[0]),
      estimatePaymentGas(client, account, calls[1]),
    ]);
    const fees = prices && prices.baseFee > 0n
      ? (transferGas + announcementGas) * prices.tiers.fast.maxFeePerGas
      : null;
    return { balance: balance.toString(), fees: fees && fees > 0n ? fees.toString() : null };
  } catch {
    // Users can still enter an amount when the RPC cannot quote MAX.
    return { balance: balance.toString(), fees: null };
  }
}
