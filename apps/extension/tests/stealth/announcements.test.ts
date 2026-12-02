import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  numberToHex,
  parseAbiParameters,
  type Address,
  type Hex,
} from "viem";
import {
  assertFundedMatch,
  assertPendingScan,
  finishScanBatch,
  prepareScanBatch,
  refreshMatchBalances,
  type PendingScan,
} from "../../src/chrome/stealth/announcements";
import {
  ANNOUNCER,
  ANNOUNCER_START_BLOCK as START,
  PINNED_TOKEN,
  REGISTRY,
  announcerAbi,
} from "../../src/chrome/stealth/deployment";
import type { StealthClient } from "../../src/chrome/stealth/rpc";
import { RpcResponseError } from "../../src/chrome/network/rpcClient";

import { firstScanBlock, scanAction } from "../../src/chrome/stealth/scanActions";
import { decodeStealthState } from "../../src/chrome/stealth/repository";
import type { StealthSession } from "../../src/chrome/stealth/session";

const runtime = JSON.parse(
  readFileSync(new URL("./sepolia-runtime.json", import.meta.url), "utf8"),
);
const vector = JSON.parse(readFileSync(new URL("./sdk_vectors.json", import.meta.url), "utf8"))
  .vectors[0];
const blockHash = ("0x" + "aa".repeat(32)) as Hex;
const account = getAddress("0x2222222222222222222222222222222222222222");
const stealth = getAddress(vector.stealthAddress);
const unknown = getAddress("0x7777777777777777777777777777777777777777");
function metadata(asset: Address) {
  return (vector.viewTag +
    "a9059cbb" +
    asset.slice(2).toLowerCase() +
    numberToHex(123n, { size: 32 }).slice(2)) as Hex;
}
function event(
  block: number,
  index: number,
  address: Address = stealth,
  ephemeral: Hex = vector.ephemeralPublicKey,
  meta: Hex = metadata(unknown),
) {
  return {
    blockNumber: numberToHex(block),
    blockHash,
    logIndex: numberToHex(index),
    transactionHash: numberToHex(index + 1, { size: 32 }),
    address: ANNOUNCER,
    topics: encodeEventTopics({
      abi: announcerAbi,
      eventName: "Announcement",
      args: { schemeId: 1n, stealthAddress: address, caller: account },
    }),
    data: encodeAbiParameters(parseAbiParameters("bytes,bytes"), [ephemeral, meta]),
    removed: false,
  };
}

function fixture(initialLogs: ReturnType<typeof event>[], head = START + 10) {
  const ranges: number[][] = [],
    assetChecks: string[] = [];
  const receipts: Hex[] = [];
  let maxSpan: number | undefined;
  const raw = {
    getCode: async ({ address }: { address: Address }) =>
      address === ANNOUNCER ? runtime.announcer : runtime.registry,
    getChainId: async () => 11155111,
    getBlock: async ({ blockNumber }: { blockNumber?: bigint }) => ({
      number: blockNumber ?? BigInt(head),
      hash: blockHash,
    }),
    getBlockNumber: async () => BigInt(head),
    request: async ({
      method,
      params,
    }: {
      method: string;
      params: [{ address: string; fromBlock: Hex; toBlock: Hex; topics: Hex[] }];
    }) => {
      if (method === "eth_getTransactionReceipt") {
        const hash = params[0] as unknown as Hex;
        receipts.push(hash);
        return { logs: initialLogs.filter((x) => x.transactionHash === hash) };
      }
      assert.equal(method, "eth_getLogs");
      const [filter] = params;
      assert.equal(filter.address, ANNOUNCER);
      assert.deepEqual(
        filter.topics,
        encodeEventTopics({ abi: announcerAbi, eventName: "Announcement", args: { schemeId: 1n } }),
      );
      const from = Number(BigInt(filter.fromBlock)),
        to = Number(BigInt(filter.toBlock));
      ranges.push([from, to]);
      if (maxSpan !== undefined && to - from + 1 > maxSpan)
        throw new RpcResponseError("block range too large", -32602, method);
      return initialLogs.filter(
        (x) => Number(BigInt(x.blockNumber)) >= from && Number(BigInt(x.blockNumber)) <= to,
      );
    },
    getBalance: async () => {
      assetChecks.push("eth");
      return 100n;
    },
    readContract: async ({ address }: { address: Address }): Promise<bigint> => {
      assetChecks.push(address);
      return address === unknown ? 5n : 10n;
    },
  };
  return {
    client: raw as unknown as StealthClient,
    raw,
    ranges,
    assetChecks,
    receipts,
    limit: (n: number) => {
      maxSpan = n;
    },
  };
}
function pending(value: Awaited<ReturnType<typeof prepareScanBatch>>): PendingScan {
  assert.ok("envelope" in value);
  return value;
}
function reply(p: PendingScan, matches: unknown[] = [{ account, stealthAddress: stealth }]) {
  return JSON.stringify({ v: 1, id: p.id, result: { matches } });
}

