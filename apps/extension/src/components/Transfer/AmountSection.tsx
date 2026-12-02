import {
  Box,
  Button,
  HStack,
  InputGroup,
  InputLeftElement,
  InputRightElement,
  Slider,
  SliderFilledTrack,
  SliderMark,
  SliderThumb,
  SliderTrack,
  Text,
} from "@chakra-ui/react";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import { formatUsd } from "@/lib/currencyFormatUtils";
import { BALANCE_SLIDER_SNAP_POINTS } from "@/sounds/useSliderValueSound";
import { formatTokenAmount } from "./formatting";
import type { TransferPreparation } from "./hooks/useTransferPreparation";
import { SendAmountInput } from "./SendFields";

interface AmountSectionProps {
  token: PortfolioToken | null;
  preparation: TransferPreparation;
}

export function AmountSection({ token, preparation }: AmountSectionProps) {
  const { amount, isUsdMode, hasPrice } = preparation;
  const parsedAmount = parseFloat(amount);
  const convertedAmount =
    token && amount && parsedAmount > 0 && hasPrice
      ? isUsdMode
        ? `${formatTokenAmount(parsedAmount / token.priceUsd)} ${token.symbol.toUpperCase()}`
        : formatUsd(parsedAmount * token.priceUsd)
      : null;
  return (
    <SendAmountControl
      amount={amount}
      updateAmount={preparation.updateAmount}
      setMaxAmount={preparation.setMaxAmount}
      isMaxAmountReady={preparation.isMaxAmountReady}
      showSlider={preparation.balanceNum > 0}
      sliderValue={preparation.sliderValue}
      handleSliderChange={preparation.handleSliderChange}
      handleSliderChangeStart={preparation.handleSliderChangeStart}
      handleSliderChangeEnd={preparation.handleSliderChangeEnd}
      insufficientBalance={Boolean(amount && parsedAmount > 0 && !preparation.isAmountValid())}
      conversion={token && hasPrice ? {
        isUsdMode, symbol: token.symbol, value: convertedAmount, toggleAmountMode: preparation.toggleAmountMode,
      } : undefined}
    />
  );
}

type AmountControlProps = Pick<TransferPreparation,
  "amount" | "updateAmount" | "setMaxAmount" | "isMaxAmountReady" | "sliderValue" |
  "handleSliderChange" | "handleSliderChangeStart" | "handleSliderChangeEnd"
> & {
  label?: string;
  showSlider: boolean;
  sliderDisabled?: boolean;
  insufficientBalance?: boolean;
  maxTitle?: string;
  conversion?: { isUsdMode: boolean; symbol: string; value: string | null; toggleAmountMode(): void };
};

export function SendAmountControl({
  amount, updateAmount, setMaxAmount, isMaxAmountReady, label = "Amount", showSlider,
  sliderValue, handleSliderChange, handleSliderChangeStart, handleSliderChangeEnd,
  sliderDisabled, insufficientBalance, maxTitle, conversion,
}: AmountControlProps) {
  const canToggleMode = Boolean(conversion);
  const { isUsdMode = false, toggleAmountMode } = conversion ?? {};
  const modeSwitchLabel = conversion?.value ?? (isUsdMode ? conversion?.symbol.toUpperCase() : "USD");
  const conversionSuffixWidth = canToggleMode
    ? isUsdMode
      ? "164px"
      : "128px"
    : "55px";
  const amountInputRightPadding = canToggleMode
    ? isUsdMode
      ? "168px"
      : "132px"
    : "60px";

  return (
    <Box>
      <Text
        as="label"
        htmlFor="send-amount"
        display="block"
        mb={1.5}
        fontSize="sm"
        fontWeight="600"
        color="fg.secondary"
      >
        {label}
      </Text>
      <InputGroup>
        {isUsdMode && (
          <InputLeftElement pointerEvents="none" h="full" w="28px" pl={2}>
            <Text
              fontFamily="mono"
              fontSize="sm"
              color="text.tertiary"
              fontWeight="700"
            >
              $
            </Text>
          </InputLeftElement>
        )}
        <SendAmountInput
          value={amount}
          onChange={(event) => updateAmount(event.target.value)}
          pl={isUsdMode ? "28px" : undefined}
          pr={amountInputRightPadding}
        />
        <InputRightElement
          w={conversionSuffixWidth}
          h="calc(100% - 6px)"
          top="3px"
          right="3px"
        >
          <HStack spacing={1} w="full" h="full" justify="flex-end" minW={0}>
            {canToggleMode && (
              <Button
                aria-label={
                  isUsdMode
                    ? `Enter amount in ${conversion?.symbol.toUpperCase() ?? "token"}`
                    : "Enter amount in USD"
                }
                size="xs"
                variant="ghost"
                minW={0}
                maxW={isUsdMode ? "112px" : "76px"}
                h="full"
                px={1}
                title={modeSwitchLabel}
                fontFamily="mono"
                fontSize="xs"
                fontWeight="600"
                color="fg.secondary"
                onClick={toggleAmountMode}
                _hover={{ color: "accent.secondary", bg: "surface.sunken" }}
              >
                <Text minW={0} overflow="hidden" textOverflow="ellipsis" whiteSpace="nowrap">
                  {modeSwitchLabel}
                </Text>
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              color="accent.secondary"
              fontWeight="800"
              flexShrink={0}
              h="full"
              px={1.5}
              onClick={setMaxAmount}
              isDisabled={!isMaxAmountReady}
              title={maxTitle ?? (
                isMaxAmountReady
                  ? "Use the maximum spendable balance"
                  : "Calculating gas reserve"
              )}
              _hover={{ bg: "surface.sunken" }}
            >
              MAX
            </Button>
          </HStack>
        </InputRightElement>
      </InputGroup>
      {showSlider && (
        <Box px={1} pt={3} pb={6} minW={0}>
          <Slider
            aria-label="Percentage of balance to send"
            isDisabled={sliderDisabled}
            min={0}
            max={100}
            step={1}
            value={sliderValue}
            focusThumbOnChange={false}
            onChangeStart={handleSliderChangeStart}
            onChangeEnd={handleSliderChangeEnd}
            onChange={handleSliderChange}
          >
            {BALANCE_SLIDER_SNAP_POINTS.map((percentage) => (
              <SliderMark
                key={percentage}
                value={percentage}
                mt={3}
                fontSize="xs"
                fontWeight={sliderValue === percentage ? "700" : "500"}
                color={
                  sliderValue === percentage ? "accent.highlight" : "fg.muted"
                }
                whiteSpace="nowrap"
                transform={
                  percentage === 0
                    ? "translateX(0)"
                    : percentage === 100
                      ? "translateX(-100%)"
                      : "translateX(-50%)"
                }
              >
                {percentage}%
              </SliderMark>
            ))}
            <SliderTrack bg="surface.raisedHover" h="4px">
              <SliderFilledTrack bg="accent.highlight" />
            </SliderTrack>
            <SliderThumb
              boxSize="24px"
              minW="24px"
              minH="24px"
              bg="transparent"
              border="none"
              _before={{
                content: '""',
                display: "block",
                boxSize: "18px",
                borderRadius: "5px",
                bg: "accent.highlight",
                border: "2px solid",
                borderColor: "surface.base",
              }}
            />
          </Slider>
        </Box>
      )}
      {insufficientBalance && (
        <Text fontSize="xs" color="chart.negative" fontWeight="700" mt={1}>
          Insufficient balance
        </Text>
      )}
    </Box>
  );
}
