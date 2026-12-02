import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, HStack, IconButton, Skeleton, Text, usePrefersReducedMotion } from "@chakra-ui/react";
import { RepeatIcon, ViewIcon, ViewOffIcon } from "@chakra-ui/icons";
import { keyframes } from "@emotion/react";

const refreshRotation = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`;

interface BalanceHeaderProps {
  label: string;
  children: ReactNode;
  trailing?: ReactNode;
  valueTestId?: string;
  valueColor?: string;
  skeleton?: boolean;
  hideValue: boolean;
  onToggleHideValue?: () => void;
  onRefresh?: () => void | Promise<void>;
  refreshDisabled?: boolean;
}

export function PortfolioBalanceHeader({
  label,
  children,
  trailing,
  valueTestId,
  valueColor = "fg.primary",
  skeleton,
  hideValue,
  onToggleHideValue,
  onRefresh,
  refreshDisabled,
}: BalanceHeaderProps) {
  const [refreshPressNonce, setRefreshPressNonce] = useState(0);
  const [isRefreshAnimating, setIsRefreshAnimating] = useState(false);
  const refreshAnimationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefersReducedMotion = usePrefersReducedMotion();

  useEffect(
    () => () => {
      if (refreshAnimationTimerRef.current) clearTimeout(refreshAnimationTimerRef.current);
    },
    [],
  );
  const hasControls = onToggleHideValue !== undefined && onRefresh !== undefined;
  return (
    <Box px={1}>
      <HStack justify="space-between" align="center" spacing={3}>
        <Text fontSize="sm" color="fg.secondary" fontWeight="500">
          {label}
        </Text>
        {trailing}
      </HStack>
      <HStack mt={0.5} spacing={2} align="center">
        {skeleton ? (
          <Skeleton h="34px" w="150px" />
        ) : (
          <Text
            data-testid={valueTestId}
            minW={0}
            overflowWrap="anywhere"
            fontSize="3xl"
            lineHeight="1.15"
            fontWeight="700"
            letterSpacing="-0.03em"
            color={valueColor}
            transition="color 160ms cubic-bezier(0.23, 1, 0.32, 1)"
            sx={{ fontVariantNumeric: "tabular-nums" }}
          >
            {children}
          </Text>
        )}
        {hasControls && (
          <HStack spacing={0} align="center">
            <IconButton
              aria-label={hideValue ? "Show portfolio values" : "Hide portfolio values"}
              icon={hideValue ? <ViewOffIcon /> : <ViewIcon />}
              variant="ghost"
              size="sm"
              minW="32px"
              minH="32px"
              color="fg.secondary"
              onClick={onToggleHideValue}
            />
            <IconButton
              aria-label="Refresh portfolio"
              icon={
                <RepeatIcon
                  key={refreshPressNonce}
                  animation={
                    isRefreshAnimating ? `${refreshRotation} 520ms cubic-bezier(0.23, 1, 0.32, 1)` : undefined
                  }
                  color={isRefreshAnimating ? "accent.highlight" : "inherit"}
                />
              }
              variant="ghost"
              size="sm"
              minW="32px"
              minH="32px"
              color="fg.secondary"
              isDisabled={refreshDisabled}
              onClick={() => {
                setRefreshPressNonce((nonce) => nonce + 1);
                if (!prefersReducedMotion) {
                  if (refreshAnimationTimerRef.current) {
                    clearTimeout(refreshAnimationTimerRef.current);
                  }
                  setIsRefreshAnimating(true);
                  refreshAnimationTimerRef.current = setTimeout(() => {
                    refreshAnimationTimerRef.current = null;
                    setIsRefreshAnimating(false);
                  }, 520);
                }
                void onRefresh?.();
              }}
            />
          </HStack>
        )}
      </HStack>
    </Box>
  );
}
