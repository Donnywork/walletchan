import { readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { encodeEventTopics, isAddress, keccak256, numberToHex, parseAbiItem } from "viem";
import { measureGas, measureReceipts, token } from "./sa1-spike-gas.mjs";

const firstBlock = 5486597;
export const announcer = "0x55649E01B5Df198D18D95b5cc5051630cfD45564";
export const registry = "0x6538E6bf4B0eBd30A8Ea093027Ac2422ce5d6538";
const announcement = parseAbiItem(
  "event Announcement(uint256 indexed schemeId,address indexed stealthAddress,address indexed caller,bytes ephemeralPubKey,bytes metadata)",
);
export const announcementTopics = encodeEventTopics({
  abi: [announcement],
  eventName: "Announcement",
  args: { schemeId: 1n },
});

function number(hex) {
  if (!/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(hex)) throw Error("Invalid RPC quantity");
  const value = Number(BigInt(hex));
  if (!Number.isSafeInteger(value)) throw Error("RPC quantity too large");
  return value;
}

function rpcFailure(method, params, status, error, message) {
  // Gateways sometimes echo the credentialed URL in their message. Print only known categories.
  const code = Number.isSafeInteger(error?.code) ? error.code : undefined;
  const context = [`HTTP ${status}`];
  if (code !== undefined) context.push(`RPC ${code}`);
  const logs = method === "eth_getLogs";
  if (logs && params[0]?.fromBlock && params[0]?.toBlock) {
    context.push(`blocks ${number(params[0].fromBlock)}–${number(params[0].toBlock)}`);
  }
  const prefix = `${method} failed (${context.join(", ")})`;
  if (
    status === 401 ||
    status === 403 ||
    /unauthori[sz]ed|invalid api key|forbidden/i.test(message)
  )
    return Error(`${prefix}: access denied`);
  if (
    status === 429 ||
    /rate.limit|too many requests|requests per second|quota exceeded/i.test(message)
  )
    return Error(`${prefix}: provider rate or quota limit`);
  if (status === 402) return Error(`${prefix}: provider plan limit`);
  if (status >= 500) return Error(`${prefix}: provider server error`);
  if (
    logs &&
    (status === 413 ||
      /block range|range (?:is )?too (?:large|wide)|exceed.*range|(?:limit|maximum|up to).{0,40}[\d,]+ blocks|too many (?:results|logs)|more than [\d,]+ results|query returned more|log response size exceeded/i.test(
        message,
      ))
  )
    return Error(`${prefix}: log range exceeds the provider limit`, { cause: "range" });
  if (
    code === -32601 ||
    code === -32004 ||
    /method.{0,60}(?:not available|not (?:found|supported|enabled)|disabled|unsupported)/i.test(
      message,
    )
  ) {
    const hint =
      method === "eth_simulateV1" ? ". Use receipts mode with confirmed transaction hashes" : "";
    return Error(`${prefix}: method unavailable${hint}`, { cause: "unsupported" });
  }
  // Some gateways give only "Bad Request" or "Invalid params" for wide log ranges.
  // Probe smaller windows until one block, then surface the failure with its exact range.
  if (logs && (status === 400 || code === -32602 || code === -32005))
    return Error(`${prefix}: provider rejected the log query`, { cause: "range" });
  return Error(prefix);
}

export function userRpc(url) {
  if (!url) throw Error("Set SEPOLIA_RPC_URL to your Sepolia RPC endpoint");
  const endpoint = new URL(url);
  if (!["https:", "http:"].includes(endpoint.protocol)) throw Error("Use an HTTP(S) RPC endpoint");
  let id = 0;
  return async (method, params) => {
    const requestId = ++id;
    let response;
    let text;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(45_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: requestId, jsonrpc: "2.0", method, params }),
      });
      text = await response.text();
    } catch (error) {
      const code = error.cause?.code;
      const detail =
        code === "ENOTFOUND" || code === "EAI_AGAIN"
          ? ` (DNS ${code})`
          : error.name === "TimeoutError"
            ? " (timeout)"
            : "";
      throw Error(`${method} could not reach the configured endpoint${detail}`);
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      if (response.ok) throw Error(`${method} returned an invalid RPC response`);
    }
    if (!response.ok)
      throw rpcFailure(
        method,
        params,
        response.status,
        body?.error,
        String(body?.error?.message ?? text),
      );
    if (body?.jsonrpc !== "2.0" || (body.id !== requestId && !(body.id === null && body.error)))
      throw Error(`${method} returned an invalid RPC response`);
    if (body.error)
      throw rpcFailure(method, params, response.status, body.error, String(body.error.message));
    if (!Object.hasOwn(body, "result")) throw Error(`${method} omitted its result`);
    return body.result;
  };
}

async function block(rpc, tag) {
  const b = await rpc("eth_getBlockByNumber", [
    typeof tag === "number" ? numberToHex(tag) : tag,
    false,
  ]);
  if (!b || !/^0x[0-9a-f]{64}$/i.test(b.hash)) throw Error("Could not read the requested block");
  const result = { number: number(b.number), hash: b.hash, timestamp: number(b.timestamp) };
  if (typeof tag === "number" && result.number !== tag) throw Error("RPC returned the wrong block");
  return result;
}

