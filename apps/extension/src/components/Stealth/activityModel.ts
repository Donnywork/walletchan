import type { addressHistory } from "@/chrome/stealth/addressHistory";
import type { WalletState } from "./useStealthWallet";
import { assetLabel, displayAmount, type AnnouncementLocation } from "./model";
import { paymentStepLabel } from "./sendModel";

type HistoryRow = Awaited<ReturnType<typeof addressHistory>>["rows"][number];
export interface ActivityRecord {
  id: string;
  title: string;
  kind: "announcement" | "sent" | "received" | "approval" | "swap" | "transaction";
  status: string;
  hash?: string;
  address?: string;
  from?: string;
  recipient?: string;
  timestamp?: number;
  feeWei?: string;
  payment?: { asset: string; amount: string };
  direction?: "send" | "receive";
  event?: AnnouncementLocation;
  transfers?: string[];
  registry?: boolean;
  checkReceipt?: boolean;
}

const titles = {
  register: "Meta-address registration",
  withdraw: "Send",
  swap: "Swap",
  approve: "Token approval",
};
const kinds = { register: "approval", withdraw: "sent", swap: "swap", approve: "approval" } as const;
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const confirmed = (status: string) => status === "confirmed" || status === "success";

export function activityAmount(row: ActivityRecord, hidden: boolean) {
  if (!row.payment) return undefined;
  if (hidden) return "••••";
  const sign = row.direction === "receive" ? "+" : row.direction === "send" ? "−" : "";
  return sign + displayAmount(row.payment.amount, row.payment.asset);
}

export function activityRecords(
  state: WalletState,
  history: HistoryRow[],
  address?: string,
): ActivityRecord[] {
  const scoped = (a: string) => !address || same(a, address);
  const matches = state.matches.filter((m) => scoped(m.stealthAddress));
  const owns = (a?: string | null) => matches.some((m) => same(m.stealthAddress, a));
  const byHash = new Map(history.flatMap((t) => (t.hash ? [[t.hash.toLowerCase(), t] as const] : [])));
  const tracked = new Set<string>();
  const saved = (hash?: string) => (hash ? byHash.get(hash.toLowerCase()) : undefined);
  const time = (t?: HistoryRow) => t?.completedAt ?? t?.createdAt;
  const submissions: ActivityRecord[] = state.withdrawals
    .filter((t) => scoped(t.from))
    .map((t) => {
      tracked.add(t.hash.toLowerCase());
      const tx = saved(t.hash);
      const symbol = t.transfer && assetLabel(t.transfer.asset);
      const sent = !!t.transfer && confirmed(t.status);
      return {
        id: t.hash,
        hash: t.hash,
        status: t.status,
        kind: kinds[t.kind],
        title: sent && symbol !== "raw units" ? "Sent " + symbol : titles[t.kind],
        from: t.from,
        recipient: t.transfer?.recipient,
        payment: t.transfer,
        direction: sent && !same(t.from, t.transfer?.recipient) ? "send" : undefined,
        timestamp: time(tx),
        feeWei: tx?.feeWei,
        registry: t.kind === "register",
        checkReceipt: t.status === "pending",
      };
    });
  const proofs = new Map(
    (state.receivedProofs ?? []).map((p) => [
      p.address.toLowerCase() + ":" + p.announcement.toLowerCase(),
      p,
    ]),
  );
  const announcements: ActivityRecord[] = matches
    .flatMap((m) =>
      [m, ...(m.additionalAnnouncements ?? [])].map((event): ActivityRecord => {
        const hash = event.transactionHash.toLowerCase();
        const proofKey = m.stealthAddress.toLowerCase() + ":" + hash;
        const proof = proofs.get(proofKey);
        // Proofs identify one payment per address and transaction, even if it emitted several logs.
        proofs.delete(proofKey);
        tracked.add(hash);
        for (const transfer of proof?.transfers ?? []) tracked.add(transfer.toLowerCase());
        // In an ordered token payment the token transfer follows the ETH gas top-up.
        const transferHash = proof?.transfers.at(-1);
        const tx = saved(transferHash);
        const historicEth =
          proof?.transfers.length === 1 &&
          tx?.status === "success" &&
          tx.plainTransfer &&
          same(tx.to, m.stealthAddress) &&
          !same(tx.from, m.stealthAddress) &&
          tx.value &&
          BigInt(tx.value) > 0n;
        const displayedTx = transferHash ? tx : saved(hash);
        const payment = proof?.payment ?? (historicEth ? { asset: "eth", amount: tx.value! } : undefined);
        const symbol = payment && assetLabel(payment.asset);
        return {
          id: hash + ":" + event.logIndex,
          kind: transferHash ? "received" : "announcement",
          title: transferHash
            ? symbol && symbol !== "raw units"
              ? "Received " + symbol
              : "Received payment"
            : "Payment announcement",
          status: transferHash ? "confirmed" : "announced",
          hash: transferHash ?? event.transactionHash,
          address: m.stealthAddress,
          recipient: transferHash ? m.stealthAddress : undefined,
          from: historicEth ? tx.from : undefined,
          direction: transferHash && payment ? "receive" : undefined,
          payment: transferHash ? payment : undefined,
          event,
          transfers: proof?.transfers,
          registry: true,
          timestamp: time(displayedTx),
          feeWei: displayedTx?.feeWei,
        };
      }),
    )
    .sort((a, b) => b.event!.blockNumber - a.event!.blockNumber || b.event!.logIndex - a.event!.logIndex);
  const steps: ActivityRecord[] = [];
  for (const send of state.pendingSends.filter((s) => scoped(s.stealthAddress))) {
    for (const step of send.steps) {
      if (!step.hash || tracked.has(step.hash.toLowerCase())) continue;
      tracked.add(step.hash.toLowerCase());
      const tx = saved(step.hash);
      steps.push({
        id: step.hash,
        kind: "transaction",
        title: paymentStepLabel(step.label),
        hash: step.hash,
        status: step.status,
        timestamp: time(tx),
        feeWei: tx?.feeWei,
      });
    }
  }
  const ordinary: ActivityRecord[] = history
    .filter((t) => !t.hash || !tracked.has(t.hash.toLowerCase()))
    .map((t) => {
      const incoming = owns(t.to) && !owns(t.from);
      const outgoing = owns(t.from) && !same(t.from, t.to);
      const payment =
        t.plainTransfer && t.to && t.value && BigInt(t.value) > 0n
          ? { asset: "eth", amount: t.value }
          : undefined;
      const direction =
        confirmed(t.status) && payment ? (incoming ? "receive" : outgoing ? "send" : undefined) : undefined;
      return {
        id: t.id,
        title:
          direction === "receive"
            ? "Received ETH"
            : direction === "send"
              ? "Sent ETH"
              : incoming
                ? "Incoming transaction"
                : "Transaction",
        kind: incoming ? "received" : outgoing ? "sent" : "transaction",
        status: t.status,
        hash: t.hash,
        from: t.from,
        recipient: t.to ?? undefined,
        timestamp: time(t),
        feeWei: t.feeWei,
        payment,
        direction,
      };
    });
  return [...ordinary, ...submissions, ...announcements, ...steps].sort(
    (a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0),
  );
}
