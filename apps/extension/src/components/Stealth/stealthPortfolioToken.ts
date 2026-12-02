import { formatUnits } from "viem";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import { isNativeToken } from "@/chrome/portfolio/catalogTransforms";
import { ETH_NATIVE_ASSET_LOGO_URL } from "@/lib/chains";
import { formatTokenAmount } from "@/lib/tokenFormatUtils";
import { assetDecimals, assetLabel, type Asset, type Balance } from "./model";

export function findSepoliaToken(tokens: readonly PortfolioToken[], asset: Asset) {
  return tokens.find(
    (token) =>
      token.chainId === 11155111 &&
      (asset === "eth" ? isNativeToken(token) : token.contractAddress.toLowerCase() === asset.toLowerCase()),
  );
}

export function stealthPortfolioToken(
  asset: Asset,
  amount?: string,
  reference?: PortfolioToken,
): PortfolioToken {
  const label = assetLabel(asset);
  const custom = label === "raw units";
  const decimals = custom && reference ? reference.decimals : assetDecimals(asset);
  const balance = amount === undefined ? "" : formatUnits(BigInt(amount), decimals);
  const price = reference?.priceUsd ?? 0;
  const value = Number(balance) * price;
  const hasQuote = price > 0 && Number.isFinite(price) && Number.isFinite(value);
  const customSymbol =
    reference?.symbol || (amount === undefined ? "ERC-20" : asset.slice(0, 6) + "…" + asset.slice(-4));
  return {
    chainId: 11155111,
    contractAddress: asset === "eth" ? "native" : asset,
    name: custom ? reference?.name || "ERC-20 token" : label,
    symbol: custom ? customSymbol : label,
    decimals,
    balance,
    balanceFormatted: balance && (custom && !reference ? balance + " raw units" : formatTokenAmount(balance)),
    logoUrl:
      asset === "eth" ? ETH_NATIVE_ASSET_LOGO_URL : label === "USDC" ? "/preview-assets/usdc.svg" : undefined,
    priceUsd: hasQuote ? price : 0,
    valueUsd: hasQuote ? value : 0,
  };
}

export function valueAddressHoldings(balances: readonly Balance[], references: readonly PortfolioToken[]) {
  const holdings = balances
    .filter(({ amount }) => BigInt(amount) > 0n)
    .map(({ asset, amount }) => ({
      asset,
      token: stealthPortfolioToken(asset, amount, findSepoliaToken(references, asset)),
    }));
  const totalUsd = holdings.reduce((sum, { token }) => sum + token.valueUsd, 0);
  return { holdings, totalUsd };
}
