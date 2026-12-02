import assert from "node:assert/strict";
import test from "node:test";
import type { Hex } from "viem";
import { decodeFunctionData, encodeAbiParameters } from "viem";
import runtimes from "./sepolia-runtime.json";
import vectors from "./sdk_vectors.json";
import { ANNOUNCER_START_BLOCK, REGISTRY, PINNED_TOKEN, registryAbi } from "../../src/chrome/stealth/deployment";
import { routeStealthMessage } from "../../src/chrome/background/stealthRouter";
import { classifyBackgroundMessage } from "../../src/chrome/background/messageAccessPolicy";

const local: Record<string, unknown> = {};
function memory(data: Record<string, unknown>) {
  return {
    async get(key: string | string[], callback?: (value: unknown) => void) {
      const result = Object.fromEntries(
        [key]
          .flat()
          .filter((k) => Object.hasOwn(data, k))
          .map((k) => [k, structuredClone(data[k])]),
      );
      callback?.(result);
      return result;
    },
    async set(value: Record<string, unknown>) {
      Object.assign(data, structuredClone(value));
    },
    async remove(keys: string | string[]) {
      for (const key of [keys].flat()) delete data[key];
    },
  };
}
Object.defineProperty(globalThis, "chrome", {
  configurable: true,
  value: {
    runtime: { sendMessage: async () => undefined },
    storage: {
      local: memory(local),
      sync: memory({}),
      session: memory({}),
      onChanged: { addListener() {} },
    },
  },
});

const { setCachedPasswordType, setCurrentSessionId } =
  await import("../../src/chrome/sessionCache");
const { decodeStealthState } = await import("../../src/chrome/stealth/repository");
const { getWalletLocalStorageKeysToRemove } =
  await import("../../src/chrome/storage/resetManifest");
const endpoint = "https://sa1-test.example.invalid/";
const account = {
  id: "vault-test",
  type: "localVault",
  address: "0x1111111111111111111111111111111111111111",
  createdAt: 1,
};
const meta = vectors.vectors[0].metaAddress as Hex;

function route(action: string, fields: Record<string, unknown> = {}, trusted = true): Promise<any> {
  return new Promise((resolve) =>
    routeStealthMessage(
      { type: "stealthWallet", action, accountId: account.id, ...fields },
      trusted,
      resolve,
    ),
  );
}

