import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { privateKeyToAccount } from "viem/accounts";
import { bytesToHex, decodeFunctionData, erc20Abi } from "viem";
import { accountBalances } from "../../src/components/Stealth/accountBalances";
import { messageRequest, verifyMessageReply } from "../../src/chrome/localVault/personalMessage";
import { assertPaymentProofs, paymentProof } from "../../src/chrome/stealth/paymentProof";
import type { PreparedSend } from "../../src/chrome/stealth/send";
import { valueAddressHoldings } from "../../src/components/Stealth/stealthPortfolioToken";
import PortfolioBalanceChart from "../../src/components/Portfolio/PortfolioBalanceChart";
import { AddressHoldings } from "../../src/components/Stealth/AddressHoldings";
import { activityRecords, type ActivityRecord } from "../../src/components/Stealth/activityModel";
import { StealthTransactionDetails } from "../../src/components/Stealth/StealthTransactionDetails";
import { AddressActivity } from "../../src/components/Stealth/AddressActivity";
import { quoteSwap, swapCall, SWAP_ROUTER, swapAbi } from "../../src/chrome/stealth/swap";
import { USDC, type Match } from "../../src/components/Stealth/model";
import { ThemeProvider } from "../../src/theme";
import type { Wallet, WalletState } from "../../src/components/Stealth/useStealthWallet";
import type { PortfolioToken } from "../../src/chrome/portfolio/api";
import type { StealthClient } from "../../src/chrome/stealth/rpc";

const signer = privateKeyToAccount(("0x" + "01".repeat(32)) as `0x${string}`);
const owner = "0x1111111111111111111111111111111111111111";
const hash = "0x" + "ab".repeat(32);
const match: Match = {
  account: owner,
  stealthAddress: signer.address,
  ephemeralPubKey: "0x02" + "11".repeat(32),
  metadata: "0xcc",
  transactionHash: hash,
  blockNumber: 100,
  logIndex: 3,
  balances: [
    { asset: "eth", amount: "10000000000000000" },
    { asset: USDC, amount: "10" },
  ],
};
test("Sepolia balance combines main and child units once and prices only the added balance", () => {
  const token = {
    contractAddress: "native",
    chainId: 11155111,
    decimals: 18,
    symbol: "ETH",
    balance: "0.5",
    priceUsd: 2000,
  } as PortfolioToken;
  const { combined, usd } = accountBalances(
    [match, match],
    [{ ...token, chainId: 1, balance: "123" }, token],
  );
  assert.equal(combined[0].amount, 510000000000000000n);
  assert.equal(combined[1].amount, 10n);
  assert.equal(accountBalances([match],[{...token,balance:"1e-18"}]).combined[0].amount, 10000000000000001n);
  assert.equal(accountBalances([match],[{...token,balance:"1"}]).combined[0].amount, 1010000000000000000n);
  assert.equal(usd, 20);
});
test("dapp personal_sign uses the exact bytes, signer, and offline request ID", async () => {
  const text = "Meet at 8\n東京";
  const rpc = JSON.stringify({
    id: 8,
    method: "personal_sign",
    params: [bytesToHex(new TextEncoder().encode(text)), signer.address],
  });
  const req = messageRequest(match, rpc, true);
  assert.equal(req.text, text);
  assert.equal(req.rpcId, 8);
  const sig = await signer.signMessage({ message: text });
  const response = JSON.stringify({ v: 1, id: req.id, result: { signature: sig } });
  assert.equal(await verifyMessageReply(req, response), sig);
  await assert.rejects(verifyMessageReply({ ...req, text: "different" }, response), /does not match/);
  await assert.rejects(verifyMessageReply({ ...req, id: "other" }, response), /signed response/);
  assert.throws(() => messageRequest({ ...match, stealthAddress: owner }, rpc, true));
  assert.throws(() => messageRequest(match, "x".repeat(4097), false));
});
test("exact input swap quotes bind recipient and worst acceptable price, with separate USDC approval", async () => {
  const wrapped = "0x2222222222222222222222222222222222222222";
  const client = {
    getChainId: async () => 11155111,
    getBlock: async () => ({ timestamp: 100n }),
    readContract: async ({ functionName }: { functionName: string }) =>
      ({ WETH: wrapped, getAmountsOut: [1000n, 2000n], allowance: 20n })[functionName],
  } as unknown as StealthClient;
  for (const sell of ["eth", "usdc"] as const) {
    const quote = await quoteSwap(client, signer.address, sell, "1000");
    assert.equal(quote.needsApproval, sell === "usdc");
    assert.equal(quote.minimum, "1990");
    assert.equal(quote.deadline, 1300);
    const intent = {
      ...quote,
      account: owner,
      stealthAddress: signer.address,
      ephemeralPubKey: match.ephemeralPubKey as `0x${string}`,
    };
    const call = swapCall({ ...intent, kind: "swap" });
    assert.equal(call.to, SWAP_ROUTER);
    const decoded = decodeFunctionData({ abi: swapAbi, data: call.data });
    assert.equal(decoded.args?.at(-2), signer.address);
    assert.equal(decoded.functionName, sell === "eth" ? "swapExactETHForTokens" : "swapExactTokensForETH");
    if (sell === "usdc") {
      const approval = swapCall({ ...intent, kind: "approve" });
      assert.equal(approval.to, USDC);
      assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: approval.data }).args, [SWAP_ROUTER, 1000n]);
    }
  }
});
test("child history keeps proof links in details and distinguishes received payments from announcements", () => {
  const transfer = "0x" + "ef".repeat(32);
  const state = {
    matches: [{ ...match, balances: [] }],
    pendingSends: [],
    withdrawals: [
      { account: owner, kind: "register", from: owner, hash: "0x" + "66".repeat(32), status: "confirmed" },
    ],
    receivedProofs: [{ address: match.stealthAddress, announcement: hash, transfers: [transfer] }],
  } as WalletState;
  const render = (address?: string) => renderToStaticMarkup(
    createElement(ThemeProvider, {
      fixedThemeId: "midnight",
      children: createElement(AddressActivity, { state, wallet: {} as Wallet, address }),
    }),
  );
  assert.match(render(signer.address), /Open transaction details for Received payment/);
  const details = (row: ActivityRecord, hidden = false) => renderToStaticMarkup(createElement(ThemeProvider, {
    fixedThemeId: "midnight",
    children: createElement(StealthTransactionDetails, {row, hidden, wallet: {} as Wallet, back() {}, enabled: true}),
  }));
  const received = () => activityRecords(state, [], signer.address)[0];
  const proofPage = details(received());
  for (const part of [hash + "#eventlog", transfer, "Public registry", "Log index"]) {
    assert(!render(signer.address).includes(part));
    assert(proofPage.includes(part));
  }
  assert(!proofPage.includes("Balance changes"));
  assert(proofPage.includes("Transaction summary"));
  assert(!render(signer.address).includes("Meta-address registration"));
  assert(render().includes("Meta-address registration"));
  state.receivedProofs![0].payment = { asset: "eth", amount: "420000000000000" };
  assert.match(details(received()), /Balance changes/);
  assert.match(details(received()), /\+0\.00042 ETH/);
  assert(!details(received(), true).includes("0.00042"));
  state.receivedProofs = [];
  state.matches = [match];
  assert.match(details(received()), /Announced/);
  assert(!details(received()).includes("Balance changes"));
  assert(!details(received()).includes("0.01 ETH"));
});

