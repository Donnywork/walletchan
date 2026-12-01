import { normalizeDappTransaction } from "../dappTransaction";
import { makeProviderError } from "../errors";
import { pendingTxCallbacks } from "./pendingRequests";
import type { ProviderRequestContext } from "./requestContext";

export function requestTransaction(
  context: ProviderRequestContext,
  params: any[],
): Promise<string> {
  const parsed = normalizeDappTransaction(params[0]);
  if (!parsed.valid) return Promise.reject(makeProviderError(parsed.error, -32602));
  const transaction = parsed.tx;
  if (transaction.from !== undefined && transaction.from?.toLowerCase() !== context.address.toLowerCase()) {
    return Promise.reject(makeProviderError("Transaction 'from' does not match the connected account", 4100));
  }
  if (transaction.chainId !== undefined && transaction.chainId !== context.chainId) {
    return Promise.reject(makeProviderError("Transaction chainId does not match the active chain", 4901));
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pendingTxCallbacks.set(id, { resolve, reject });
    window.postMessage(
      {
        type: "i_sendTransaction",
        msg: {
          id,
          from: context.address,
          to: transaction.to || null,
          data: transaction.data || "0x",
          value: transaction.value || "0x0",
          chainId: context.chainId,
          ...(transaction.gas ? { gas: transaction.gas } : {}),
          ...(transaction.gasPrice ? { gasPrice: transaction.gasPrice } : {}),
          ...(transaction.maxFeePerGas
            ? { maxFeePerGas: transaction.maxFeePerGas }
            : {}),
          ...(transaction.maxPriorityFeePerGas
            ? { maxPriorityFeePerGas: transaction.maxPriorityFeePerGas }
            : {}),
        },
      },
      "*",
    );
  });
}
