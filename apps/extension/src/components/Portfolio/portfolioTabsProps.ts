import type { ReactNode } from "react";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import type { CompletedTransaction } from "@/chrome/txHistoryStorage";
import type { TokenHoldingsStateSnapshot } from "@/components/TokenHoldings";
import type { PortfolioChainRelinkRequest } from "@/components/portfolioChainFilterState";
import type { RpcHealthReport } from "@/types";

export interface PortfolioTabsProps {
  additionalBalance?: (state: TokenHoldingsStateSnapshot) => { chainId: number; usd: number };
  balanceDetail?: (state: TokenHoldingsStateSnapshot) => ReactNode;
  addressAssets?: (filter: number | null, hidden: boolean, search: string) => ReactNode;
  refreshAddresses?: () => Promise<void>;
  address: string;
  accounts?: import("@/chrome/types").Account[];
  /**
   * Chain selected by the active connected dapp, or null when there is no
   * connected dapp. It is followed while linked; manual filter selection
   * detaches it until an explicit dapp/extension chain switch relinks it.
   */
  connectedDappChainId?: number | null;
  connectedDappTabId?: number | null;
  chainRelinkRequest?: PortfolioChainRelinkRequest | null;
  activityTabTrigger?: number;
  holdingsTabTrigger?: number;
  refreshTrigger?: number;
  onTokenClick?: (token: PortfolioToken) => void;
  onSwapClick?: (token: PortfolioToken) => void;
  onRpcIssuesChange?: (report: RpcHealthReport) => void;
  onTransactionClick?: (tx: CompletedTransaction) => void;
  modeToggle?: ReactNode;
  quickActions?: ReactNode;
  activitySupplement?: (
    filterChainId: number | null,
    onVisibilityChange: (visible: boolean) => void,
    hidden: boolean,
  ) => ReactNode;
  onChainBalancesChange?: (totals: ReadonlyMap<number, number>, hidden: boolean) => void;
  onHideTokens?: () => void;
}
