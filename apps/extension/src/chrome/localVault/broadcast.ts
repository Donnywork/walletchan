import { createPublicClient, RpcRequestError, type Hex } from "viem";
import { RPC_URLS, VIEM_CHAINS } from "@/constants/chainRegistry";
import { getStoredResolvedChainById } from "@/lib/chains";
import { secureHttpTransport } from "../network/rpcClient";

/** Pin reads and the eventual POST to one validated, bounded endpoint. */
export async function localVaultRpc(chainId: number, beforeSend?: () => void) {
  const resolved = await getStoredResolvedChainById(chainId);
  const rpcUrl = resolved?.rpcUrl || RPC_URLS[chainId];
  const chain = VIEM_CHAINS[chainId];
  if (!rpcUrl || !chain) throw new Error(`No RPC configured for chain ${chainId}`);
  const client = createPublicClient({ chain, transport: secureHttpTransport(rpcUrl, {
    timeout: 30_000,
    retryCount: 0,
  }) });
  return {
    client,
    async broadcast(signedTx: Hex, hash: Hex): Promise<"accepted" | "uncertain"> {
      let dispatched = false;
      let gateError: unknown;
      const transport = secureHttpTransport(rpcUrl, { timeout: 30_000, retryCount: 0 }, () => {
        try {
          beforeSend?.();
        } catch (error) {
          gateError = error;
          throw error;
        }
        dispatched = true;
      });
      const sender = createPublicClient({ chain, transport });
      try {
        const result = await sender.request({ method: "eth_sendRawTransaction", params: [signedTx] });
        return typeof result === "string" && result.toLowerCase() === hash.toLowerCase()
          ? "accepted" : "uncertain";
      } catch (error) {
        if (!dispatched) throw gateError ?? new Error("RPC request stopped before broadcast");
        // Match only the node's structured reply, never viem's rendered error
        // (which may include the endpoint, raw bytes, or proxy failure text).
        let cause: unknown = error;
        while (cause instanceof Error && !(cause instanceof RpcRequestError)) {
          cause = "cause" in cause ? cause.cause : undefined;
        }
        if (cause instanceof RpcRequestError && typeof cause.details === "string" &&
            Number.isInteger(cause.code)) {
          const message = cause.details.slice(0, 300);
          if (/^(already known|known transaction)(?:$|:)/i.test(message)) return "accepted";
          if ([-32600, -32601, -32602, -32003, 4001].includes(cause.code) ||
              /^(nonce too low|nonce too high|insufficient funds|intrinsic gas too low|replacement transaction underpriced|transaction underpriced|max fee per gas less than block base fee|invalid sender)\b/i.test(message)) {
            throw new Error(`RPC rejected the transaction: ${message}`);
          }
        }
        // A timeout, malformed hash, or upstream failure can follow acceptance.
        return "uncertain";
      }
    },
  };
}
