import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory, IDBKeyRange, IDBObjectStore } from "fake-indexeddb";
import fixture from "./go-transfer.json";
import { keccak256, parseTransaction, serializeTransaction, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { PendingTxRequest } from "../../src/chrome/requests/pendingTxStorage";

// Well-known test-only keys (anvil defaults). Never hold real funds.
const vaultKey = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const otherKey = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const from = vaultKey.address;
const gasOverrides = { gasLimit: "25200", maxFeePerGas: "30000000000", maxPriorityFeePerGas: "1500000000" };

const pending = {
  id: "lv-request",
  tx: { from, to: "0x2222222222222222222222222222222222222222", chainId: 11155111, value: "0x2386f26fc10000", data: "0x" },
  origin: "Send ETH",
  favicon: null,
  chainName: "Sepolia",
  timestamp: 1,
  trustedInternal: true,
  accountId: "lv-account",
  accountAddress: from.toLowerCase(),
  accountType: "localVault",
} satisfies PendingTxRequest;

function storageArea(values: Record<string, unknown>) {
  return {
    // Supports both the promise form and the callback form used by session/storage.ts.
    async get(keys?: string | string[] | null, callback?: (items: Record<string, unknown>) => void) {
      const list = keys == null ? Object.keys(values) : [keys].flat();
      const items = Object.fromEntries(list.filter((k) => k in values).map((k) => [k, structuredClone(values[k])]));
      callback?.(items);
      return items;
    },
    async set(next: Record<string, unknown>) { Object.assign(values, structuredClone(next)); },
    async remove(keys: string | string[]) { for (const k of [keys].flat()) delete values[k]; },
  };
}

const local: Record<string, unknown> = {};
const session: Record<string, unknown> = {};
const sync: Record<string, unknown> = {};
const rpcCalls: string[] = [];
let chainId: string;
let onBroadcast: (raw: string) => Promise<{ result?: string; error?: { code: number; message: string } }>;
let onPromptRemoved: (() => void) | undefined;
const polls: unknown[][] = [];
const poll = (...args: [string, string, number]) => { polls.push(args); };

function reset(overrides: Partial<PendingTxRequest> = {}) {
  for (const area of [local, session, sync]) for (const k of Object.keys(area)) delete area[k];
  rpcCalls.length = 0;
  polls.length = 0;
  onPromptRemoved = undefined;
  chainId = "0xaa36a7";
  onBroadcast = async raw => ({ result: keccak256(raw as Hex) });
  setCachedPasswordType("master");
  setCurrentSessionId("unlocked");
  local.accounts = [{ id: "lv-account", type: "localVault", address: from.toLowerCase(), createdAt: 1 }];
  local.pendingTxRequests = [{ ...pending, ...overrides }];
}

// Install before importing: the session-storage shim detects the native API at load.
Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange });
Object.defineProperty(globalThis, "chrome", {
  configurable: true,
  value: {
    storage: { local: storageArea(local), session: storageArea(session), sync: storageArea(sync), onChanged: { addListener() {} } },
    runtime: { async sendMessage() {}, lastError: undefined },
    tabs: { async get() { return { url: "https://dapp.example/" }; } },
    action: { async setBadgeText() { onPromptRemoved?.(); }, async setBadgeBackgroundColor() {} },
  },
});
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_url, init) => {
  assert.equal(init?.redirect, "error");
  assert.equal(init?.credentials, "omit");
  const req = JSON.parse(String(init.body));
  rpcCalls.push(req.method);
  const payload = req.method === "eth_sendRawTransaction" ? await onBroadcast(req.params[0])
    : { result: req.method === "eth_chainId" ? chainId : req.method === "eth_getTransactionCount" ? "0x3" : null };
  return Response.json({ jsonrpc: "2.0", id: req.id, ...payload });
};
test.after(() => { globalThis.fetch = originalFetch; });

