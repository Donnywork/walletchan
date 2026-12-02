import { useCallback, useState } from "react";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import { NATIVE_TOKEN_ADDRESS } from "@/chrome/swap/constants";
import { stealthPortfolioToken } from "./stealthPortfolioToken";
import { TokenSelectionSection } from "@/components/Transfer/TokenSelectionSection";
import { customAsset, USDC, type Asset } from "./model";

const tokens = [
  { symbol: "ETH", name: "Sepolia Ether", decimals: 18, address: NATIVE_TOKEN_ADDRESS, logoURI: "" },
  { symbol: "USDC", name: "Sepolia USDC", decimals: 6, address: USDC, logoURI: "" },
];


export function SendAsset({ asset, onChange }: { asset: Asset; onChange(asset: Asset): void }) {
  const [custom, setCustom] = useState<PortfolioToken | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resolveAddress = useCallback((input: string) => {
    setCustom(null);
    setError(null);
    if (!input || tokens.some((t) => t.address.toLowerCase() === input.toLowerCase())) return;
    try {
      setCustom(stealthPortfolioToken(customAsset(input)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid token contract");
    }
  }, []);
  const select = (token: PortfolioToken) =>
    onChange(token.contractAddress === "native" ? "eth" : customAsset(token.contractAddress));
  return (
    <TokenSelectionSection
      selectedChainId={11155111}
      chainName="Sepolia"
      triggerChainLabel="Sepolia"
      chainEnvironmentLabel="TESTNET"
      holdings={[]}
      holdingsLoading={false}
      tokenList={tokens}
      token={stealthPortfolioToken(asset)}
      showBalance={false}
      onSelectToken={select}
      customTokenLoading={false}
      customTokenError={error}
      resolvedCustomToken={custom}
      onSelectCustomToken={select}
      onTokenSelectorOpenChange={() => {
        setCustom(null);
        setError(null);
      }}
      onResolveCustomAddress={resolveAddress}
    />
  );
}
