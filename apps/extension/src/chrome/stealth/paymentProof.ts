import { isAddress, type Address, type Hex } from "viem";
import type { PreparedSend } from "./send";

export interface PaymentProof {
  address: Address;
  announcement: Hex;
  transfers: Hex[];
  payment?: { asset: PreparedSend["asset"]; amount: string };
}
export function paymentProof(send: PreparedSend): PaymentProof | null {
  if (send.status !== "confirmed") return null;
  const announcement = send.steps.at(-1)?.hash;
  if (!announcement) return null;
  const transfers = send.atomic
    ? [announcement]
    : send.steps.slice(0, -1).flatMap((step) => (step.hash ? [step.hash] : []));
  return {
    address: send.stealthAddress,
    announcement,
    transfers,
    payment: { asset: send.asset, amount: send.amount },
  };
}
export function assertPaymentProofs(value: unknown): asserts value is PaymentProof[] {
  const hash = (h: unknown) => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h);
  if (
    !Array.isArray(value) ||
    value.some(
      (p) =>
        !p ||
        typeof p.address !== "string" ||
        !isAddress(p.address) ||
        !hash(p.announcement) ||
        !Array.isArray(p.transfers) ||
        p.transfers.length > 3 ||
        !p.transfers.every(hash) ||
        (p.payment !== undefined &&
          (!p.payment ||
            (p.payment.asset !== "eth" &&
              (typeof p.payment.asset !== "string" || !isAddress(p.payment.asset))) ||
            typeof p.payment.amount !== "string" ||
            !/^[1-9][0-9]{0,77}$/.test(p.payment.amount) ||
            BigInt(p.payment.amount) >= 1n << 256n)),
    )
  )
    throw new Error("Invalid saved payment transaction links");
}
