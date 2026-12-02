import type { PortfolioToken } from "@/chrome/portfolio/api";
import { findSepoliaToken, stealthPortfolioToken } from "./stealthPortfolioToken";
import type { Asset, Match } from "./model";

// Portfolio providers return token-denominated decimal text. Scanner amounts are base units.
function portfolioUnits(balance: string, decimals: number): bigint {
  const parts = /^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(balance);
  if (!parts) return 0n;
  const fraction = parts[2] ?? "";
  const digits = parts[1] + fraction;
  const shift = decimals + Number(parts[3] ?? 0) - fraction.length;
  if (shift <= -digits.length || shift > 564) return 0n;
  return shift < 0 ? BigInt(digits.slice(0, digits.length + shift)) : BigInt(digits) * 10n ** BigInt(shift);
}

export function accountBalances(matches: Match[], tokens: PortfolioToken[]) {
  const totals = new Map<string, { asset: Asset; amount: bigint }>();
  const seen = new Set<string>();
  for (const match of matches) {
    const address = match.stealthAddress.toLowerCase();
    if (seen.has(address)) continue;
    seen.add(address);
    for (const b of match.balances) {
      const key = b.asset.toLowerCase();
      const amount = (totals.get(key)?.amount ?? 0n) + BigInt(b.amount);
      totals.set(key, { asset: b.asset, amount });
    }
  }
  let usd = 0;
  const combined = Array.from(totals.values(), ({ asset, amount }) => {
    const token = findSepoliaToken(tokens, asset);
    const valued = stealthPortfolioToken(asset, amount.toString(), token);
    const decimals = valued.decimals;
    usd += valued.valueUsd;
    const main = token ? portfolioUnits(token.balance, decimals) : 0n;
    return { asset, amount: amount + main, decimals, symbol: token?.symbol };
  });
  return { combined, usd };
}
