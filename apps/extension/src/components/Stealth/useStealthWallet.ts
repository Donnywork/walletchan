import { useCallback, useEffect, useRef, useState } from "react";
import type { Match, ScanResult, Submission, VaultRequest } from "./model";
import type { SendPreview } from "./sendModel";

import type { PaymentProof } from "@/chrome/stealth/paymentProof";

export interface WalletState {
  receivedProofs?: PaymentProof[];
  enabled: boolean;
  rpcUrl: string;
  startBlock: number | null;
  checkpoint: number | null;
  pendingScan?: Extract<ScanResult, { envelope: string }> | null;
  hasMoreScanBlocks?: boolean;
  scanProgress?: { nextBlock: number; endBlock: number } | null;
  matches: Match[];
  pendingSends: SendPreview[];
  withdrawals: (Submission & { kind: "register" | "withdraw" | "swap" | "approve"; account: string; from: string; transfer?: {asset: import("./model").Asset; amount: string; recipient: string} })[];
  pendingVault?: VaultRequest | null;
}

function message<T>(
  accountId: string,
  action: string,
  fields: Record<string, unknown> = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ ...fields, type: "stealthWallet", accountId, action }, (result) => {
      if (chrome.runtime.lastError || !result?.success) {
        reject(
          new Error(chrome.runtime.lastError?.message || result?.error || "Stealth request failed."),
        );
      } else resolve(result.data as T);
    });
  });
}

export function useStealthWallet(accountId: string) {
  const [state, setState] = useState<WalletState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(0);
  const latestRead = useRef(0);
  const inFlight = useRef(false);
  const call = useCallback(
    <T>(action: string, fields?: Record<string, unknown>) => message<T>(accountId, action, fields),
    [accountId],
  );
  const refresh = useCallback(async () => {
    const generation = active.current;
    const read = ++latestRead.current;
    const current = await call<WalletState>("state");
    if (generation === active.current && read === latestRead.current) setState(current);
  }, [call]);
  const run = useCallback(
    async (work: () => Promise<void>) => {
      if (inFlight.current) return;
      const generation = active.current;
      inFlight.current = true;
      setBusy(true);
      setError("");
      try {
        await work();
      } catch (cause) {
        if (generation === active.current)
          setError(cause instanceof Error ? cause.message : "Stealth request failed.");
      } finally {
        if (generation === active.current) {
          try {
            await refresh();
          } catch (cause) {
            if (generation === active.current)
              setError(
                (previous) =>
                  previous ||
                  (cause instanceof Error ? cause.message : "Could not read Stealth settings."),
              );
          }
          if (generation === active.current) {
            inFlight.current = false;
            setBusy(false);
          }
        }
      }
    },
    [refresh],
  );
  useEffect(() => {
    const token = ++active.current;
    setState(null);
    setBusy(false);
    setError("");
    const update = () => void refresh().catch((cause) => {
      if (token === active.current) setError(String(cause.message || cause));
    });
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && "stealthV1" in changes) update();
    };
    chrome.storage.onChanged.addListener(onChanged);
    update();
    return () => {
      chrome.storage.onChanged.removeListener(onChanged);
      ++active.current;
      inFlight.current = false;
    };
  }, [refresh]);
  return { state, busy, error, call, run, refresh };
}
export type Wallet = ReturnType<typeof useStealthWallet>;