test("history preserves distinct payments and shows deltas only for completed transfers", () => {
  const secondHash = "0x" + "cd".repeat(32);
  const secondEvent = { transactionHash: secondHash, blockNumber: 105, logIndex: 1 };
  const state = {
    matches: [{ ...match, additionalAnnouncements: [secondEvent] }, { ...match, stealthAddress: owner, transactionHash: "0x" + "aa".repeat(32) }],
    withdrawals: [], pendingSends: [],
    receivedProofs: [{ address: signer.address, announcement: secondHash, transfers: [secondHash], payment: { asset: USDC, amount: "2000000" } }],
  } as WalletState;
  const history = {id: "payment", hash: secondHash, from: owner, to: signer.address, value: "13", plainTransfer: true,
    createdAt: 1000, completedAt: 1100, status: "success" as const, feeWei: "84000"};
  const rows = activityRecords(state, [history], signer.address);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kind, "received");
  assert.equal(rows[0].payment?.amount, "2000000");
  assert.equal(rows[0].timestamp, 1100);
  assert.equal(rows[0].feeWei, "84000");
  assert.equal(rows[1].status, "announced");
  assert.equal(activityRecords(state, []).length, 3);
  state.matches[0].additionalAnnouncements!.push({ ...secondEvent, logIndex: 2 });
  const repeatedLog = activityRecords(state, [], signer.address);
  assert.equal(repeatedLog.length, 3);
  assert.equal(repeatedLog.filter(row => row.payment).length, 1);
  for (const status of ["success", "pending", "failed"] as const) {
    const tx = {...history, hash: "0x" + "ae".repeat(32), from: signer.address, to: owner, status};
    const row = activityRecords(state, [tx], signer.address).find(r => r.hash === tx.hash)!;
    assert.equal(row.direction, status === "success" ? "send" : undefined);
    assert.equal(activityRecords(state, [{...tx, plainTransfer: false}], signer.address).find(r => r.hash === tx.hash)?.direction, undefined);
  }
});

