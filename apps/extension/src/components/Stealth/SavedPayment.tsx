import { Alert, AlertIcon, Button, Checkbox, Text, VStack } from "@chakra-ui/react";
import { useState, type ReactNode } from "react";
import { useSavedPayment } from "./useSavedPayment";
import { EnvelopeExchange } from "./EnvelopeExchange";
import { PaymentReview } from "./PaymentReview";
import { assetLabel } from "./model";
import { SendFees, type ReviewFees } from "./SendFees";
import { paymentStepLabel, type SendPreview } from "./sendModel";
import type { Wallet } from "./useStealthWallet";

interface SavedPaymentProps {
  item: SendPreview;
  wallet: Wallet;
  editable: boolean;
  offline?: boolean;
  sender: ReactNode;
  navigation?: ReactNode;
  onRevised(id: string): void;
  onNetwork(): void;
  onExit(): void;
}

export function SavedPayment({
  item,
  wallet,
  editable,
  offline,
  sender,
  navigation,
  onRevised,
  onNetwork,
  onExit,
}: SavedPaymentProps) {
  const { busy } = wallet;
  const [editingFee, setEditingFee] = useState(false);
  const { request, next, reverted, submitting, watching, submit, dismiss, discard } = useSavedPayment(
    item,
    wallet,
    editable,
    onExit,
  );
  const review = item.status === "review";
  const canRefreshPlainGas = offline && review && !submitting && item.asset === "eth" &&
    !item.transferData && !item.atomic && BigInt(item.steps[0]?.gas ?? "0") > 100_000n;
  const confirmed = item.status === "confirmed";
  const revise = (atomic: boolean, fees?: ReviewFees) =>
    void wallet.run(async () => {
      const updated = await wallet.call<SendPreview>("reviseSend", { id: item.id, atomic, fees });
      onRevised(updated.id);
    });
  const status =
    next?.status === "reverted"
      ? `${paymentStepLabel(next.label)} reverted on Sepolia.`
      : submitting && next?.status === "ready"
        ? `Submitting · ${paymentStepLabel(next.label)}`
        : next?.status === "pending"
          ? `Awaiting Sepolia receipt · ${paymentStepLabel(next.label)}`
          : "";
  return (
    <PaymentReview
      item={item}
      sender={sender}
      navigation={navigation}
      feePicker={
        review && !submitting ? (
          <SendFees
            item={item}
            busy={busy}
            open={editingFee}
            setOpen={setEditingFee}
            apply={(fees) => revise(item.atomic, fees)}
          />
        ) : undefined
      }
      deliveryOption={
        review &&
        !submitting && !offline &&
        assetLabel(item.asset) !== "raw units" && (
          <VStack align="stretch" spacing={1}>
            <Checkbox
              isChecked={item.atomic}
              isDisabled={busy}
              onChange={(e) => revise(e.target.checked)}
              aria-describedby="one-transaction-help"
            >
              Send in one transaction
            </Checkbox>
            <Text id="one-transaction-help" fontSize="xs" color="fg.secondary">
              Send the funds and post the notice together. If either fails, the recipient receives no
              funds. You may still pay a network fee. Your sending account must already be set up to
              batch transactions on Sepolia.
            </Text>
          </VStack>
        )
      }
      onNetwork={onNetwork}
      onBack={review && editable && !submitting ? () => void discard() : onExit}
      isBackDisabled={busy && (confirmed || (review && !submitting))}
      actionNotice={
        review && item.insufficientBalance && !wallet.error ? (
          <Alert status="warning" fontSize="sm">
            <AlertIcon />
            Insufficient ETH for the payment and maximum fee.
            <Button
              size="xs"
              variant="link"
              ml={2}
              isDisabled={busy}
              onClick={() => revise(item.atomic)}
            >
              Check balance
            </Button>
          </Alert>
        ) : (
          wallet.error && (
            <Alert role="alert" status="error" fontSize="sm">
              <AlertIcon />
              {wallet.error}
            </Alert>
          )
        )
      }
      progress={
        canRefreshPlainGas && !request ? (
          <Button variant="outline" isDisabled={busy} onClick={() => revise(false)}>
            Refresh gas estimate
          </Button>
        ) : request && next && request.index === item.steps.indexOf(next) ? (
          <EnvelopeExchange
            key={request.envelope}
            envelope={request.envelope}
            busy={busy}
            instruction={`Step ${request.index + 1} of ${item.steps.length} · ${paymentStepLabel(next.label)}. In LocalVault 0.0.4-sa1 or later, choose Sign, review the payment, and paste the signed response here.`}
            submitLabel="Submit signed transaction"
            submit={(response) => void submit(response)}
          />
        ) : item.status === "pending" || status ? (
          <VStack role="status" spacing={1} align="stretch">
            {status && (
              <Text fontSize="sm" fontWeight="600">
                {status}
              </Text>
            )}
            {watching && (
              <Text fontSize="xs" color="fg.secondary">
                Checking the receipt automatically while this screen is open.
              </Text>
            )}
            {!submitting && !watching && !reverted && item.status === "pending" && (
              <Text fontSize="xs" color="fg.secondary">
                Resume payment checks the saved hash and continues the remaining steps.
              </Text>
            )}
          </VStack>
        ) : undefined
      }
      confirmAction={
        confirmed ? (
          <Button variant="brand" isDisabled={busy} onClick={() => void dismiss()}>
            Done
          </Button>
        ) : (
          <Button
            variant={request ? "secondary" : "brand"}
            isDisabled={busy || editingFee || (review && item.insufficientBalance)}
            isLoading={submitting}
            loadingText="In progress"
            onClick={() => void submit()}
          >
            {request ? "Refresh signing request" : offline && review ? "Get LocalVault request" : review ? "Confirm payment" : reverted ? "Retry reverted step" : "Resume payment"}
          </Button>
        )
      }
      rejectAction={
        review && (
          <Button variant="secondary" isDisabled={busy} onClick={() => void discard()}>
            {editable ? "Back to edit" : "Discard draft"}
          </Button>
        )
      }
    />
  );
}
