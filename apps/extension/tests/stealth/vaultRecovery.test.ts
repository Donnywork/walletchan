import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { signAsync } from "@noble/secp256k1";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import {
  keccak256,
  numberToHex,
  parseTransaction,
  serializeTransaction,
  TransactionReceiptNotFoundError,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ANNOUNCER } from "../../src/chrome/stealth/deployment";
import { decodeStealthState, type StealthState } from "../../src/chrome/stealth/repository";
import type { StealthClient } from "../../src/chrome/stealth/rpc";
import type { StealthSession } from "../../src/chrome/stealth/session";
import { vaultAction } from "../../src/chrome/stealth/vaultActions";
import { addTxToHistory, getTxHistory } from "../../src/chrome/txHistoryStorage";
import { clearHistoryDatabase } from "../../src/chrome/history/database";
import { WALLET_SECRET_OPERATION_LOCK_KEY, withStorageLock } from "../../src/chrome/storage/lock";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const runtime = fixture("./sepolia-runtime.json");
const metaAddress = "st:eth:" + fixture("./sdk_vectors.json").vectors[0].metaAddress;
const key = numberToHex(1, { size: 32 });
const owner = privateKeyToAccount(key);

async function journal() {
  let state = decodeStealthState(undefined);
  Object.assign(globalThis, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    chrome: {
      runtime: { sendMessage: async () => {} },
      storage: {
        local: {
          get: async (key: string) =>
            key === "stealthV1" ? { stealthV1: structuredClone(state) } : {},
          remove: async () => {},
        },
      },
    },
  });
  await clearHistoryDatabase();
  state.enabled = true;
  state.rpcUrl = "https://rpc.invalid";
  state.networkId = "network-1";
  let sessionNumber = 0;
  const posts: Hex[] = [];
  const options = { accepted: false, nonce: 0, receipt: "missing", finalized: 5n };
  const rpc = {
    getChainId: async () => 11155111,
    getCode: async ({ address }: { address: string }) =>
      address === ANNOUNCER ? runtime.announcer : runtime.registry,
    getTransactionCount: async () => options.nonce,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
    estimateGas: async () => 50_000n,
    getBalance: async () => 10n ** 18n,
    getBlock: async ({ blockNumber = options.finalized }: { blockNumber?: bigint }) => ({
      number: blockNumber, hash: numberToHex(blockNumber, { size: 32 }),
    }),
    request: async ({ method, params }: { method: string; params: [Hex] }) => {
      assert.equal(method, "eth_sendRawTransaction");
      const hash = keccak256(params[0]);
      assert.equal(
        state.vaultDrafts[0].uncertainHash,
        hash,
        "recovery hash present before posting",
      );
      assert.equal(state.submissions[0].hash, hash);
      posts.push(hash);
      if (!options.accepted) throw Error("connection dropped");
      return hash;
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      if (options.receipt === "missing") throw new TransactionReceiptNotFoundError({ hash });
      if (options.receipt === "offline") throw Error("Receipt temporarily unavailable");
      return {
        transactionHash: hash,
        status: options.receipt,
        blockNumber: 5n,
        blockHash: numberToHex(5, { size: 32 }),
      };
    },
  };
  // Each invocation rebuilds a master session over freshly decoded durable state, as after a worker restart.
  const newSession = () =>
    ({
      address: owner.address,
      account: { id: "vault", type: "localVault", address: owner.address },
      auth: { binding: "master-" + sessionNumber, assertCurrent() {} },
      state: decodeStealthState(structuredClone(state)),
      client: () => rpc as unknown as StealthClient,
      current: async () => decodeStealthState(structuredClone(state)),
      update: async <T>(mutate: (s: StealthState) => T) => {
        const next = structuredClone(state);
        const result = mutate(next);
        state = decodeStealthState(next);
        return result;
      },
    }) as StealthSession;
  await vaultAction(newSession(), { action: "register", metaAddress });
  const prepared = state.vaultDrafts[0].request;
  const tx = parseTransaction(prepared.unsignedTx);
  assert.equal(tx.type, "eip1559");
  const payload = (signedTx: Hex) =>
    JSON.stringify({ v: 1, id: prepared.id, result: { signedTx, hash: keccak256(signedTx) } });
  const signed = await owner.signTransaction(tx);
  const hash = keccak256(signed);
  // An alternative valid low-s signature for identical fields has a distinct transaction hash.
  const alternate = await signAsync(keccak256(prepared.unsignedTx).slice(2), key.slice(2), {
    extraEntropy: new Uint8Array(32).fill(7),
  });
  const other = serializeTransaction(tx, {
    r: numberToHex(alternate.r, { size: 32 }),
    s: numberToHex(alternate.s, { size: 32 }),
    yParity: alternate.recovery,
  });
  assert.notEqual(hash, keccak256(other));
  return {
    state: () => state,
    options,
    posts,
    hash,
    restart: () => {
      sessionNumber++;
    },
    submit: (different = false) =>
      vaultAction(newSession(), {
        action: "submitVault",
        id: prepared.id,
        response: payload(different ? other : signed),
      }),
    check: () => vaultAction(newSession(), { action: "checkReceipt", hash }),
  };
}