const { handlePrepareLocalVaultTransaction, handleSubmitLocalVaultResponse } = await import(
  "../../src/chrome/localVault/transactionExecution"
);
const { setCachedPasswordType, setCurrentSessionId } = await import("../../src/chrome/sessionCache");
const { setAuthSessionHardExpiry } = await import("../../src/chrome/session/inMemoryExpiry");
const { beginDappOriginRevocation, finishDappOriginRevocation } = await import("../../src/chrome/requests/pendingRequestLifecycle");
const { addTxToHistory, getTxById, getPendingConfirmationTxs, clearTxHistory, clearTxHistoryForAddresses } = await import("../../src/chrome/txHistoryStorage");
const { clearHistoryDatabase } = await import("../../src/chrome/history/database");
const { resumePendingPollers } = await import("../../src/chrome/forceInclusion/receiptPolling");
const { recoverLocalVaultResult } = await import("../../src/chrome/localVault/resultJournal");
const { localVaultRpc } = await import("../../src/chrome/localVault/broadcast");
test.beforeEach(async () => { await clearHistoryDatabase(); });

const storedKey = `localVaultRequest:${pending.id}`;

test("prepare builds the exact unsigned request from the pending nonce and reviewed gas", async () => {
  reset();
  const result = await handlePrepareLocalVaultTransaction(pending.id, gasOverrides);
  assert.equal(result.success, true, JSON.stringify(result));
  const envelope = JSON.parse((result as { envelope: string }).envelope);
  assert.equal(envelope.method, "signTransaction");
  assert.equal(envelope.params.chainId, 11155111);
  assert.equal(envelope.params.from.toLowerCase(), from.toLowerCase());
  const tx = parseTransaction(envelope.params.tx);
  assert.equal(tx.type, "eip1559");
  assert.equal(tx.nonce, 3);
  assert.equal(tx.to, pending.tx.to);
  assert.equal(tx.value, 10_000_000_000_000_000n);
  assert.equal(tx.gas, 25_200n);
  assert.equal(tx.maxFeePerGas, 30_000_000_000n);
  assert.equal(tx.maxPriorityFeePerGas, 1_500_000_000n);
  assert.equal((session[storedKey] as { id: string }).id, envelope.id);
  assert.deepEqual(rpcCalls, ["eth_getTransactionCount"]);
});

test("prepare refuses without reviewed gas, outside M1 policy, or for another account type", async () => {
  reset();
  assert.deepEqual(await handlePrepareLocalVaultTransaction(pending.id), { success: false, error: "Gas fees are not ready yet" });
  assert.match((await handlePrepareLocalVaultTransaction(pending.id, { ...gasOverrides, gasLimit: "20999" }) as { error: string }).error, /at least 21000/);
  reset({ tx: { ...pending.tx, chainId: 1 } });
  assert.match((await handlePrepareLocalVaultTransaction(pending.id, gasOverrides) as { error: string }).error, /Sepolia/);
  reset({ tx: { ...pending.tx, data: "0xa9059cbb" } });
  assert.match((await handlePrepareLocalVaultTransaction(pending.id, gasOverrides) as { error: string }).error, /plain ETH/);
  reset({ accountType: "impersonator" });
  assert.match((await handlePrepareLocalVaultTransaction(pending.id, gasOverrides) as { error: string }).error, /not pinned to a LocalVault/);
  assert.deepEqual(rpcCalls, []);
  assert.equal(session[storedKey], undefined);
});

async function preparedRequest() {
  reset();
  const result = await handlePrepareLocalVaultTransaction(pending.id, gasOverrides);
  const envelope = JSON.parse((result as { envelope: string }).envelope);
  return { id: envelope.id as string, unsignedTx: envelope.params.tx as Hex };
}

async function responseFor(id: string, unsignedTx: Hex, signer = vaultKey) {
  const signedTx = await signer.signTransaction(parseTransaction(unsignedTx) as never);
  return JSON.stringify({ v: 1, id, result: { signedTx, hash: keccak256(signedTx) } });
}

