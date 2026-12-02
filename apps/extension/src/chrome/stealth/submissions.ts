import { isAddress, type Address, type Hex } from "viem";

export interface Submission {
  account: Address;
  kind: "withdraw" | "register" | "swap" | "approve";
  from: Address;
  hash: Hex;
  nonce: number;
  transfer?: { asset: "eth" | Address; amount: string; recipient: Address };
  status: "pending" | "confirmed" | "reverted";
}

export function assertStealthSubmissions(rows: unknown): asserts rows is Submission[] {
  if (
    !Array.isArray(rows) ||
    rows.some(
      (row) =>
        !row ||
        typeof row.account !== "string" ||
        !isAddress(row.account) ||
        typeof row.from !== "string" ||
        !isAddress(row.from) ||
        typeof row.hash !== "string" ||
        !/^0x[0-9a-f]{64}$/i.test(row.hash) ||
        !["register", "withdraw", "swap", "approve"].includes(row.kind) ||
        (row.transfer !== undefined &&
          (!row.transfer ||
            row.kind !== "withdraw" ||
            !/^[1-9][0-9]{0,77}$/.test(row.transfer.amount) ||
            typeof row.transfer.amount !== "string" ||
            typeof row.transfer.recipient !== "string" ||
            !isAddress(row.transfer.recipient) ||
            (row.transfer.asset !== "eth" &&
              (typeof row.transfer.asset !== "string" || !isAddress(row.transfer.asset))))) ||
        !Number.isSafeInteger(row.nonce) ||
        row.nonce < 0 ||
        !["pending", "confirmed", "reverted"].includes(row.status),
    )
  )
    throw new Error("Invalid saved Stealth submissions");
}

// Ordinary LocalVault transactions need only the private nonce claims. No Activity rows are created.
type NonceClaim = Pick<Submission, "from" | "hash" | "nonce" | "status">;
export async function readStealthNonceClaims(): Promise<NonceClaim[]> {
  const { stealthV1 } = await chrome.storage.local.get("stealthV1");
  if (stealthV1 === undefined) return [];
  const rows: unknown = stealthV1?.submissions;
  assertStealthSubmissions(rows);
  const claims: NonceClaim[] = [...rows];
  if (stealthV1.pendingSends?.length) {
    const { assertSend } = await import("./send");
    for (const send of stealthV1.pendingSends) {
      assertSend(send);
      for (const step of send.steps) {
        if (step.status !== "ready") claims.push({from:send.account, nonce:step.nonce!, hash:step.hash!, status:step.status});
      }
    }
  }
  return claims;
}