test("fixed finalized end, adaptive RPC chunking, and paste before an empty checkpoint", async () => {
  const f = fixture([], START + 46);
  f.limit(5);
  const p = pending(await prepareScanBatch(f.client, START));
  assert.equal(p.endBlock, START + 46);
  assert.equal(p.throughBlock, START + 46);
  assert.deepEqual(p.rows, []);
  assertPendingScan(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(await finishScanBatch(f.client, p, reply(p, []), [account]), []);
  assert.deepEqual(f.ranges.slice(0, 2), [[START, START + 9], [START, START + 4]]);
  assert.ok(f.ranges.every(([a, b]) => b - a + 1 <= 10));
  assert.deepEqual(f.assetChecks, []);
  assert.deepEqual(await prepareScanBatch(f.client, START + 47), {
    done: true,
    throughBlock: START + 46,
  });
});

test("split repeated addresses without skipping later logs from the same block, even for spoofed ephemeral data", async () => {
  const alternate = vector.metaAddress.slice(0, 68) as Hex;
  const f = fixture([
    event(START, 0),
    event(START, 1, stealth, alternate),
    event(START + 1, 0, unknown),
  ]);
  const first = pending(await prepareScanBatch(f.client, START));
  assertPendingScan(first);
  assert.equal(first.throughBlock, START - 1);
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].ephemeralPubKey, vector.ephemeralPublicKey);
  assert.ok(first.nextCursor);
  const [match] = await finishScanBatch(f.client, first, reply(first), [account]);
  assert.equal(match.ephemeralPubKey, vector.ephemeralPublicKey);
  assert.equal(match.metadata, metadata(unknown));
  f.raw.getBlock = async ({ blockNumber }) => ({
    number: blockNumber ?? BigInt(START + 100),
    hash: blockHash,
  });
  const second = pending(await prepareScanBatch(f.client, START, first.nextCursor));
  assertPendingScan(second);
  assert.equal(second.endBlock, START + 10);
  assert.equal(second.rows[0].ephemeralPubKey, alternate);
  assert.deepEqual(
    second.rows.map((x) => x.logIndex),
    [1, 0],
  );
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    await finishScanBatch(f.client, second, reply(second, []), [account], [match]),
    [],
  );
});

test("only valid curve points enter bounded Go-compatible batches", async () => {
  const rows = [
    event(START, 0, stealth, ("0x02" + "ff".repeat(32)) as Hex),
    event(START, 1, stealth, "0x02"),
  ];
  for (let i = 0; i < 151; i++)
    rows.push(event(START + 1, i, getAddress(numberToHex(i + 1, { size: 20 }))));
  const f = fixture(rows);
  const a = pending(await prepareScanBatch(f.client, START));
  assert.equal(a.rows.length, 150);
  assert.ok(a.nextCursor);
  assert.ok(Buffer.byteLength(a.envelope) < 32768);
  assert.equal(a.rows[0].viewTag, parseInt(vector.viewTag.slice(2), 16));
  assert.equal(a.rows[0].blockNumber, START + 1);
  const b = pending(await prepareScanBatch(f.client, START, a.nextCursor));
  assert.equal(b.rows.length, 1);
  assert.equal(b.rows[0].logIndex, 150);
  assert.equal(b.nextCursor, null);
});

