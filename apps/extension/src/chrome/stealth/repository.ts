import type { Hex } from "viem";
import { withStorageLock } from "../storage/lock";
import { assertSecureRpcConfigurationUrl } from "../network/rpcClient";
import { ANNOUNCER_START_BLOCK } from "./deployment";
import {
  assertFundedMatch,
  assertPendingScan,
  assertScanCursor,
  type FundedMatch,
  type PendingScan,
  type ScanCursor,
} from "./announcements";
import { assertPreparedStealthVaultRequest, type PreparedStealthVaultRequest } from "./vaultFlow";
import { assertSend, type PreparedSend } from "./send";
import { assertStealthSubmissions, type Submission } from "./submissions";
export type { Submission } from "./submissions";

import { assertPaymentProofs, type PaymentProof } from "./paymentProof";

export interface VaultDraft {
  accountId: string;
  session: string;
  networkId: string;
  request: PreparedStealthVaultRequest;
  ownDestination: boolean;
  uncertainHash?: Hex;
}

export interface StealthState {
  enabled: boolean;
  rpcUrl: string;
  networkId: string;
  startBlock: number | null;
  checkpoint: number | null;
  cursor: ScanCursor | null;
  pendingScan: PendingScan | null;
  matches: FundedMatch[];
  vaultDrafts: VaultDraft[];
  pendingSends: PreparedSend[];
  submissions: Submission[];
  paymentProofs?: PaymentProof[];
}

function newState(): StealthState {
  return {
    enabled: false,
    rpcUrl: "",
    networkId: "",
    startBlock: null,
    checkpoint: null,
    cursor: null,
    pendingScan: null,
    matches: [],
    vaultDrafts: [],
    pendingSends: [],
    submissions: [],
  };
}

export function validBlock(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= ANNOUNCER_START_BLOCK;
}

export function decodeStealthState(raw: unknown): StealthState {
  if (raw === undefined) return newState();
  const state = raw as StealthState;
  const invalid = () => {
    throw new Error("Invalid saved Stealth state");
  };
  if (
    !state ||
    typeof state !== "object" ||
    typeof state.enabled !== "boolean" ||
    typeof state.rpcUrl !== "string" ||
    typeof state.networkId !== "string" ||
    (state.enabled && (!state.rpcUrl || !state.networkId)) ||
    (state.startBlock !== null && !validBlock(state.startBlock)) ||
    (state.checkpoint !== null && !validBlock(state.checkpoint)) ||
    ![state.matches, state.vaultDrafts, state.pendingSends, state.submissions].every(Array.isArray)
  )
    invalid();
  if (state.rpcUrl) assertSecureRpcConfigurationUrl(state.rpcUrl);
  if (state.cursor !== null) assertScanCursor(state.cursor);
  if (state.pendingScan !== null) assertPendingScan(state.pendingScan);
  state.matches.forEach(assertFundedMatch);
  state.pendingSends.forEach(assertSend);
  for (const draft of state.vaultDrafts) {
    if (
      !draft ||
      !draft.accountId ||
      typeof draft.session !== "string" ||
      typeof draft.networkId !== "string" ||
      typeof draft.ownDestination !== "boolean" ||
      (draft.uncertainHash !== undefined && !/^0x[0-9a-f]{64}$/i.test(draft.uncertainHash))
    )
      invalid();
    assertPreparedStealthVaultRequest(draft.request);
  }
  assertStealthSubmissions(state.submissions);
  if (state.paymentProofs !== undefined) assertPaymentProofs(state.paymentProofs);
  return state;
}

export async function readStealthState() {
  return decodeStealthState((await chrome.storage.local.get("stealthV1")).stealthV1);
}

/** Mutators do no network work while the storage lock is held. A thrown check commits nothing. */
export function updateStealthState<T>(
  assertCurrent: () => void,
  mutate: (state: StealthState) => T,
) {
  return withStorageLock("local:stealthV1", async () => {
    const state = await readStealthState();
    assertCurrent();
    const result = mutate(state);
    decodeStealthState(state);
    assertCurrent();
    await chrome.storage.local.set({ stealthV1: state });
    return result;
  });
}