async function deployment(rpc, address, head) {
  const code = await rpc("eth_getCode", [address, numberToHex(head)]);
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(code)) throw Error(`Missing deployment at ${address}`);
  return keccak256(code);
}

export async function countVolume(rpc, head, chunk) {
  const start = await block(rpc, firstBlock);
  if (head.timestamp <= start.timestamp || head.number < firstBlock)
    throw Error("Snapshot precedes announcer history");
  if (!Number.isSafeInteger(chunk) || chunk < 1)
    throw Error("Chunk size must be a positive integer");
  let count = 0;
  for (let from = firstBlock; from <= head.number;) {
    const to = Math.min(from + chunk - 1, head.number);
    let logs;
    try {
      logs = await rpc("eth_getLogs", [
        {
          address: announcer,
          topics: announcementTopics,
          fromBlock: numberToHex(from),
          toBlock: numberToHex(to),
        },
      ]);
    } catch (error) {
      if (error.cause !== "range" || from === to) throw error;
      chunk = Math.max(1, Math.floor((to - from + 1) / 2));
      continue;
    }
    if (!Array.isArray(logs)) throw Error("Invalid log list");
    const seen = new Set();
    for (const log of logs) {
      if (
        log.removed ||
        log.address?.toLowerCase() !== announcer.toLowerCase() ||
        !announcementTopics.every(
          (topic, i) => topic === null || log.topics?.[i]?.toLowerCase() === topic.toLowerCase(),
        ) ||
        !/^0x[0-9a-f]{64}$/i.test(log.blockHash)
      )
        throw Error("Unexpected announcement log");
      const height = number(log.blockNumber);
      const key = `${height}/${number(log.logIndex)}`;
      if (height < from || height > to || seen.has(key))
        throw Error("Duplicate or out-of-range announcement");
      seen.add(key);
    }
    count += logs.length;
    from = to + 1;
  }
  return {
    firstBlock: start,
    throughBlock: head,
    schemeId: 1,
    count,
    averagePerDaySinceDeployment: Number(
      ((count * 86400) / (head.timestamp - start.timestamp)).toFixed(4),
    ),
    estimatedFullHistoryRequestsAt150PerPaste: Math.ceil(count / 150),
  };
}

const usage = `From walletchan, set SEPOLIA_RPC_URL in .env.local, then use:
  node --env-file=.env.local apps/extension/scripts/sa1-spike.mjs volume [chunk-blocks]
  node --env-file=.env.local apps/extension/scripts/sa1-spike.mjs simulate [public-Sepolia-USDC-holder]
  node --env-file=.env.local apps/extension/scripts/sa1-spike.mjs receipts <hashes.json>
Optional: SA1_BLOCK=<finalized block number> to reproduce the snapshot.
hashes.json must contain five distinct mined hashes, keyed by registration, tokenFresh, tokenExisting, eth, announce.
simulate discovers a USDC holder from recent transfers and uses read-only eth_simulateV1. It narrows rejected log queries and can inspect direct transfers in recent blocks. Supplying a public holder bypasses discovery. The holder must have at least 4 raw units of Sepolia USDC.`;

async function main(args) {
  const [command, argument, ...rest] = args;
  if (command === "--help") return console.log(usage);
  if (
    !["volume", "simulate", "receipts"].includes(command) ||
    rest.length ||
    (command === "receipts" && !argument)
  )
    throw Error(usage);
  let chunk = 50000;
  let hashes;
  if (command === "volume" && argument) {
    chunk = Number(argument);
    if (!Number.isSafeInteger(chunk) || chunk < 1) throw Error("Invalid chunk size");
  }
  if (command === "simulate" && argument && !isAddress(argument))
    throw Error("Expected the public Sepolia USDC holder address");
  if (command === "receipts") hashes = JSON.parse(await readFile(argument, "utf8"));
  const rpc = userRpc(process.env.SEPOLIA_RPC_URL);
  if (number(await rpc("eth_chainId", [])) !== 11155111)
    throw Error("RPC chain must be Ethereum Sepolia (11155111)");
  const final = await block(rpc, "finalized");
  let head = final;
  if (process.env.SA1_BLOCK !== undefined) {
    if (!/^[0-9]+$/.test(process.env.SA1_BLOCK))
      throw Error("SA1_BLOCK must be a finalized block number");
    const height = Number(process.env.SA1_BLOCK);
    if (!Number.isSafeInteger(height) || height > final.number || height < firstBlock)
      throw Error("SA1_BLOCK is outside the finalized measurement range");
    head = await block(rpc, height);
  }
  const codeHashes = {};
  for (const [name, address] of Object.entries({ announcer, registry, token }))
    codeHashes[name] = await deployment(rpc, address, head.number);
  const measured =
    command === "volume"
      ? await countVolume(rpc, head, chunk)
      : command === "simulate"
        ? await measureGas(rpc, head, argument, { announcer, registry })
        : await measureReceipts(rpc, head, hashes, { announcer, registry });
  if ((await block(rpc, head.number)).hash !== head.hash)
    throw Error("Snapshot hash changed; rerun measurement");
  console.log(
    JSON.stringify({ chainId: 11155111, snapshot: head, codeHashes, ...measured }, null, 2),
  );
}

if (
  import.meta.main ??
  (process.argv[1] &&
    existsSync(process.argv[1]) &&
    import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