test("reject unrelated, duplicate, malformed or stale results before balance RPCs", async () => {
  const f = fixture([event(START, 0)]);
  const p = pending(await prepareScanBatch(f.client, START));
  const good = { account, stealthAddress: stealth };
  const variants = [
    reply(p, [{ ...good, stealthAddress: unknown }]),
    reply(p, [{ ...good, account: unknown }]),
    reply(p, [good, good]),
    reply(p, [{ ...good, ephemeralPubKey: vector.ephemeralPublicKey }]),
    reply(p).replace(p.id, "wrong"),
    reply(p).replace('"v":1', '"v":3,"v":1'),
    " ".repeat(32768) + reply(p),
  ];
  for (const input of variants) {
    await assert.rejects(finishScanBatch(f.client, p, input, [account]));
  }
  assert.throws(() => assertPendingScan({ ...p, throughBlock: p.endBlock - 1 }));
  assert.throws(() => assertPendingScan({ ...p, rows: [{ ...p.rows[0], viewTag: 134 }] }));
  f.raw.getBlock = async () => ({
    number: BigInt(p.endBlock),
    hash: ("0x" + "11".repeat(32)) as Hex,
  });
  await assert.rejects(finishScanBatch(f.client, p, reply(p), [account]), /snapshot changed/);
  assert.deepEqual(f.assetChecks, []);
});

test("query ETH, pinned and hinted balances once per matched event, allow explicit zero-balance refresh", async () => {
  const f = fixture([event(START, 0)]);
  const p = pending(await prepareScanBatch(f.client, START));
  const [m] = await finishScanBatch(f.client, p, reply(p), [account]);
  assert.equal(m.balances.length, 3);
  assert.deepEqual(f.assetChecks, ["eth", PINNED_TOKEN.address, unknown]);
  assert.deepEqual(await finishScanBatch(f.client, p, reply(p), [account], [m]), [m]);
  assert.equal(f.assetChecks.length, 3);
  f.raw.getBalance = async () => 0n;
  f.raw.readContract = async () => 0n;
  assert.deepEqual((await refreshMatchBalances(f.client, m)).balances, []);
  const [spent] = await finishScanBatch(f.client, p, reply(p), [account]);
  assert.deepEqual(spent.balances, []);
  assert.equal(spent.transactionHash, m.transactionHash);
  f.raw.getBalance = async () => {
    throw Error("offline");
  };
  await assert.rejects(finishScanBatch(f.client, p, reply(p), [account]), /offline/);
});

test("retain later matched token hints for the same address, identify replays by source event", async () => {
  const token = getAddress("0x8888888888888888888888888888888888888888");
  const f = fixture([
    event(START, 0),
    event(START, 1, stealth, vector.ephemeralPublicKey, metadata(token)),
  ]);
  const a = pending(await prepareScanBatch(f.client, START));
  const [first] = await finishScanBatch(f.client, a, reply(a), [account]);
  assert.ok(a.nextCursor);
  const b = pending(await prepareScanBatch(f.client, START, a.nextCursor));
  const [merged] = await finishScanBatch(f.client, b, reply(b), [account], [first]);
  assertFundedMatch(JSON.parse(JSON.stringify(merged)));
  assert.deepEqual(
    merged.balances.map((x) => x.asset),
    ["eth", PINNED_TOKEN.address, unknown, token],
  );
  assert.equal(merged.ephemeralPubKey, first.ephemeralPubKey);
  assert.deepEqual(merged.additionalAnnouncements, b.rows);
  assert.throws(() =>
    assertFundedMatch({
      ...merged,
      additionalAnnouncements: [{ ...b.rows[0], stealthAddress: unknown }],
    }),
  );
  assert.throws(() => assertFundedMatch({ ...merged, additionalAnnouncements: [] }));
  f.assetChecks.length = 0;
  assert.deepEqual(await finishScanBatch(f.client, a, reply(a), [account], [merged]), [merged]);
  assert.deepEqual(await finishScanBatch(f.client, b, reply(b), [account], [merged]), [merged]);
  assert.deepEqual(f.assetChecks, []);
  await refreshMatchBalances(f.client, merged);
  assert.deepEqual(f.assetChecks, ["eth", PINNED_TOKEN.address, unknown, token]);
});