test("only a confirmed send creates an amount-bearing proof and hash-only proofs remain readable", () => {
  const draft = {
    status: "confirmed", asset: "eth", amount: "42", stealthAddress: signer.address,
    steps: [{ hash: "0x" + "ea".repeat(32) }, { hash }], atomic: false,
  } as PreparedSend;
  const proof = paymentProof(draft)!;
  assert.deepEqual(proof.payment, { asset: "eth", amount: "42" });
  assertPaymentProofs([proof]);
  assertPaymentProofs([{ ...proof, payment: undefined }]);
  assert.equal(paymentProof({ ...draft, status: "pending" }), null);
  assert.throws(() => assertPaymentProofs([{ ...proof, payment: { asset: "eth", amount: "-1" } }]));
});

test("child Assets lists each Sepolia token with the portfolio row and respects hidden values", () => {
  const holdings = (hidden: boolean) => renderToStaticMarkup(createElement(ThemeProvider, {
    fixedThemeId: "midnight", children: createElement(AddressHoldings, { holdings: valueAddressHoldings(match.balances, []).holdings, hidden, send() {} }),
  }));
  const visible = holdings(false);
  for (const symbol of ["ETH", "USDC"]) assert(visible.includes("Open actions for " + symbol));
  assert(visible.includes("0.01 · Ethereum Sepolia"));
  assert(visible.includes("0.00001 · Ethereum Sepolia"));
  assert.equal(visible.match(/\$0\.00/g)?.length, 2);
  const hidden = holdings(true);
  assert(!hidden.includes("0.01 · Ethereum Sepolia"));
  assert(!hidden.includes("$0.00"));
});


test("stealth address USD totals use only its own balances and matching Sepolia quotes", () => {
  const native: PortfolioToken = {
    chainId: 11155111, contractAddress: "0x0000000000000000000000000000000000000000",
    name: "Ether", symbol: "ETH", decimals: 18, priceUsd: 2000,
    balance: "40", balanceFormatted: "40", valueUsd: 80000,
  };
  const usdc = { ...native, contractAddress: USDC.toLowerCase(), symbol: "USDC", decimals: 6, priceUsd: 1 };
  const balances: Match["balances"] = [{ asset: "eth", amount: "10000000000000000" }, { asset: USDC, amount: "2000000" }];
  const wrongChain = { ...native, chainId: 1 };
  const renderBalance = (portfolio: ReturnType<typeof valueAddressHoldings>, hidden = false) =>
    renderToStaticMarkup(createElement(ThemeProvider, { fixedThemeId: "midnight", children: createElement(PortfolioBalanceChart, {
      totalValueUsd: portfolio.totalUsd, address: signer.address, hideValue: hidden, loading: false, refreshTrigger: 0,
    }) }));
  const valued = valueAddressHoldings(balances, [wrongChain, native, usdc]);
  assert.deepEqual(valued.holdings.map(({ token }) => token.valueUsd), [20, 2]);
  assert.equal(valued.totalUsd, 22);
  assert.match(renderBalance(valued), /\$22\.00/);
  assert(!renderBalance(valued, true).includes("$22"));
  const partial = valueAddressHoldings(balances, [wrongChain, usdc]);
  assert.equal(partial.totalUsd, 2);
  assert.match(renderBalance(partial), /\$2\.00/);
  assert(!renderBalance(partial).includes("Partial total"));
  const unavailable = valueAddressHoldings(balances, [wrongChain, { ...usdc, priceUsd: 0 }]);
  assert.equal(unavailable.totalUsd, 0);
  assert.match(renderBalance(unavailable), /\$0\.00/);
  assert(!renderBalance(unavailable).includes("Price unavailable"));
  assert(!renderBalance(unavailable, true).includes("$0.00"));
  assert.match(renderBalance(valueAddressHoldings([], [])), /\$0\.00/);
  assert.equal(valueAddressHoldings([{asset: "eth", amount: "0"}], []).totalUsd, 0);
  const customAsset = "0x111111111111111111111111111111111111111a";
  const customBalance = [{asset: customAsset, amount: "1250"}] as Match["balances"];
  const raw = valueAddressHoldings(customBalance, [{ ...usdc, symbol: "CUSTOM" }]);
  assert.equal(raw.holdings[0].token.balanceFormatted, "1250 raw units");
  const custom = valueAddressHoldings(customBalance, [{
    ...usdc, contractAddress: customAsset.toUpperCase(), symbol: "CUSTOM", decimals: 3, priceUsd: 4,
  }]);
  assert.equal(custom.totalUsd, 5);
  assert.equal(custom.holdings[0].token.balanceFormatted, "1.25");
  assert.equal(custom.holdings[0].token.symbol, "CUSTOM");
});