test("retry after a dropped POST requires the exact signed hash and unchanged nonce after restart", async () => {
  const f = await journal();
  await assert.rejects(f.submit(), /saved transaction hash/);
  f.restart();
  await assert.rejects(f.submit(true), /already uses this nonce/);
  f.options.nonce = 1;
  await assert.rejects(f.submit(), /nonce changed/);
  assert.deepEqual(f.posts, [f.hash]);
  assert.deepEqual(await f.check(), { hash: f.hash, status: "pending", receipt: "missing" });
  assert.equal(f.state().vaultDrafts[0].uncertainHash, f.hash);
  f.options.nonce = 0;
  f.options.accepted = true;
  f.options.receipt = "success";
  assert.deepEqual(await f.submit(), { hash: f.hash, status: "confirmed" });
  assert.deepEqual(f.posts, [f.hash, f.hash]);
  assert.deepEqual(await getTxHistory(), [], "stealth submissions stay out of Activity");
  assert.equal(f.state().vaultDrafts.length, 0);
  assert.equal(f.state().submissions.length, 1);
  assert.equal(f.state().submissions[0].status, "confirmed");
});

test("manual receipt check resolves an interrupted submission and clears its recovery marker", async () => {
  const f = await journal();
  await assert.rejects(f.submit(), /saved transaction hash/);
  f.restart();
  f.options.receipt = "reverted";
  assert.deepEqual(await f.check(), { hash: f.hash, status: "reverted" });
  f.options.receipt = "missing";
  assert.deepEqual(
    await f.check(),
    { hash: f.hash, status: "reverted" },
    "a stale pending receipt read cannot downgrade a stored terminal outcome",
  );
  assert.equal(f.state().vaultDrafts.length, 0);
  assert.equal(f.state().submissions[0].status, "reverted");
  await assert.rejects(f.submit(), /fresh request/);
  assert.deepEqual(f.posts, [f.hash]);
});

test("ordinary durable nonce claim prevents a competing signed stealth registration from being posted", async () => {
  const f = await journal();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const m2 = withStorageLock(WALLET_SECRET_OPERATION_LOCK_KEY, async () => {
    await hold;
    await addTxToHistory({
      id: "ordinary-transfer",
      txHash: numberToHex(123, { size: 32 }),
      status: "pending",
      tx: { chainId: 11155111, from: owner.address, to: owner.address, nonce: 0, value: "0x1" },
      chainId: 11155111,
      chainName: "Sepolia",
      origin: "Send ETH",
      favicon: null,
      createdAt: 1,
      accountType: "localVault",
    });
  });
  const registration = f.submit();
  release();
  await m2;
  await assert.rejects(registration, /already uses this nonce/);
  assert.deepEqual(f.posts, []);
  assert.deepEqual(f.state().submissions, []);
  assert.deepEqual(
    (await getTxHistory()).map((x) => x.id),
    ["ordinary-transfer"],
  );
});

test("a known submission remains recoverable after a failed or missing receipt read", async () => {
  const f = await journal();
  f.options.accepted = true;
  f.options.receipt = "offline";
  await assert.rejects(f.submit(), /Receipt temporarily unavailable/);
  f.restart();
  assert.equal(f.state().vaultDrafts[0].uncertainHash, f.hash);
  f.options.receipt = "missing";
  assert.deepEqual(await f.check(), { hash: f.hash, status: "pending", receipt: "missing" });
  assert.equal(f.state().submissions[0].status, "pending");
  assert.deepEqual(await f.submit(), { hash: f.hash, status: "pending", receipt: "missing" });
  assert.equal(f.state().vaultDrafts[0]?.uncertainHash, f.hash);
  f.options.receipt = "success";
  assert.deepEqual(await f.check(), { hash: f.hash, status: "confirmed" });
  assert.deepEqual(f.posts, [f.hash, f.hash]);
  assert.equal(f.state().vaultDrafts.length, 0);
});

test("a saved registration reports its successful receipt before finality and settles without reposting", async () => {
  const f = await journal();
  f.options.accepted = true;
  f.options.receipt = "success";
  f.options.finalized = 3n;
  const mined = { hash: f.hash, status: "pending", receipt: "mined", execution: "success", blockNumber: "5" };
  assert.deepEqual(await f.submit(), { ...mined, finalizedBlock: "3" });
  f.restart();
  f.options.finalized = 4n;
  assert.deepEqual(await f.check(), { ...mined, finalizedBlock: "4" });
  assert.equal(f.state().vaultDrafts[0].uncertainHash, f.hash);
  f.options.finalized = 6n;
  assert.deepEqual(await f.check(), { hash: f.hash, status: "confirmed" });
  assert.equal(f.state().vaultDrafts.length, 0);
  assert.deepEqual(f.posts, [f.hash]);
});