test("wallet-only route, RPC opt-in, deployment checks, explicit lookup and disable via the actual handlers", async (t) => {
  local.accounts = [account];
  setCachedPasswordType("master");
  setCurrentSessionId("sa1-regression");
  const methods: string[] = [];
  let chain = "0xaa36a7";
  let registry = runtimes.registry;
  let registeredKeys = meta;
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    assert.equal(String(url), endpoint);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    const request = JSON.parse(String(init.body));
    methods.push(request.method);
    let result: unknown;
    switch (request.method) {
      case "eth_chainId":
        result = chain;
        break;
      case "eth_getCode":
        result =
          request.params[0].toLowerCase() === REGISTRY.toLowerCase()
            ? registry
            : runtimes.announcer;
        break;
      case "eth_call":
        assert.equal(request.params[0].to.toLowerCase(), REGISTRY.toLowerCase());
        assert.deepEqual(decodeFunctionData({ abi: registryAbi, data: request.params[0].data }).args, [account.address, 1n]);
        result = encodeAbiParameters([{ type: "bytes" }], [registeredKeys]);
        break;
      case "eth_blockNumber":
        result = "0xabcdef";
        break;
      default:
        throw Error("Unexpected request " + request.method);
    }
    return Response.json({ jsonrpc: "2.0", id: request.id, result });
  });
  assert.equal(classifyBackgroundMessage("stealthWallet"), "wallet-ui");
  assert.equal(
    (await route("configure", { enabled: true, rpcUrl: endpoint }, false)).error,
    "Unauthorized",
  );
  assert.equal((await route("state")).data.enabled, false);
  for (const action of ["lookup", "registration", "scan", "refresh", "register", "withdraw"]) {
    assert.equal((await route(action, { recipient: account.address })).success, false);
  }
  assert.equal((await route("configure", { enabled: true, rpcUrl: "" })).success, false);
  assert.deepEqual(methods, []);
  chain = "0x1";
  assert.equal((await route("configure", { enabled: true, rpcUrl: endpoint })).success, false);
  assert.equal((await route("state")).data.enabled, false);
  chain = "0xaa36a7";
  registry = "0x00";
  assert.equal((await route("configure", { enabled: true, rpcUrl: endpoint })).success, false);
  registry = runtimes.registry;
  const configured = await route("configure", { enabled: true, rpcUrl: endpoint });
  assert.equal(configured.success, true, configured.error);
  assert.equal(configured.data.startBlock, null);
  const found = await route("lookup", { recipient: account.address });
  assert.equal(found.data.metaAddress, `st:eth:${meta}`);
  const registered = await route("registration", { recipient: REGISTRY });
  assert.equal(registered.data, `st:eth:${meta}`);
  registeredKeys = "0x";
  assert.deepEqual(await route("registration"), { success: true, data: null });
  assert.equal((await route("lookup", { recipient: account.address })).success, false);
  registeredKeys = "0x01";
  assert.equal((await route("registration")).success, false);
  chain = "0x1";
  assert.equal((await route("registration")).success, false);
  const off = await route("configure", { enabled: false });
  assert.equal(off.data.enabled, false);
  methods.length = 0;
  assert.equal((await route("lookup", { recipient: account.address })).success, false);
  assert.deepEqual(methods, []);
  assert.ok(getWalletLocalStorageKeysToRemove(local).includes("stealthV1"));
  assert.throws(() =>
    decodeStealthState({ ...(local.stealthV1 as object), pendingScan: { id: "wrong" } }),
  );
  assert.throws(() => decodeStealthState({ ...(local.stealthV1 as object), pendingSends: [{}] }));
  assert.equal(PINNED_TOKEN.address, "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
  assert.equal(PINNED_TOKEN.decimals, 6);
});

test("scan and endpoint settings handle free-tier HTTP and JSON-RPC failures through the real transport", async (t) => {
  setCachedPasswordType("master");
  setCurrentSessionId("stealth-rpc-errors");
  local.accounts = [account];
  local.stealthV1 = decodeStealthState(undefined);
  const start = ANNOUNCER_START_BLOCK;
  const end = start + 16;
  const key = "test-provider-key";
  const secretUrl = endpoint + key;
  const spans: number[][] = [];
  let failure: "internal" | "range" | "quota" | "access" = "internal";
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init.body));
    const ok = (result: unknown) => Response.json({ id, jsonrpc: "2.0", result });
    const fail = (status: number, code: number, message: string) =>
      Response.json({ id, jsonrpc: "2.0", error: { code, message: message + " " + secretUrl } }, { status });
    if (method === "eth_chainId") return ok("0xaa36a7");
    if (method === "eth_getCode") {
      if (failure === "internal") return fail(200, -32603, "Internal error");
      return ok(params[0].toLowerCase() === REGISTRY.toLowerCase() ? runtimes.registry : runtimes.announcer);
    }
    if (method === "eth_getBlockByNumber")
      return ok({ number: "0x" + end.toString(16), hash: "0x" + "11".repeat(32), transactions: [] });
    assert.equal(method, "eth_getLogs");
    const from = Number(BigInt(params[0].fromBlock)), to = Number(BigInt(params[0].toBlock));
    spans.push([from, to]);
    if (failure === "quota") return fail(429, -32005, "Too many requests");
    if (failure === "access") return fail(403, -32600, "Forbidden");
    if (to - from + 1 > 5) return fail(400, -32602, "block range too large");
    return ok([]);
  });
  const config = { enabled: true, rpcUrl: secretUrl, startBlock: start };
  const internal = await route("configure", config);
  assert.match(internal.error, /eth_getCode.*RPC -32603/);
  assert.doesNotMatch(internal.error, /test-provider-key|viem@/);
  assert.equal((await route("state")).data.enabled, false);
  failure = "range";
  assert.equal((await route("configure", config)).success, true);
  for (const [mode, message] of [["quota", /quota.*HTTP 429/], ["access", /API key.*HTTP 403/]] as const) {
    failure = mode;
    spans.length = 0;
    const failed = await route("scan");
    assert.match(failed.error, message);
    assert.ok(!failed.error.includes(key));
    assert.deepEqual(spans, [[start, start + 9]]);
    assert.equal((await route("state")).data.checkpoint, null);
  }
  failure = "range";
  spans.length = 0;
  assert.deepEqual((await route("scan")).data, { done: true, throughBlock: end });
  assert.deepEqual(spans, [[start, start + 9], [start, start + 4], [start + 5, start + 9],
    [start + 10, start + 14], [start + 15, end]]);
  assert.equal((await route("state")).data.checkpoint, end);
});