function assertNothingBroadcast() {
  assert.equal((local.pendingTxRequests as unknown[]).length, 1, "pending request must remain");
  assert.equal(rpcCalls.includes("eth_sendRawTransaction"), false);
}

test("submit refuses when no request was prepared", async () => {
  reset();
  const { unsignedTx } = await preparedRequest();
  delete session[storedKey];
  const result = await handleSubmitLocalVaultResponse(pending.id, await responseFor("x", unsignedTx));
  assert.match((result as { error: string }).error, /Request expired/);
  assertNothingBroadcast();
});

test("ordinary transfer preparation and final submit both honor a separate stealth nonce claim", async () => {
  const {id, unsignedTx} = await preparedRequest();
  local.stealthV1 = {submissions: [{account: from, from, nonce: 3, kind: "register", status: "pending", hash: keccak256("0x1234")}]};
  const fresh = await handlePrepareLocalVaultTransaction(pending.id, gasOverrides);
  assert.ok(!fresh.success);
  assert.match(fresh.error, /already uses this nonce/);
  const stale = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, unsignedTx));
  assert.ok(!stale.success);
  assert.match(stale.error, /already uses this nonce/);
  assertNothingBroadcast();
  assert.equal(await getTxById(pending.id), null);
});

test("submit refuses a response for a different request id", async () => {
  const { unsignedTx } = await preparedRequest();
  const result = await handleSubmitLocalVaultResponse(pending.id, await responseFor("someotherid", unsignedTx));
  assert.match((result as { error: string }).error, /different request/);
  assertNothingBroadcast();
});

test("submit refuses a signature from another key and a changed transaction", async () => {
  const { id, unsignedTx } = await preparedRequest();
  let result = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, unsignedTx, otherKey));
  assert.match((result as { error: string }).error, /different address/);
  const changed = serializeTransaction({ ...parseTransaction(unsignedTx), value: 1n } as never);
  result = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, changed));
  assert.match((result as { error: string }).error, /does not match the requested transaction/);
  assertNothingBroadcast();
});

test("submit refuses garbage and vault error responses", async () => {
  const { id } = await preparedRequest();
  assert.match((await handleSubmitLocalVaultResponse(pending.id, "hello") as { error: string }).error, /not valid JSON/);
  const rejected = JSON.stringify({ v: 1, id, error: { code: "rejected", message: "User rejected the request" } });
  assert.match((await handleSubmitLocalVaultResponse(pending.id, rejected) as { error: string }).error, /User rejected/);
  assertNothingBroadcast();
});

test("submit refuses when the account nonce moved and drops the stale request", async () => {
  const { id, unsignedTx } = await preparedRequest();
  (session[storedKey] as { nonce: number }).nonce = 2; // chain now reports 3
  const result = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, unsignedTx));
  assert.match((result as { error: string }).error, /nonce changed/);
  assert.equal(session[storedKey], undefined, "stale request is dropped");
  assertNothingBroadcast();
});

