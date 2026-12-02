import { Button, HStack, Text, VStack } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { formatGwei } from "viem";
import ChainIcon from "@/components/ChainIcon";
import TokenLogo from "@/components/TokenLogo";
import {
  AssetDeltaRow,
  ConfirmationScreen,
  InlineDisclosure,
  ListItem,
  ListItemContent,
  ListItemMeta,
  ListItemTitle,
  ListSurface,
  OutcomeCard,
  type ConfirmationScreenProps,
} from "@/components/ui";
import { Explorer } from "./Explorer";
import { CopyValue } from "./CopyValue";
import { assetLabel, displayAmount } from "./model";
import { paymentStepLabel, type SendPreview } from "./sendModel";

type ReviewProps = Pick<
  ConfirmationScreenProps,
  "onBack" | "isBackDisabled" | "navigation" | "confirmAction" | "rejectAction" | "actionNotice"
> & {
  item: SendPreview;
  sender?: ReactNode;
  progress?: ReactNode;
  feePicker?: ReactNode;
  deliveryOption?: ReactNode;
  onNetwork?: () => void;
};

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <HStack justify="space-between" spacing={3} align="baseline" minW={0}>
      <Text fontSize="xs" color="fg.secondary" minW={0}>
        {label}
      </Text>
      <Text
        as="span"
        fontSize="sm"
        fontWeight="600"
        textAlign="end"
        minW={0}
        overflowWrap="anywhere"
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        {children}
      </Text>
    </HStack>
  );
}

function PaymentSteps({ item }: { item: SendPreview }) {
  return (
    <ListSurface as="ol" aria-label={item.atomic ? "One transaction" : "Transaction order"}>
      {item.steps.map((step, index) => (
        <ListItem key={index} density="compact">
          <ListItemContent>
            <HStack align="baseline" spacing={2} justify="space-between">
              <ListItemTitle>{paymentStepLabel(step.label)}</ListItemTitle>
              <ListItemMeta
                flexShrink={0}
                textTransform="capitalize"
                color={
                  step.status === "reverted"
                    ? "status.error.emphasis"
                    : step.status === "confirmed"
                      ? "status.success.emphasis"
                      : "fg.secondary"
                }
              >
                {step.status}
              </ListItemMeta>
            </HStack>
            {step.blockNumber && (
              <Text fontSize="xs" color="fg.secondary">
                Mined in block {step.blockNumber}
              </Text>
            )}
            {step.hash && (
              <><CopyValue value={step.hash} label={`${paymentStepLabel(step.label)} transaction hash`} /><Explorer path={`/tx/${step.hash}${step.label.includes("announcement") ? "#eventlog" : ""}`}>{step.label.includes("announcement") ? "Announcement transaction" : "Transfer transaction"}</Explorer></>
            )}
            {step.attempts
              ?.filter((attempt) => attempt.hash !== step.hash)
              .map((attempt) => (
                <VStack key={attempt.hash} align="stretch" spacing={0} mt={1}>
                  <Text fontSize="xs" color="fg.secondary">
                    Reverted attempt · {displayAmount(attempt.fee, "eth")} fee
                  </Text>
                  <CopyValue value={attempt.hash} label="reverted transaction hash" />
                </VStack>
              ))}
          </ListItemContent>
        </ListItem>
      ))}
    </ListSurface>
  );
}

