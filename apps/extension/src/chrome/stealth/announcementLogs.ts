import {
  decodeEventLog,
  encodeEventTopics,
  getAddress,
  keccak256,
  numberToHex,
  type Address,
  type Hex,
} from "viem";
import { createLocalVaultRequestId } from "../localVault/envelope";
import { buildScanEnvelope, MAX_SCAN_ANNOUNCEMENTS } from "../localVault/stealthScan";
import {
  ANNOUNCER,
  ANNOUNCER_START_BLOCK,
  announcerAbi,
  assertStealthDeployments,
} from "./deployment";
import {
  after,
  assertScanCursor,
  compressedKey,
  hashPattern,
  hexBytes,
  INLINE_METADATA_BYTES,
  validInt,
  type PendingScan,
  type ScanCursor,
  type ScanRow,
} from "./scanState";
import { stealthReadFailure, type StealthClient } from "./rpc";

const BLOCK_CHUNK = 10;
const MAX_RANGES_PER_REQUEST = 12;
const topics = encodeEventTopics({
  abi: announcerAbi,
  eventName: "Announcement",
  args: { schemeId: 1n },
});
function numberFromQuantity(hex: unknown) {
  if (typeof hex !== "string" || !/^0x(?:0|[a-fA-F1-9][0-9a-fA-F]*)$/.test(hex))
    throw new Error("Invalid log position");
  const value = Number(BigInt(hex));
  if (!Number.isSafeInteger(value)) throw new Error("Log position exceeds the supported range");
  return value;
}
export async function verifySnapshot(client: StealthClient, endBlock: number, endHash: Hex) {
  const block = await client.getBlock({ blockNumber: BigInt(endBlock) });
  if (block.hash?.toLowerCase() !== endHash.toLowerCase() || block.number !== BigInt(endBlock)) {
    throw new Error("Finalized scan snapshot changed. Start a new scan from the last checkpoint.");
  }
}

function validRows(
  raw: Awaited<ReturnType<typeof readChunk>>,
  from: number,
  to: number,
  deferLargeMetadata = true,
): ScanRow[] {
  const rows: ScanRow[] = [];
  const positions = new Set<string>();
  for (const log of raw) {
    if (
      log.removed ||
      log.address?.toLowerCase() !== ANNOUNCER.toLowerCase() ||
      log.topics.length !== 4 ||
      !topics.every((topic, i) => topic === null || topic === log.topics[i]?.toLowerCase()) ||
      !log.transactionHash ||
      !hashPattern.test(log.transactionHash)
    )
      throw new Error("RPC returned a log outside the requested filter");
    const blockNumber = numberFromQuantity(log.blockNumber),
      logIndex = numberFromQuantity(log.logIndex);
    const pos = blockNumber + "/" + logIndex;
    if (blockNumber < from || blockNumber > to || positions.has(pos))
      throw new Error("RPC returned an invalid or duplicate log position");
    positions.add(pos);
    const { args } = decodeEventLog({
      abi: announcerAbi,
      eventName: "Announcement",
      topics: log.topics,
      data: log.data,
      strict: true,
    });
    // Anyone can announce arbitrary bytes. Skip unusable scheme-1 points and missing view tags.
    if (!compressedKey(args.ephemeralPubKey) || !hexBytes.test(args.metadata)) continue;
    const compact = deferLargeMetadata && args.metadata.length > 2 + INLINE_METADATA_BYTES * 2;
    rows.push({
      blockNumber,
      logIndex,
      transactionHash: log.transactionHash,
      stealthAddress: getAddress(args.stealthAddress),
      ephemeralPubKey: args.ephemeralPubKey,
      metadata: compact ? (args.metadata.slice(0, 4) as Hex) : args.metadata,
      ...(compact ? { metadataHash: keccak256(args.metadata) } : {}),
      viewTag: Number.parseInt(args.metadata.slice(2, 4), 16),
    });
  }
  return rows.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
}
function readChunk(client: StealthClient, from: number, to: number) {
  return client.request({
    method: "eth_getLogs",
    params: [
      { address: ANNOUNCER, topics, fromBlock: numberToHex(from), toBlock: numberToHex(to) },
    ],
  });
}

