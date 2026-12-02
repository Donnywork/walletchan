import { createPublicClient, custom, type EIP1193Parameters } from "viem";
import { sepolia } from "viem/chains";
import { HttpRequestTimeoutError, HttpResponseTooLargeError } from "../network/boundedHttp";
import {
  assertSecureRpcConfigurationUrl,
  fetchRpcResult,
  RpcHttpError,
  RpcResponseError,
} from "../network/rpcClient";

export interface StealthNetwork {
  enabled: boolean;
  rpcUrl: string;
}

// Provider messages can echo credentialed URLs. Use them to classify failures
// but return only wallet-authored text to the settings and scan screens.
export function stealthReadFailure(error: unknown) {
  for (let e = error; e instanceof Error; e = "cause" in e ? e.cause : undefined) {
    if (e instanceof HttpResponseTooLargeError)
      return { shrink: true, message: "The Sepolia RPC response is too large." };
    if (e instanceof HttpRequestTimeoutError)
      return { shrink: false, message: "The Sepolia RPC timed out. Try again in a moment." };
    if (
      e instanceof TypeError &&
      /failed to fetch|fetch failed|load failed|networkerror/i.test(e.message)
    )
      return {
        shrink: false,
        message: "Could not reach the Sepolia endpoint. Check the URL and your connection.",
      };
    if (!(e instanceof RpcHttpError || e instanceof RpcResponseError)) continue;
    const http = e instanceof RpcHttpError ? e.status : undefined;
    const rpc = e instanceof RpcHttpError ? e.rpcError : e;
    const detail = rpc?.message ?? "";
    const code = rpc?.code;
    const request = e.method ?? "the request";
    const reference = [http && `HTTP ${http}`, code !== undefined && `RPC ${code}`]
      .filter(Boolean)
      .join(", ");
    const suffix = reference ? ` (${reference}).` : ".";
    let reason: string;
    let shrink = false;
    if (http === 401 || http === 403 || /invalid api key|unauthori[sz]ed|forbidden/i.test(detail))
      reason = "Access denied. Check the API key and endpoint permissions";
    else if (
      http === 429 ||
      http === 402 ||
      /rate.limit|too many requests|quota|credits|requests per second/i.test(detail)
    )
      reason = "The provider’s request limit was reached. Check your quota and retry later";
    else if (code === -32601 || code === -32004)
      reason = `The endpoint does not support ${request}. Check the provider’s Ethereum Sepolia settings`;
    else if (
      e.method === "eth_getLogs" &&
      !(http && http >= 500) &&
      (http === 413 ||
        /block range|range (?:is )?too (?:large|wide)|exceed.*range|maximum.{0,32}blocks|too many (?:results|logs)|query returned more|log response size/i.test(
          detail,
        ))
    ) {
      shrink = true;
      reason = "The endpoint’s log query limit was exceeded";
    } else if (code === -32603) {
      return {
        shrink: false,
        message: `The Sepolia provider returned an internal error for ${request}${suffix} Try again in a moment or check your provider’s request log.`,
      };
    } else {
      reason = `The Sepolia endpoint failed to answer ${request}. Check the provider’s request log or try another Sepolia endpoint`;
    }
    return { shrink, message: reason + suffix };
  }
}

export function createStealthClient(
  initial: StealthNetwork,
  readCurrent: () => Promise<StealthNetwork>,
  assertSession: () => void,
  dispatch = fetchRpcResult,
) {
  if (!initial.enabled) throw new Error("Stealth network is off");
  const url = assertSecureRpcConfigurationUrl(initial.rpcUrl).href;
  return createPublicClient({
    chain: sepolia,
    cacheTime: 0,
    ccipRead: false,
    transport: custom(
      {
        async request({ method, params }: EIP1193Parameters) {
          const current = await readCurrent();
          if (!current.enabled || assertSecureRpcConfigurationUrl(current.rpcUrl).href !== url) {
            throw new Error("Stealth network settings changed");
          }
          assertSession();
          if (params !== undefined && !Array.isArray(params))
            throw new Error("Expected positional RPC parameters");
          return dispatch(url, method, params ?? [], {
            allowPrivateWithoutOrigin: true,
            includeHttpRpcError: true,
          });
        },
      },
      { retryCount: 0 },
    ),
  });
}

export type StealthClient = ReturnType<typeof createStealthClient>;
