import { useEffect, useReducer, useState } from "react";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import {
  getLatestPortfolioHoldingsSnapshotForAddress,
  PORTFOLIO_HOLDINGS_CACHE_KEY,
} from "@/chrome/portfolio/holdingsCache";
import type { Balance } from "./model";
import { valueAddressHoldings } from "./stealthPortfolioToken";

export function useAddressPortfolio(owner: string | undefined, balances: readonly Balance[]) {
  const [snapshot, setSnapshot] = useState<{ owner: string; tokens: PortfolioToken[] }>();
  const [revision, refreshPrices] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const account = owner;
    if (!account) return;
    let generation = 0;
    const read = async () => {
      const request = ++generation;
      const latest = await getLatestPortfolioHoldingsSnapshotForAddress(account).catch(() => null);
      if (request === generation) setSnapshot({ owner: account, tokens: latest?.tokens ?? [] });
    };
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && PORTFOLIO_HOLDINGS_CACHE_KEY in changes) void read();
    };
    chrome.storage.onChanged.addListener(onChange);
    void read();
    return () => {
      generation++;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [owner, revision]);
  const tokens = snapshot?.owner === owner ? snapshot?.tokens : undefined;
  const portfolio = valueAddressHoldings(balances, tokens ?? []);
  return { ...portfolio, loading: !!owner && !tokens && portfolio.holdings.length > 0, refreshPrices, refreshTrigger: revision };
}
