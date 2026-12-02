import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PortfolioBalanceHeader } from "./PortfolioBalanceHeader";
import NumberFlow, { type Format } from "@number-flow/react";
import PortfolioChart from "@/components/PortfolioChart";
import { formatUsd as formatUsdShared } from "@/lib/currencyFormatUtils";

interface PortfolioBalanceChartProps {
  address: string;
  totalValueUsd: number;
  loading: boolean;
  hideValue: boolean;
  onToggleHideValue?: () => void;
  onRefresh?: () => void | Promise<void>;
  modeToggle?: ReactNode;
  refreshTrigger: number;
  refreshDisabled?: boolean;
}

const PORTFOLIO_VALUE_FORMAT: Format = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

const PORTFOLIO_VALUE_TIMING = {
  duration: 220,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
};

function PortfolioBalanceChart({
  address,
  totalValueUsd,
  loading,
  hideValue,
  onToggleHideValue,
  onRefresh,
  modeToggle,
  refreshTrigger,
  refreshDisabled = false,
}: PortfolioBalanceChartProps) {
  const [hoveredChartValue, setHoveredChartValue] = useState<number | null>(null);
  const [balanceMotionDirection, setBalanceMotionDirection] = useState<"up" | "down" | null>(null);
  const totalValueUsdRef = useRef(totalValueUsd);
  totalValueUsdRef.current = totalValueUsd;
  const displayedBalanceRef = useRef<number | null>(totalValueUsd);
  const balanceTintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (hoveredChartValue === null) {
      displayedBalanceRef.current = totalValueUsd;
    }
  }, [hoveredChartValue, totalValueUsd]);

  const handleChartHoverValueChange = useCallback((value: number | null) => {
    const nextValue = value ?? totalValueUsdRef.current;
    const previousValue = displayedBalanceRef.current ?? totalValueUsdRef.current;

    setHoveredChartValue(value);
    displayedBalanceRef.current = nextValue;

    if (nextValue === previousValue) return;
    setBalanceMotionDirection(nextValue > previousValue ? "up" : "down");
    if (balanceTintTimerRef.current) {
      clearTimeout(balanceTintTimerRef.current);
    }
    balanceTintTimerRef.current = setTimeout(() => {
      balanceTintTimerRef.current = null;
      setBalanceMotionDirection(null);
    }, PORTFOLIO_VALUE_TIMING.duration + 80);
  }, []);

  useEffect(
    () => () => {
      if (balanceTintTimerRef.current) {
        clearTimeout(balanceTintTimerRef.current);
      }
    },
    [],
  );

  const portfolioDisplayValue = hoveredChartValue ?? totalValueUsd;
  const isBelowDisplayThreshold = portfolioDisplayValue > 0 && portfolioDisplayValue < 0.01;

  return (
    <>
      <PortfolioBalanceHeader
        label="Portfolio balance"
        trailing={modeToggle}
        hideValue={hideValue}
        onToggleHideValue={onToggleHideValue}
        onRefresh={onRefresh}
        refreshDisabled={loading || refreshDisabled}
        skeleton={loading && !totalValueUsd}
        valueTestId="portfolio-balance"
        valueColor={
          balanceMotionDirection === "up"
            ? "status.success.emphasis"
            : balanceMotionDirection === "down"
              ? "status.error.emphasis"
              : undefined
        }
      >
        {hideValue ? (
          formatUsdShared(portfolioDisplayValue, { hide: true })
        ) : (
          <NumberFlow
            value={isBelowDisplayThreshold ? 0.01 : portfolioDisplayValue}
            locales="en-US"
            format={PORTFOLIO_VALUE_FORMAT}
            prefix={isBelowDisplayThreshold ? "<$" : "$"}
            transformTiming={PORTFOLIO_VALUE_TIMING}
            spinTiming={PORTFOLIO_VALUE_TIMING}
            opacityTiming={{ duration: 120, easing: "ease-out" }}
            willChange
          />
        )}
      </PortfolioBalanceHeader>

      <PortfolioChart
        address={address}
        hideValue={hideValue}
        refreshTrigger={refreshTrigger}
        onHoverValueChange={handleChartHoverValueChange}
      />
    </>
  );
}

export default memo(PortfolioBalanceChart);