test("Go-signed response completes prepare, broadcast, receipt handoff and provider result", async t => {
  const { from } = fixture.request.params;
  reset({ accountAddress: from, tx: { ...pending.tx, from } });
  local.accounts = [{ id: pending.accountId, type: "localVault", address: from }];
  t.mock.method(crypto, "getRandomValues", (bytes: Uint8Array) => bytes.fill(0));
  const prepared = await handlePrepareLocalVaultTransaction(pending.id, gasOverrides);
  assert.ok(prepared.success);
  assert.deepEqual(JSON.parse(prepared.envelope), fixture.request);
  let sent: string | undefined;
  let beforeSend: Awaited<ReturnType<typeof getTxById>> = null;
  onBroadcast = async raw => {
    sent = raw;
    beforeSend = await getTxById(pending.id);
    return { result: fixture.response.result.hash };
  };
  const result = await handleSubmitLocalVaultResponse(pending.id, JSON.stringify(fixture.response), poll);
  const hash = fixture.response.result.hash;
  assert.equal(sent, fixture.response.result.signedTx);
  assert.deepEqual(result, { success: true, txHash: hash });
  assert.deepEqual(local.pendingTxRequests, []);
  assert.equal(session[storedKey], undefined);
  assert.deepEqual((local[`txResult:${pending.id}`] as {result: unknown}).result, result);
  assert.deepEqual(polls, [[pending.id, hash, pending.tx.chainId]]);
  assert.ok(beforeSend);
  assert.equal((beforeSend as {txHash?: string}).txHash, hash);
  assert.equal((beforeSend as {broadcastUncertain?: boolean}).broadcastUncertain, true);
  const [row] = await getPendingConfirmationTxs();
  assert.equal(row.tx.nonce, 3);
  assert.equal(row.tx.maxFeePerGas, gasOverrides.maxFeePerGas);
  assert.equal(row.accountId, pending.accountId);
  assert.equal(row.broadcastUncertain, false);
  assert.equal(row.localVaultResultPending, undefined);
});

test("an agent session cannot prepare or submit, and the wrong RPC chain cannot broadcast", async () => {
  const { id, unsignedTx } = await preparedRequest();
  const response = await responseFor(id, unsignedTx);
  setCachedPasswordType("agent");
  assert.match((await handlePrepareLocalVaultTransaction(pending.id, gasOverrides) as {error:string}).error, /master/);
  assert.match((await handleSubmitLocalVaultResponse(pending.id, response) as {error:string}).error, /master/);
  setCachedPasswordType("master");
  chainId = "0x1";
  assert.match((await handleSubmitLocalVaultResponse(pending.id, response) as {error:string}).error, /not on Sepolia/);
  assertNothingBroadcast();
});

test("an older prepared envelope and an envelope from another master session require fresh review", async () => {
  const { id, unsignedTx } = await preparedRequest();
  const response = await responseFor(id, unsignedTx);
  setCurrentSessionId("new-master-session");
  assert.match((await handleSubmitLocalVaultResponse(pending.id, response) as {error:string}).error, /Request expired/);
  delete (session[storedKey] as {sessionBinding?: string}).sessionBinding;
  assert.match((await handleSubmitLocalVaultResponse(pending.id, response) as {error:string}).error, /Request expired/);
  assertNothingBroadcast();
});

test("an authority refusal at the secure transport's final dispatch gate never sends bytes", async () => {
  reset();
  const rpc = await localVaultRpc(pending.tx.chainId, () => { throw new Error("Wallet session changed"); });
  await assert.rejects(rpc.broadcast(fixture.response.result.signedTx as Hex, fixture.response.result.hash as Hex), /Wallet session changed/);
  assertNothingBroadcast();
});

for (const transition of ["expiry", "account removal", "origin revocation", "session replacement"] as const) {
  test(`final gate sees ${transition} during pending-request cleanup`, async () => {
    const origin = "https://dapp.example";
    reset({ trustedInternal: undefined, tabId: 10, origin, senderOrigin: origin });
    local.dappPermissions = { [origin]: { origin } };
    const prepared = await handlePrepareLocalVaultTransaction(pending.id, gasOverrides);
    assert.ok(prepared.success);
    const { id, params } = JSON.parse(prepared.envelope);
    onPromptRemoved = () => {
      if (transition === "expiry") setAuthSessionHardExpiry(Date.now() - 1);
      if (transition === "account removal") local.accounts = [];
      if (transition === "session replacement") setCurrentSessionId("another-session");
      if (transition === "origin revocation") {
        beginDappOriginRevocation(origin);
        finishDappOriginRevocation(origin);
      }
    };
    const result = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, params.tx), poll);
    assert.equal(result.success, false);
    assert.deepEqual((local[`txResult:${pending.id}`] as {result: unknown}).result, result);
    assert.equal(rpcCalls.includes("eth_sendRawTransaction"), false);
    assert.equal((await getTxById(pending.id))?.status, "failed");
    assert.deepEqual(await getPendingConfirmationTxs(), []);
  });
}