export function PaymentReview({
  item,
  sender,
  progress,
  onNetwork,
  feePicker,
  deliveryOption,
  ...screen
}: ReviewProps) {
  const confirmed = item.status === "confirmed";
  const token = item.asset !== "eth";
  const unknown = assetLabel(item.asset) === "raw units";
  const title =
    item.status === "review"
      ? "Review private payment"
      : confirmed
        ? "Payment confirmed"
        : "Payment progress";
  return (
    <ConfirmationScreen
      {...screen}
      title={title}
      trailing={
        <HStack spacing={1.5} pr={2}>
          <ChainIcon chainId={11155111} chainName="Sepolia" size="18px" withChip />
          <Text fontSize="xs" fontWeight="600">
            Sepolia
          </Text>
        </HStack>
      }
      outcome={
        <OutcomeCard
          label="Payment amount"
          outcome={displayAmount(item.amount, item.asset)}
          media={
            <TokenLogo
              size="36px"
              nativeChainId={token ? undefined : 11155111}
              symbol={unknown ? "ERC-20" : assetLabel(item.asset)}
            />
          }
          context={
            <VStack align="start" spacing={1} mt={1}>
              <Text fontSize="xs" fontWeight="600">
                One-time address
              </Text>
              <CopyValue value={item.stealthAddress} label="one-time address" />
              {token && (
                <>
                  <Text
                    mt={2}
                    fontSize="xs"
                    fontWeight="600"
                    color={unknown ? "status.warning.emphasis" : undefined}
                  >
                    {unknown ? "Unknown token · verify contract and raw amount" : "Token contract"}
                  </Text>
                  <CopyValue value={item.asset} label="token contract" />
                </>
              )}
            </VStack>
          }
        />
      }
      financialImpactTitle="Recipient network fees"
      financialImpact={
        token && (
          <AssetDeltaRow
            direction="send"
            asset="ETH for network fees"
            amount={displayAmount(item.topUpWei, "eth")}
            metaFullWidth
            meta="The recipient uses this ETH to pay network fees when sending from the address. Unused ETH stays there."
          />
        )
      }
      contextTitle={item.atomic ? "One transaction" : "Transaction order"}
      context={
        <VStack align="stretch" spacing={2}>
          {item.status === "review" && (
            <Text fontSize="sm" color="fg.secondary">
              {item.atomic
                ? "The payment and the notice your recipient’s vault scans to find it must both succeed. If either fails, the funds stay with you and you may still pay a network fee."
                : (token
                    ? "WalletChan sends ETH for network fees and transfers the tokens"
                    : "WalletChan sends the ETH") +
                  " first, then posts the notice your recipient’s vault scans to find the payment. If the notice fails, you can retry it without sending the funds again."}
            </Text>
          )}
          {item.transferData && (
            <VStack align="stretch" spacing={1}>
              <Text fontSize="sm" fontWeight="600">ETH transaction data</Text>
              <CopyValue label="ETH transaction data" value={item.transferData} />
            </VStack>
          )}
          <PaymentSteps item={item} />
          {progress}
        </VStack>
      }
      advancedDetails={
        <InlineDisclosure label="Advanced details">
          <VStack align="stretch" spacing={2} px={2} pt={2}>
            {deliveryOption}
            <DetailRow label="Fee cap">{formatGwei(BigInt(item.maxFeePerGas))} gwei</DetailRow>
            <DetailRow label="Priority cap">
              {formatGwei(BigInt(item.maxPriorityFeePerGas))} gwei
            </DetailRow>
            {item.steps.map((step) => (
              <DetailRow key={step.label} label={step.label}>
                {step.gas} gas
              </DetailRow>
            ))}
            {onNetwork && (
              <Button alignSelf="start" size="sm" variant="link" onClick={onNetwork}>
                Network settings
              </Button>
            )}
          </VStack>
        </InlineDisclosure>
      }
      actionSummary={
        <VStack align="stretch" spacing={2}>
          {sender && (
            <HStack justify="space-between" spacing={3}>
              <Text fontSize="xs" color="fg.secondary">
                {item.status === "review" ? "Signing with" : "Sender"}
              </Text>
              {sender}
            </HStack>
          )}
          {feePicker ?? (
            <DetailRow label="Maximum network fee">{displayAmount(item.maximumFees, "eth")}</DetailRow>
          )}
          {item.retryFeesPaid && BigInt(item.retryFeesPaid) > 0n && (
            <Text fontSize="xs" color="status.warning.emphasis">
              Includes {displayAmount(item.retryFeesPaid, "eth")} paid for reverted attempts.
            </Text>
          )}
        </VStack>
      }
    />
  );
}
