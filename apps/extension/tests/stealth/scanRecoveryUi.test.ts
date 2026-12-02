import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Hex } from "viem";
import { decodeStealthState } from "../../src/chrome/stealth/repository";
import { walletStateView, type StealthSession } from "../../src/chrome/stealth/session";
import { Network } from "../../src/components/Stealth/Network";
import { Scan } from "../../src/components/Stealth/Scan";
import { SEPOLIA_ETHERSCAN_URL } from "../../src/constants/externalUrls";
import type { Wallet } from "../../src/components/Stealth/useStealthWallet";
import { ThemeProvider } from "../../src/theme";

test("reopening scan restores the saved request and resumes a consumed batch from its cursor", () => {
  const state = decodeStealthState(undefined);
  const cursor = { nextBlock: 6000001, endBlock: 6001000, afterLogIndex: -1, endHash: ("0x" + "ab".repeat(32)) as Hex };
  const request = { id: "batch", envelope: "saved-scan-envelope", throughBlock: 6000100 };
  state.pendingScan = { ...request, rows: [], startCursor: cursor, nextCursor: cursor, endBlock: cursor.endBlock, endHash: cursor.endHash };
  const address = "0x1111111111111111111111111111111111111111";
  const view = (type: "localVault" | "privateKey") => walletStateView({
    account: { type, id: "test" }, address, state, auth: { binding: "test" },
  } as StealthSession);
  const render = () => renderToStaticMarkup(createElement(ThemeProvider, {
    fixedThemeId: "midnight",
    children: createElement(Scan, { state: view("localVault"), wallet: { busy: false } as Wallet }),
  }));
  assert.deepEqual(view("localVault").pendingScan, request);
  assert.equal(view("privateKey").pendingScan, null);
  const pending = render();
  for (const text of [request.envelope, "Copy scan request", "Apply matches"]) assert(pending.includes(text));
  assert(!pending.includes("Scan now"));

  state.pendingScan = null;
  state.cursor = cursor;
  const interrupted = render();
  assert(interrupted.includes("Continue scan"));
  assert(interrupted.includes(cursor.nextBlock.toLocaleString()) && interrupted.includes(cursor.endBlock.toLocaleString()));
  assert(!interrupted.includes("Apply matches"));
  assert.equal(view("privateKey").hasMoreScanBlocks, false);
  state.cursor = null;
  const initial = render();
  assert(initial.includes("Scan now"));
  const [normal, advanced] = initial.split("<details");
  assert(!/First scan block|Start at a specific block|Search full history/.test(normal));
  assert(advanced.includes("Search older payments") && advanced.includes("Search full history"));
  assert(advanced.includes("block where the Sepolia announcement contract was deployed"));
  assert(advanced.includes('placeholder="Enter a Sepolia block number"'));
  assert.match(advanced, /<input\b[^>]*\bvalue=""/);
  const explorerLink = advanced.match(/<a\b[^>]*>View latest blocks on Sepolia Etherscan/);
  assert(explorerLink);
  assert(explorerLink[0].includes(`href="${SEPOLIA_ETHERSCAN_URL}/blocks"`));
  assert(explorerLink[0].includes('target="_blank"'));
  const config = renderToStaticMarkup(createElement(ThemeProvider, { fixedThemeId: "midnight",
    children: createElement(Network, {state: view("localVault"), wallet: {busy: false} as Wallet}) }));
  assert(config.includes("Sepolia RPC URL") && !config.includes("First scan block"));
  assert.match(config, /<input\b[^>]*type="url"/);
  assert.match(config, /aria-label="Hide RPC URL"/);
});