export async function prepareScanBatch(
  client: StealthClient,
  startBlock: number,
  cursor?: ScanCursor | null,
): Promise<PendingScan | { done: true; throughBlock: number }> {
  if (!validInt(startBlock) || startBlock < ANNOUNCER_START_BLOCK)
    throw new Error("Start block precedes the Sepolia announcer deployment");
  await assertStealthDeployments(client);
  let start: ScanCursor;
  if (cursor) {
    assertScanCursor(cursor);
    if (cursor.nextBlock < startBlock) throw new Error("Scan cursor precedes the selected start");
    await verifySnapshot(client, cursor.endBlock, cursor.endHash);
    start = { ...cursor };
  } else {
    const head = await client.getBlock({ blockTag: "finalized" });
    if (
      !head.hash ||
      !hashPattern.test(head.hash) ||
      head.number == null ||
      !validInt(Number(head.number))
    )
      throw new Error("Missing finalized scan head");
    const endBlock = Number(head.number);
    if (startBlock > endBlock) return { done: true, throughBlock: endBlock };
    start = { nextBlock: startBlock, afterLogIndex: -1, endBlock, endHash: head.hash };
  }
  const rows: ScanRow[] = [];
  const seen = new Set<Address>();
  let metadataChars = 0;
  function batch(nextCursor: ScanCursor | null): PendingScan {
    const id = createLocalVaultRequestId();
    return {
      id,
      envelope: buildScanEnvelope(id, rows),
      rows,
      startCursor: start,
      nextCursor,
      endBlock: start.endBlock,
      endHash: start.endHash,
      throughBlock: nextCursor ? nextCursor.nextBlock - 1 : start.endBlock,
    };
  }
  let size = BLOCK_CHUNK;
  let rangesRead = 0;
  for (let from = start.nextBlock; from <= start.endBlock;) {
    const to = Math.min(start.endBlock, from + size - 1);
    let logs;
    try {
      logs = await readChunk(client, from, to);
    } catch (err) {
      const span = to - from + 1;
      if (span === 1 || !stealthReadFailure(err)?.shrink) throw err;
      size = Math.floor(span / 2);
      continue;
    }
    for (const row of validRows(logs, from, to)) {
      if (!after(row, start)) continue;
      // A response identifies an address, so split colliding addresses into
      // different requests before retaining their distinct ephemeral keys.
      if (
        rows.length === MAX_SCAN_ANNOUNCEMENTS ||
        seen.has(row.stealthAddress) ||
        (rows.length > 0 && metadataChars + row.metadata.length > 256_000)
      ) {
        return batch({ ...start, nextBlock: row.blockNumber, afterLogIndex: row.logIndex - 1 });
      }
      rows.push(row);
      seen.add(row.stealthAddress);
      metadataChars += row.metadata.length;
    }
    from = to + 1;
    // Persist a continuation even across empty history so closing the popup or
    // a later RPC failure only repeats the current short range of work.
    if (++rangesRead >= MAX_RANGES_PER_REQUEST && from <= start.endBlock)
      return batch({ ...start, nextBlock: from, afterLogIndex: -1 });
  }
  return batch(null);
}

export async function restoreMatchedRow(client: StealthClient, row: ScanRow) {
  if (!row.metadataHash) return row;
  const receipt = await client.request({
    method: "eth_getTransactionReceipt",
    params: [row.transactionHash],
  });
  const log = receipt?.logs.find((item) => numberFromQuantity(item.logIndex) === row.logIndex);
  if (!log) throw new Error("Matched finalized announcement no longer appears in its receipt");
  const [restored] = validRows([log], row.blockNumber, row.blockNumber, false);
  if (
    !restored ||
    restored.transactionHash.toLowerCase() !== row.transactionHash.toLowerCase() ||
    restored.stealthAddress !== row.stealthAddress ||
    restored.ephemeralPubKey.toLowerCase() !== row.ephemeralPubKey.toLowerCase() ||
    restored.viewTag !== row.viewTag ||
    keccak256(restored.metadata) !== row.metadataHash
  )
    throw new Error("Matched finalized announcement differs from its saved digest");
  return restored;
}