test("opt a matched address into the dapp picker, reject revoked prompts and deliver the exact approved message once", async () => {
  const { IDBFactory, IDBKeyRange } = await import("fake-indexeddb");
  const { privateKeyToAccount } = await import("viem/accounts");
  const { setCachedVaultKey } = await import("../../src/chrome/sessionCache");
  const { pinnedSignatureRequest } = await import("../../src/chrome/requests/pinnedRequest");
  const { setTabAccount } = await import("../../src/chrome/accountStorage");
  const origin = "https://example.invalid";
  Object.assign(globalThis, {indexedDB:new IDBFactory(),IDBKeyRange});
  Object.assign(chrome,{tabs:{get:async()=>({url:origin})}});
  Object.keys(local).forEach(k=>delete local[k]);
  setCachedVaultKey(await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]));
  setCachedPasswordType("master");
  setCurrentSessionId("address-test");
  const v=vectors.vectors[0];
  const signer=privateKeyToAccount(v.stealthPrivateKey as Hex);
  local.accounts=[account];
  const state=decodeStealthState(undefined);
  local.stealthV1={...state,matches:[{account:account.address,stealthAddress:v.stealthAddress,ephemeralPubKey:v.ephemeralPublicKey,
    metadata:v.viewTag,viewTag:Number(v.viewTag),balances:[],blockNumber:ANNOUNCER_START_BLOCK,transactionHash:"0x"+"22".repeat(32),logIndex:0}]};
  const added=await route("enableAddressForDapps",{stealthAddress:v.stealthAddress});
  assert.equal(added.success,true,added.error);
  const child=(local.accounts as any[])[1];
  assert.equal(child.stealthParentId,account.id);
  await setTabAccount(3,child.id);
  const pending=pinnedSignatureRequest(child,{id:"s1",chainName:"Sepolia",origin,senderOrigin:origin,tabId:3,frameId:0,favicon:null,timestamp:Date.now(),signature:{method:"personal_sign",params:["Hello",signer.address],chainId:11155111}});
  local.pendingSignatureRequests=[pending];
  const fields={accountId:child.id,sigId:pending.id};
  assert.equal((await route("prepareDappMessage",fields)).success,false);
  local.dappPermissions={[origin]:{origin,approvedAt:1,lastConnectedAt:1,hostname:"example.invalid"}};
  const ready=await route("prepareDappMessage",fields);
  assert.equal(ready.success,true,ready.error);
  const envelope=JSON.parse(ready.data.envelope);
  assert.equal(envelope.params.from,signer.address);
  const signature=await signer.signMessage({message:"Hello"});
  const response=JSON.stringify({v:1,id:envelope.id,result:{signature}});
  await setTabAccount(3,account.id);
  assert.equal((await route("submitDappMessage",{...fields,response})).success,false);
  assert.equal(local["sigResult:s1"],undefined);
  await setTabAccount(3,child.id);
  const delivered=await route("submitDappMessage",{...fields,response});
  assert.equal(delivered.success,true,delivered.error);
  assert.deepEqual((local["sigResult:s1"] as any).result,{success:true,signature});
  assert.deepEqual(local.pendingSignatureRequests,[]);
  assert.equal((await route("submitDappMessage",{...fields,response})).success,false);
});