test("store only tag and digest of oversized announcements until the vault identifies a match", async () => {
  const large = (vector.viewTag + "ab".repeat(200_000)) as Hex;
  const logs = [event(START, 0, stealth, vector.ephemeralPublicKey, large)];
  const f = fixture(logs);
  const p = pending(await prepareScanBatch(f.client, START));
  assertPendingScan(p);
  assert.equal(p.rows[0].metadata, vector.viewTag);
  assert.ok(Buffer.byteLength(JSON.stringify(p)) < 32768);
  assert.deepEqual(await finishScanBatch(f.client, p, reply(p, []), [account]), []);
  assert.deepEqual(f.receipts, []);
  const [m] = await finishScanBatch(f.client, p, reply(p), [account]);
  assertFundedMatch(m);
  assert.equal(m.metadata, large);
  assert.equal(m.metadataHash, undefined);
  assert.deepEqual(f.receipts, [m.transactionHash]);
  assert.deepEqual(await finishScanBatch(f.client, p, reply(p), [account], [m]), [m]);
  assert.equal(f.receipts.length, 1);
  logs[0] = event(START, 0, stealth, vector.ephemeralPublicKey, (large + "ff") as Hex);
  await assert.rejects(
    finishScanBatch(f.client, p, reply(p), [account]),
    /differs from its saved digest/,
  );
});

test("a new scan starts at the earliest confirmed local registration, with full history for restored accounts", async () => {
  const first = numberToHex(1n, { size: 32 }),
    second = numberToHex(2n, { size: 32 });
  const client = {
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({
      from: hash === first ? account : unknown,
      to: REGISTRY,
      status: "success",
      transactionHash: hash,
      blockNumber: BigInt(START + (hash === first ? 300 : 200)),
    }),
  } as unknown as StealthClient;
  const rows = [
    { account, from: account, hash: first, kind: "register", status: "confirmed", nonce: 1 },
    { account: unknown, from: unknown, hash: second, kind: "register", status: "confirmed", nonce: 0 },
  ] as const;
  assert.equal(await firstScanBlock(client, [account, unknown], [...rows]), START + 200);
  assert.equal(await firstScanBlock(client, [account, unknown], [rows[0]]), START);
  assert.equal(await firstScanBlock(client, [account], [{ ...rows[0], status: "reverted" }]), START);
});

test("a full history search needs no block input and empty ranges advance without a LocalVault exchange", async () => {
  const head = START + 20;
  const f = fixture([], head);
  const state = decodeStealthState(undefined);
  state.startBlock = START + 10;
  state.checkpoint = START + 15;
  const session = {
    account: { type: "localVault" },
    state,
    client: () => f.client,
    current: async () => state,
    update: async (change: (s: typeof state) => void) => change(state),
  } as unknown as StealthSession;
  assert.deepEqual(await scanAction(session, { action: "rescan" }), { done: true, throughBlock: head });
  assert.deepEqual(f.ranges, [[START, START + 9], [START + 10, START + 19], [head, head]]);
  assert.equal(state.checkpoint, head);
  assert.equal(state.pendingScan, null);
  await scanAction(session, { action: "scan" });
  assert.equal(f.ranges.length, 3);
});

test("large empty ranges persist a continuation and resume without rereading the checked blocks", async () => {
  const head = START + 160;
  const f = fixture([], head);
  const state = decodeStealthState(undefined);
  state.startBlock = START;
  const session = {account: {type: "localVault"}, state, client: () => f.client, current: async () => state,
    update: async (change: (s: typeof state) => void) => change(state)} as unknown as StealthSession;
  const part = await scanAction(session, {action: "scan"});
  assert.ok(part && "more" in part);
  assert.equal(state.pendingScan, null);
  const next = state.cursor!.nextBlock;
  assert.equal(next, part.throughBlock + 1);
  const i = f.ranges.length;
  assert.equal(i, 12);
  assert.equal(next, START + 120);
  assert.deepEqual(await scanAction(session, {action: "scan"}), {done: true, throughBlock: head});
  assert.equal(f.ranges[i][0], next);
  assert.equal(state.checkpoint, head);
});
