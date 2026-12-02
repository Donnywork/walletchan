import { Text } from "@chakra-ui/react";
import { PortfolioTokenRow } from "@/components/PortfolioHoldingRows";
import { ListSurface } from "@/components/ui";
import { formatUsd } from "@/lib/currencyFormatUtils";
import type { Asset } from "./model";
import type { valueAddressHoldings } from "./stealthPortfolioToken";

type AddressPortfolio = ReturnType<typeof valueAddressHoldings>;

export function AddressHoldings({
  holdings,
  hidden,
  send,
}: Pick<AddressPortfolio, "holdings"> & {
  hidden: boolean;
  send(asset: Asset): void;
}) {
  if (!holdings.length)
    return (
      <Text fontSize="sm" color="fg.secondary">
        No funded assets.
      </Text>
    );
  return (
    <ListSurface aria-label="Address assets">
      {holdings.map(({ asset, token }) => (
        <PortfolioTokenRow
          key={asset}
          token={token}
          hideValue={hidden}
          resolveLogo={(url) => url}
          formatUsd={(value) => formatUsd(value, { hide: hidden })}
          onTokenClick={() => send(asset)}
        />
      ))}
    </ListSurface>
  );
}