test("two request IDs with one pending nonce produce one POST even with a lagging RPC", async () => {
  const { id, unsignedTx } = await preparedRequest();
  const second = { ...pending, id: "another-request", tx: { ...pending.tx, value: "0x1" } };
  local.pendingTxRequests = [pending, second];
  const prepared = await handlePrepareLocalVaultTransaction(second.id, gasOverrides);
  assert.ok(prepared.success);
  const other = JSON.parse(prepared.envelope);
  const responses = await Promise.all([responseFor(id, unsignedTx), responseFor(other.id, other.params.tx)]);
  const release = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  onBroadcast = async raw => {
    entered.resolve();
    await release.promise;
    return { result: keccak256(raw as Hex) };
  };
  const first = handleSubmitLocalVaultResponse(pending.id, responses[0], poll);
  await entered.promise;
  await clearTxHistory();
  const competing = await handleSubmitLocalVaultResponse(second.id, responses[1], poll);
  release.resolve();
  assert.equal((await first).success, true);
  assert.ok(!competing.success);
  assert.match(competing.error, /submission.*in progress/);
  const blocked = await handleSubmitLocalVaultResponse(second.id, responses[1], poll);
  assert.ok(!blocked.success);
  assert.match(blocked.error, /already uses this nonce/);
  assert.equal(rpcCalls.filter(m => m === "eth_sendRawTransaction").length, 1);
  assert.deepEqual(local.pendingTxRequests, [second]);
});

for (const scope of ["all accounts", "selected accounts"] as const) {
  test(`clearing history for ${scope} preserves an uncertain LocalVault nonce`, async () => {
    const { id, unsignedTx } = await preparedRequest();
    const second = { ...pending, id: "prepared-before-clear", tx: { ...pending.tx, value: "0x1" } };
    local.pendingTxRequests = [pending, second];
    const prepared = await handlePrepareLocalVaultTransaction(second.id, gasOverrides);
    assert.ok(prepared.success);
    const envelope = JSON.parse(prepared.envelope);
    const secondResponse = await responseFor(envelope.id, envelope.params.tx);

    onBroadcast = async () => { throw new TypeError("connection closed"); };
    const first = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, unsignedTx), poll);
    assert.ok(first.success);
    await addTxToHistory({
      ...pending,
      id: "settled-localvault",
      tx: { ...pending.tx, nonce: 2 },
      chainId: pending.tx.chainId,
      createdAt: 0,
      status: "success",
      txHash: fixture.response.result.hash,
    });
    await addTxToHistory({
      ...pending,
      id: "undelivered-localvault",
      chainId: pending.tx.chainId,
      createdAt: 0,
      status: "failed",
      localVaultResultPending: true,
    });

    if (scope === "all accounts") await clearTxHistory();
    else await clearTxHistoryForAddresses([from]);

    const prepareAgain = await handlePrepareLocalVaultTransaction(second.id, gasOverrides);
    assert.ok(!prepareAgain.success);
    assert.match(prepareAgain.error, /already uses this nonce/);
    const submitAgain = await handleSubmitLocalVaultResponse(second.id, secondResponse, poll);
    assert.ok(!submitAgain.success);
    assert.match(submitAgain.error, /already uses this nonce/);
    assert.equal(rpcCalls.filter(method => method === "eth_sendRawTransaction").length, 1);
    const row = await getTxById(pending.id);
    assert.equal(row?.txHash, first.txHash);
    assert.equal(row?.broadcastUncertain, true);
    assert.equal(await getTxById("settled-localvault"), null);
    assert.equal((await getTxById("undelivered-localvault"))?.localVaultResultPending, true);
  });
}

