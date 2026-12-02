import { getAddress, TransactionReceiptNotFoundError } from "viem";
import { getAccounts } from "../accountStorage";
import { finishScanBatch, prepareScanBatch, refreshMatchBalances } from "./announcements";
import { ANNOUNCER_START_BLOCK, REGISTRY } from "./deployment";
import type { StealthClient } from "./rpc";
import type { Submission } from "./submissions";
import { validBlock } from "./repository";
import { publicScanBatch } from "./scanState";
import type { StealthSession } from "./session";

// A LocalVault profile is created offline. A locally confirmed registration is the
// first reliable on-chain marker for payments sent via that account's registry entry.
export async function firstScanBlock(
  client: StealthClient,
  owners: string[],
  submissions: Submission[],
) {
  let first = Infinity;
  for (const owner of new Set(owners.map((address) => address.toLowerCase()))) {
    const registration = submissions
      .filter(
        (row) =>
          row.account.toLowerCase() === owner && row.kind === "register" && row.status === "confirmed",
      )
      .sort((a, b) => a.nonce - b.nonce)[0];
    if (!registration) return ANNOUNCER_START_BLOCK;
    try {
      const receipt = await client.getTransactionReceipt({ hash: registration.hash });
      const block = Number(receipt.blockNumber);
      if (
        receipt.status !== "success" ||
        receipt.transactionHash.toLowerCase() !== registration.hash.toLowerCase() ||
        receipt.from.toLowerCase() !== owner ||
        receipt.to?.toLowerCase() !== REGISTRY.toLowerCase() ||
        !validBlock(block)
      )
        return ANNOUNCER_START_BLOCK;
      first = Math.min(block, first);
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return ANNOUNCER_START_BLOCK;
      throw error;
    }
  }
  return Number.isFinite(first) ? first : ANNOUNCER_START_BLOCK;
}

export async function scanAction(s: StealthSession, msg: Record<string, unknown>) {
  if (s.account.type !== "localVault" || s.account.stealthParentId) throw new Error("Select a LocalVault account to scan");
  const client = s.client();
  const { state } = s;
  if (msg.action === "rescan") {
    const start = msg.startBlock === undefined ? ANNOUNCER_START_BLOCK : msg.startBlock;
    if (!validBlock(start)) throw new Error("Invalid Sepolia rescan block");
    await s.update((next) => {
      if (next.pendingScan?.id !== state.pendingScan?.id || next.checkpoint !== state.checkpoint ||
          next.startBlock !== state.startBlock || JSON.stringify(next.cursor) !== JSON.stringify(state.cursor))
        throw new Error("Scan progress changed. Reopen the current scan before starting another search.");
      next.startBlock = start;
      next.checkpoint = null;
      next.pendingScan = null;
      next.cursor = null;
    });
  }
  if (msg.action === "refresh") {
    const match = state.matches.find(
      (m) =>
        m.account.toLowerCase() === s.address.toLowerCase() &&
        m.stealthAddress.toLowerCase() === String(msg.stealthAddress).toLowerCase(),
    );
    if (!match) throw new Error("Unknown stealth address for this account");
    const updated = await refreshMatchBalances(client, match);
    await s.update((next) => {
      const index = next.matches.findIndex(
        (m) => m.stealthAddress === match.stealthAddress && m.account === match.account,
      );
      if (index < 0 || JSON.stringify(next.matches[index]) !== JSON.stringify(match))
        throw new Error("Stealth match changed. Open it again to refresh.");
      next.matches[index] = updated;
    });
    return updated;
  }
  const pending = msg.action === "rescan" ? null : state.pendingScan;
  if (msg.action === "finishScan") {
    if (!pending || pending.id !== msg.id || typeof msg.response !== "string")
      throw new Error("Scan request changed");
    const owners = (await getAccounts())
      .filter((a) => a.type === "localVault" && !a.stealthParentId)
      .map((a) => getAddress(a.address));
    const matches = await finishScanBatch(client, pending, msg.response, owners, state.matches);
    await s.update((next) => {
      if (next.pendingScan?.id !== pending.id) throw new Error("Scan request changed");
      for (const match of matches) {
        const index = next.matches.findIndex(
          (m) => m.account === match.account && m.stealthAddress === match.stealthAddress,
        );
        const before = state.matches.find(
          (m) => m.account === match.account && m.stealthAddress === match.stealthAddress,
        );
        if (index >= 0 && JSON.stringify(next.matches[index]) !== JSON.stringify(before))
          throw new Error("A match was refreshed. Apply this scan response again.");
        if (index < 0) next.matches.push(match);
        else next.matches[index] = match;
      }
      next.cursor = pending.nextCursor;
      if (!pending.nextCursor) next.checkpoint = pending.endBlock;
      next.pendingScan = null;
    });
    if (!pending.nextCursor) return { done: true, throughBlock: pending.endBlock };
  } else if (pending) return publicScanBatch(pending);

  const next = await s.current();
  const start =
    next.checkpoint !== null
      ? next.checkpoint + 1
      : (next.startBlock ??
        next.cursor?.nextBlock ??
        (await firstScanBlock(
          client,
          (await getAccounts()).filter((a) => a.type === "localVault" && !a.stealthParentId).map((a) => a.address),
          next.submissions,
        )));
  const batch = await prepareScanBatch(client, start, next.cursor);
  if ("done" in batch) return batch;
  await s.update((latest) => {
    if (
      latest.pendingScan ||
      latest.startBlock !== next.startBlock ||
      latest.checkpoint !== next.checkpoint ||
      JSON.stringify(latest.cursor) !== JSON.stringify(next.cursor)
    )
      throw new Error("Scan changed. Reopen the current batch.");
    latest.startBlock ??= start;
    if (!batch.rows.length) {
      latest.cursor = batch.nextCursor;
      if (!batch.nextCursor) latest.checkpoint = batch.endBlock;
    } else {
      latest.pendingScan = batch;
    }
  });
  if (batch.rows.length) return publicScanBatch(batch);
  return batch.nextCursor
    ? { more: true, throughBlock: batch.throughBlock }
    : { done: true, throughBlock: batch.endBlock };
}
