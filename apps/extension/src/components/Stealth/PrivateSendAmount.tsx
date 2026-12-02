import { Button, Text, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, type Hex } from "viem";
import type { SendFunds } from "@/chrome/stealth/sendFunds";
import { SendAmountControl } from "@/components/Transfer/AmountSection";
import { balanceAfterFeeReserve } from "@/components/Transfer/model/nativeMaxAmount";
import { snapBalanceSliderValue, useSliderValueSound } from "@/sounds/useSliderValueSound";
import { assetDecimals, assetLabel, type Asset } from "./model";
import type { Wallet } from "./useStealthWallet";

interface Props {
  asset: Asset;
  amount: string;
  units?: string;
  transferData?: Hex | null;
  updateAmount(value: string): void;
  call: Wallet["call"];
}

export function PrivateSendAmount({ asset, amount, units, transferData = "0x", updateAmount, call }: Props) {
  const [funds, setFunds] = useState<SendFunds>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [chosenPercent, setChosenPercent] = useState<number | null>(null);
  const dragging = useRef(false);
  const sound = useSliderValueSound();
  useEffect(() => {
    let active = true;
    setFunds(undefined);
    setChosenPercent(null);
    setError("");
    if (transferData === null) return;
    const load = () => call<SendFunds>("sendFunds", { asset, transferData }).then(
      (result) => { if (active) setFunds(result); },
      () => { if (active) setError("Couldn’t load the Sepolia balance."); },
    );
    const timer = setTimeout(load, transferData === "0x" ? 0 : 350);
    return () => { active = false; clearTimeout(timer); };
  }, [call, asset, attempt, transferData]);

  const balance = funds && BigInt(funds.balance);
  const maximum = funds && funds.fees !== null
    ? balanceAfterFeeReserve(BigInt(funds.balance), BigInt(funds.fees))
    : undefined;
  const ready = maximum !== undefined && maximum > 0n;
  const entered = BigInt(units ?? "0");
  const sliderValue = chosenPercent ?? (ready && entered === maximum ? 100 :
    balance && balance > 0n ? Math.min(100, Number((entered * 100n + balance / 2n) / balance)) : 0);
  const choose = (percent: number) => {
    if (!balance || (percent === 100 && !ready)) return;
    const fraction = balance * BigInt(percent) / 100n;
    const value = maximum !== undefined && fraction > maximum ? maximum : fraction;
    setChosenPercent(percent);
    updateAmount(value > 0n ? formatUnits(value, assetDecimals(asset)) : "");
  };
  const problem = error || (funds?.fees === null ? "Couldn’t estimate the ETH needed for fees." : "");
  return (
    <VStack align="stretch" spacing={1}>
      <SendAmountControl
        label={`Amount (${assetLabel(asset)})`}
        amount={amount}
        updateAmount={(value) => { setChosenPercent(null); updateAmount(value); }}
        setMaxAmount={() => choose(100)}
        isMaxAmountReady={ready}
        maxTitle={ready ? undefined : problem || (funds ? "No spendable balance" : "Loading spendable balance")}
        showSlider
        sliderDisabled={!balance || maximum === 0n}
        sliderValue={sliderValue}
        handleSliderChangeStart={() => {
          dragging.current = true;
          sound.onChangeStart(sliderValue);
        }}
        handleSliderChange={(value) => {
          const keyboardStep = !dragging.current && Math.abs(value - sliderValue) === 1;
          const percent = keyboardStep ? value : snapBalanceSliderValue(value);
          sound.onValueChange(percent);
          choose(percent);
        }}
        handleSliderChangeEnd={(value) => {
          sound.onChangeEnd(dragging.current ? snapBalanceSliderValue(value) : value);
          dragging.current = false;
        }}
        insufficientBalance={balance !== undefined && entered > balance}
      />
      {problem && (
        <Text role="status" fontSize="xs" color="fg.secondary">
          {problem} <Button size="xs" variant="link" onClick={() => setAttempt(n => n + 1)}>Retry</Button>
        </Text>
      )}
    </VStack>
  );
}
