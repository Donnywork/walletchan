import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  AbiDecodingDataSizeTooSmallError,
  AbiDecodingZeroDataError,
  erc20Abi,
  keccak256,
  type Address,
} from "viem";
import { parseScanMatches } from "../localVault/stealthScan";
import { assertStealthDeployments, PINNED_TOKEN } from "./deployment";
import { verifySnapshot, restoreMatchedRow } from "./announcementLogs";
import {
  assertFundedMatch,
  assertPendingScan,
  tokenHint,
  type FundedMatch,
  type PendingScan,
  type ScanRow,
} from "./scanState";
import type { StealthClient } from "./rpc";

export { prepareScanBatch } from "./announcementLogs";
export {
  assertScanCursor,
  assertFundedMatch,
  assertPendingScan,
  type ScanCursor,
  type PendingScan,
  type FundedMatch,
  type ScanRow,
} from "./scanState";

function unreadableToken(error: unknown) {
  return (
    error instanceof BaseError &&
    Boolean(
      error.walk(
        (cause) =>
          cause instanceof ContractFunctionRevertedError ||
          cause instanceof ContractFunctionZeroDataError ||
          cause instanceof AbiDecodingDataSizeTooSmallError ||
          cause instanceof AbiDecodingZeroDataError,
      ),
    )
  );
}
async function balances(
  client: StealthClient,
  match: ScanRow & { additionalAnnouncements?: ScanRow[] },
  blockNumber: bigint,
): Promise<FundedMatch["balances"]> {
  const owner = match.stealthAddress;
  const readToken = (token: Address) =>
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
      blockNumber,
    });
  const [eth, usdc] = await Promise.all([
    client.getBalance({ address: owner, blockNumber }),
    readToken(PINNED_TOKEN.address),
  ]);
  const amounts: FundedMatch["balances"] = [];
  if (eth > 0n) amounts.push({ asset: "eth", amount: eth.toString() });
  if (usdc > 0n) amounts.push({ asset: PINNED_TOKEN.address, amount: usdc.toString() });
  const hints = new Set<Address>();
  for (const row of [match, ...(match.additionalAnnouncements ?? [])]) {
    const hinted = tokenHint(row.metadata);
    if (hinted && hinted !== PINNED_TOKEN.address) hints.add(hinted);
  }
  for (const hinted of hints) {
    try {
      const amount = await readToken(hinted);
      if (amount > 0n) amounts.push({ asset: hinted, amount: amount.toString() });
    } catch (err) {
      if (!unreadableToken(err)) throw err;
    }
  }
  return amounts;
}

export async function refreshMatchBalances(
  client: StealthClient,
  match: FundedMatch,
): Promise<FundedMatch> {
  assertFundedMatch(match);
  await assertStealthDeployments(client);
  return {
    ...match,
    balances: await balances(client, match, await client.getBlockNumber({ cacheTime: 0 })),
  };
}

export async function finishScanBatch(
  client: StealthClient,
  batch: PendingScan,
  responseText: string,
  allowedOwners: readonly Address[],
  known: readonly FundedMatch[] = [],
): Promise<FundedMatch[]> {
  assertPendingScan(batch);
  const matches = parseScanMatches(responseText, batch.id, batch.rows, allowedOwners);
  await assertStealthDeployments(client);
  await verifySnapshot(client, batch.endBlock, batch.endHash);
  const result: FundedMatch[] = [];
  const byAddress = new Map(batch.rows.map((row) => [row.stealthAddress.toLowerCase(), row]));
  let balanceBlock: bigint | undefined;
  for (const match of matches) {
    let row = byAddress.get(match.stealthAddress.toLowerCase())!;
    const previous = known.find(
      (entry) =>
        entry.account.toLowerCase() === match.account.toLowerCase() &&
        entry.stealthAddress.toLowerCase() === row.stealthAddress.toLowerCase(),
    );
    if (previous) {
      const cached = [previous, ...(previous.additionalAnnouncements ?? [])].find(
        (entry) =>
          entry.transactionHash.toLowerCase() === row.transactionHash.toLowerCase() &&
          entry.logIndex === row.logIndex,
      );
      if (cached) {
        if (
          cached.blockNumber !== row.blockNumber ||
          cached.ephemeralPubKey.toLowerCase() !== row.ephemeralPubKey.toLowerCase() ||
          (row.metadataHash
            ? keccak256(cached.metadata) !== row.metadataHash
            : cached.metadata.toLowerCase() !== row.metadata.toLowerCase())
        )
          throw new Error("Saved announcement differs from the finalized log");
        result.push(previous);
        continue;
      }
    }
    row = await restoreMatchedRow(client, row);
    const updated: FundedMatch = previous
      ? { ...previous, additionalAnnouncements: [...(previous.additionalAnnouncements ?? []), row] }
      : { ...row, account: match.account, balances: [] };
    balanceBlock ??= await client.getBlockNumber({ cacheTime: 0 });
    updated.balances = await balances(client, updated, balanceBlock);
    result.push(updated);
  }
  return result;
}
