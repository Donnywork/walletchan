import { getTxHistoryPage, type TxHistoryCursor } from "../txHistoryStorage";
import type { StealthSession } from "./session";

const isQuantity = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value);

export async function addressHistory(session: StealthSession, message: Record<string, unknown>) {
  if (session.account.type !== "localVault" || session.account.stealthParentId)
    throw new Error("Select the owning LocalVault account");
  const owned = session.state.matches.filter(
    (m) => m.account.toLowerCase() === session.address.toLowerCase(),
  );
  const selected = owned.filter(
    (m) =>
      message.address === undefined ||
      m.stealthAddress.toLowerCase() === String(message.address).toLowerCase(),
  );
  const cursor = message.cursor as TxHistoryCursor | undefined;
  if (cursor && (!Number.isSafeInteger(cursor.createdAt) || typeof cursor.id !== "string"))
    throw new Error("Invalid activity page");
  const limit = 30;
  const pages = await Promise.all(
    selected.map((m) =>
      getTxHistoryPage({ ownerAddress: m.stealthAddress.toLowerCase(), chainId: 11155111, cursor, limit }),
    ),
  );
  const items = pages
    .flatMap((page) => page.items)
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const rows = items.slice(0, limit).map((t) => ({
    id: t.id,
    createdAt: t.createdAt,
    hash: t.txHash,
    completedAt: t.completedAt,
    plainTransfer: !t.calldataSelector && (!t.tx.data || t.tx.data === "0x"),
    feeWei:
      !t.erc20FeePayment &&
      !t.feePaymentToken &&
      isQuantity(t.gasData?.gasUsed) &&
      isQuantity(t.gasData.effectiveGasPrice) &&
      (t.gasData.l1Fee === undefined || isQuantity(t.gasData.l1Fee))
        ? (
            BigInt(t.gasData.gasUsed) * BigInt(t.gasData.effectiveGasPrice) +
            BigInt(t.gasData.l1Fee ?? 0)
          ).toString()
        : undefined,
    status: t.status,
    from: t.tx.from,
    to: t.tx.to,
    value: isQuantity(t.tx.value) ? t.tx.value : undefined,
  }));
  const last = rows.at(-1);
  await session.current();
  return {
    rows,
    next:
      last && (items.length > limit || pages.some((p) => p.hasMore))
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
