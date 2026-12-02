import { useCallback, useEffect, useRef, useState } from "react";
import type { Wallet } from "./useStealthWallet";
import type { addressHistory } from "@/chrome/stealth/addressHistory";
type Result = Awaited<ReturnType<typeof addressHistory>>;
export function useAddressTransactions(call: Wallet["call"], address: string | undefined, owners: string) {
  const [rows, setRows] = useState<Result["rows"]>([]);
  const [next, setNext] = useState<Result["next"]>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const version = useRef(0);
  const oldestLoaded = useRef<Result["next"]>(null);
  const load = useCallback(
    async (cursor: Result["next"]) => {
      const generation = ++version.current;
      setLoading(true);
      try {
        const readPage = (after: Result["next"]) =>
          call<Result>("addressHistory", { address, cursor: after });
        const first = await readPage(cursor);
        if (generation !== version.current) return;
        const rows = [...first.rows];
        let next = first.next;
        // A live history update can insert rows ahead of a previously loaded page.
        // Re-read the visible range from local storage so Back still reaches its oldest row.
        const boundary = cursor ? null : oldestLoaded.current;
        while (
          next &&
          boundary &&
          (next.createdAt > boundary.createdAt ||
            (next.createdAt === boundary.createdAt && next.id.localeCompare(boundary.id) > 0))
        ) {
          const page = await readPage(next);
          if (generation !== version.current) return;
          rows.push(...page.rows);
          next = page.next;
        }
        const last = rows.at(-1);
        if (last && (cursor || !boundary)) oldestLoaded.current = { createdAt: last.createdAt, id: last.id };
        setError("");
        setRows((before) => (cursor ? [...before, ...rows] : rows));
        setNext(next);
      } catch {
        if (generation === version.current) setError("Could not load saved address transactions.");
      } finally {
        if (generation === version.current) setLoading(false);
      }
    },
    [address, call],
  );
  useEffect(() => {
    oldestLoaded.current = null;
    setRows([]);
    setNext(null);
    setError("");
    setLoading(false);
    if (!owners) return;
    const refresh = () => void load(null);
    refresh();
    const listener = (m: { type?: string; ownerAddress?: string }) => {
      if (
        m.type === "txHistoryUpdated" &&
        (!m.ownerAddress || owners.split(",").includes(m.ownerAddress.toLowerCase()))
      )
        refresh();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      version.current++;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [owners, load]);
  return { rows, error, loading, more: next ? () => void load(next) : null, retry: () => void load(next) };
}