for (const outcome of ["underpriced", "disconnect", "wrong hash", "already known", "upstream error"] as const) {
  test(`raw RPC outcome: ${outcome}`, async () => {
    const { id, unsignedTx } = await preparedRequest();
    onBroadcast = async () => {
      if (outcome === "disconnect") throw new TypeError("connection closed");
      if (outcome === "wrong hash") return { result: `0x${"11".repeat(32)}` };
      const message = outcome === "underpriced" ? "replacement transaction underpriced" : outcome;
      return { error: { code: -32000, message } };
    };
    const text = await responseFor(id, unsignedTx);
    const result = await handleSubmitLocalVaultResponse(pending.id, text, poll);
    const row = await getTxById(pending.id);
    assert.equal(rpcCalls.filter(m => m === "eth_sendRawTransaction").length, 1);
    assert.equal(result.success, outcome !== "underpriced");
    assert.equal(row?.status, outcome === "underpriced" ? "failed" : "pending");
    assert.equal(row?.txHash, outcome === "underpriced" ? undefined : JSON.parse(text).result.hash);
    assert.equal(row?.broadcastUncertain, ["disconnect", "wrong hash", "upstream error"].includes(outcome));
    assert.deepEqual((local[`txResult:${pending.id}`] as {result:unknown}).result, result);
  });
}

test("a failed journal insertion leaves the prompt retryable and sends nothing", async t => {
  const { id, unsignedTx } = await preparedRequest();
  t.mock.method(IDBObjectStore.prototype, "put", () => { throw new Error("storage unavailable"); });
  const result = await handleSubmitLocalVaultResponse(pending.id, await responseFor(id, unsignedTx), poll);
  assert.deepEqual(result, { success: false, error: "storage unavailable" });
  assertNothingBroadcast();
  assert.ok(session[storedKey]);
});

test("post-send storage loss leaves a pollable hash and replays the caller result after restart", async t => {
  const { id, unsignedTx } = await preparedRequest();
  const response = await responseFor(id, unsignedTx);
  const orig = chrome.storage.local.set.bind(chrome.storage.local);
  t.mock.method(chrome.storage.local, "set", async (fields: Record<string, unknown>) => {
    if (`txResult:${pending.id}` in fields) throw new Error("storage unavailable");
    return orig(fields);
  });
  onBroadcast = async raw => {
    t.mock.method(IDBObjectStore.prototype, "put", () => { throw new Error("storage unavailable"); });
    return { result: keccak256(raw as Hex) };
  };
  const result = await handleSubmitLocalVaultResponse(pending.id, response, poll);
  assert.equal(result.success, true);
  assert.equal(local[`txResult:${pending.id}`], undefined);
  const [row] = await getPendingConfirmationTxs();
  assert.equal(row.txHash, JSON.parse(response).result.hash);
  assert.equal(row.broadcastUncertain, true);
  assert.equal(row.localVaultResultPending, true);
  t.mock.restoreAll();
  await recoverLocalVaultResult(pending.id);
  assert.deepEqual((local[`txResult:${pending.id}`] as {result:unknown}).result, result);
  assert.equal((await getTxById(pending.id))?.localVaultResultPending, undefined);
  assert.equal(rpcCalls.filter(m => m === "eth_sendRawTransaction").length, 1);
});

test("worker startup fails an interrupted journal with its review still pending", async () => {
  await preparedRequest();
  await addTxToHistory({ ...pending, accountType: "localVault", status: "pending", chainId: pending.tx.chainId,
    createdAt: pending.timestamp, txHash: fixture.response.result.hash, localVaultResultPending: true, broadcastUncertain: true });
  await resumePendingPollers();
  const row = await getTxById(pending.id);
  assert.equal(row?.status, "failed");
  assert.equal(row?.txHash, undefined);
  assert.equal(row?.localVaultResultPending, undefined);
  assert.deepEqual(local.pendingTxRequests, []);
  assert.equal(session[storedKey], undefined);
  assert.deepEqual((local[`txResult:${pending.id}`] as {result:unknown}).result, { success: false, error: row?.error });
  assert.equal(rpcCalls.includes("eth_sendRawTransaction"), false);
});
