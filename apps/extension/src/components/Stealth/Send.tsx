import {
  Alert,
  AlertIcon,
  Box,
  Button,
  FormControl,
  FormLabel,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react";
import { ChevronRightIcon } from "@chakra-ui/icons";
import { useEffect, useState } from "react";
import { isAddress, zeroAddress } from "viem";
import type { PortfolioToken } from "@/chrome/portfolio/api";
import type { Account } from "@/chrome/types";
import { FromAccountDisplay } from "@/components/FromAccountDisplay";
import { QueueNavigation } from "@/components/RequestConfirmation/QueueNavigation";
import { useStripTokens } from "@/theme";
import { CalldataSection } from "@/components/Transfer/CalldataSection";
import { LOCAL_VAULT_PAYMENT_DATA_BYTES, parseTransactionData } from "@/lib/transactionData";
import { SendRecipientInput } from "@/components/Transfer/SendFields";
import { SendForm } from "@/components/Transfer/SendForm";
import { InlineDisclosure, StickyActionBar } from "@/components/ui";
import { CopyValue } from "./CopyValue";
import { assetLabel, customAsset, rawAmount, type Asset } from "./model";
import { Network } from "./Network";
import { PrivateSendAmount } from "./PrivateSendAmount";
import { SavedPayment } from "./SavedPayment";
import { SendAsset } from "./SendAsset";
import { isRegistryRecipient, type SendPreview } from "./sendModel";
import { useStealthWallet, type Wallet } from "./useStealthWallet";

interface SendProps {
  account: Pick<Account, "address" | "id"> & { type?: Account["type"] };
  initialToken: PortfolioToken | null;
  initialRecipient: string;
  initialAmount: string;
  initialData?: string;
  onBack(): void;
  onExit(): void;
}

export function Send(props: SendProps) {
  const wallet = useStealthWallet(props.account.id);
  return <PrivateSendScreen {...props} wallet={wallet} />;
}

export function PrivateSendScreen({
  account,
  initialToken,
  initialRecipient,
  initialAmount,
  initialData = "",
  onBack,
  onExit,
  wallet,
}: SendProps & { wallet: Wallet }) {
  const strip = useStripTokens();
  const [selectedId, setSelectedId] = useState("");
  const [editableId, setEditableId] = useState("");
  const [network, setNetwork] = useState(false);
  const [recipient, setRecipient] = useState(initialRecipient);
  const [lookup, setLookup] = useState<{ input: string; metaAddress?: string; error?: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [asset, setAsset] = useState<Asset>(() => {
    const address = initialToken?.contractAddress;
    return address && isAddress(address) && address !== zeroAddress ? customAsset(address) : "eth";
  });
  const [amount, setAmount] = useState(
    initialToken && (initialToken.contractAddress === "native" || assetLabel(asset) === "USDC")
      ? initialAmount
      : "",
  );
  const [hexData, setHexData] = useState(initialData);
  const [isHexDataExpanded, setIsHexDataExpanded] = useState(Boolean(initialData.trim()));
  const parsed = asset === "eth" ? parseTransactionData(hexData) : "0x";
  const tooLarge = account.type === "localVault" && !!parsed &&
    (parsed.length - 2) / 2 > LOCAL_VAULT_PAYMENT_DATA_BYTES;
  const transferData = tooLarge ? null : parsed;
  const state = wallet.state;
  const configure = network || !state?.enabled;
  const saved = state?.pendingSends ?? [];
  const form = !!state && !configure && !saved.length;
  const input = recipient.trim();
  const validRecipient =
    isRegistryRecipient(input) || /^st:[^:\s]+:0x(?:0[23][\da-fA-F]{64}){2}$/.test(input);
  const { call } = wallet;
  useEffect(() => {
    setLookup(null);
    if (!form || !validRecipient) return;
    let current = true;
    const timer = setTimeout(() => {
      call<{ metaAddress: string }>("lookup", { recipient: input }).then(
        ({ metaAddress }) => {
          if (current) setLookup({ input, metaAddress });
        },
        (cause) => {
          if (current)
            setLookup({
              input,
              error: cause instanceof Error ? cause.message : "Recipient lookup failed.",
            });
        },
      );
    }, 500);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [call, form, validRecipient, input, attempt, state?.rpcUrl]);
  const result = lookup?.input === input ? lookup : null;
  let units: string | undefined;
  let amountError: string | undefined;
  if (amount.trim()) {
    try {
      units = rawAmount(amount, asset);
    } catch (cause) {
      amountError = cause instanceof Error ? cause.message : "Enter a valid amount.";
    }
  }
  const prepare = () =>
    wallet.run(async () => {
      if (!result?.metaAddress || !units || !transferData) return;
      const draft = await wallet.call<SendPreview>("prepareSend", {
        recipient: result.metaAddress,
        asset,
        amount: units,
        ...(transferData !== "0x" && { transferData }),
        atomic: false,
      });
      setEditableId(draft.id);
      setSelectedId(draft.id);
    });
  if (!configure && saved.length) {
    const index = Math.max(
      0,
      saved.findIndex((item) => item.id === selectedId),
    );
    const item = saved[index];
    return (
      <SavedPayment
        key={item.id}
        item={item}
        offline={account.type === "localVault"}
        editable={item.id === editableId}
        wallet={wallet}
        sender={<FromAccountDisplay address={account.address} chainId={11155111} />}
        onExit={onExit}
        onRevised={(id) => {
          if (item.id === editableId) setEditableId(id);
          setSelectedId(id);
        }}
        onNetwork={() => setNetwork(true)}
        navigation={
          <QueueNavigation
            currentIndex={index}
            totalCount={saved.length}
            stripBg={strip.bg}
            stripFg={strip.fg}
            isDisabled={wallet.busy}
            onNavigate={(direction) => setSelectedId(saved[index + (direction === "next" ? 1 : -1)].id)}
          />
        }
      />
    );
  }
  return (
    <SendForm
      title={state && configure ? "Network settings" : "Send privately"}
      onBack={network && state?.enabled ? () => setNetwork(false) : onBack}
      sender={<FromAccountDisplay address={account.address} chainId={11155111} />}
      actions={
        form && (
          <StickyActionBar
            secondaryAction={
              <Button variant="secondary" onClick={onBack} isDisabled={wallet.busy}>
                Cancel
              </Button>
            }
            primaryAction={
              <Button
                variant="brand"
                isLoading={wallet.busy}
                isDisabled={wallet.busy || !result?.metaAddress || !units || !transferData}
                onClick={() => void prepare()}
              >
                Review private payment
              </Button>
            }
          />
        )
      }
    >
      {wallet.error && (!state || !configure) && (
        <Alert role="alert" status="error">
          <AlertIcon />
          {wallet.error}
        </Alert>
      )}
      {!state &&
        (wallet.error ? (
          <Button onClick={() => void wallet.run(wallet.refresh)}>Try again</Button>
        ) : (
          <Spinner aria-label="Loading private send" />
        ))}
      {state && configure && <Network key={state.rpcUrl} wallet={wallet} state={state} />}
      {state?.enabled && configure && <Button onClick={() => setNetwork(false)}>Back to payment</Button>}
      {form && (
        <>
          <SendAsset
            asset={asset}
            onChange={(next) => {
              if (next !== asset) {
                setAmount("");
                setAsset(next);
              }
            }}
          />
          <FormControl>
            <FormLabel htmlFor="send-recipient">Stealth recipient</FormLabel>
            <SendRecipientInput
              value={recipient}
              placeholder="st:eth:0x…, address or ENS"
              onChange={(event) => setRecipient(event.target.value)}
            />
            {result?.metaAddress && (
              <CopyValue value={result.metaAddress} label="recipient meta-address" />
            )}
            {input && !validRecipient && (
              <Text color="fg.secondary" fontSize="xs">
                Enter a complete address, ENS name or stealth meta-address.
              </Text>
            )}
            {validRecipient && !result && (
              <Text role="status" fontSize="xs" color="fg.secondary">
                Checking recipient…
              </Text>
            )}
            {result?.error && (
              <VStack align="start" spacing={1}>
                <Text role="alert" fontSize="xs" color="status.error.emphasis">
                  {result.error}
                </Text>
                <Button
                  size="xs"
                  variant="link"
                  onClick={() => {
                    setLookup(null);
                    setAttempt((n) => n + 1);
                  }}
                >
                  Retry lookup
                </Button>
              </VStack>
            )}
          </FormControl>
          <Box>
            <PrivateSendAmount
              key={JSON.stringify([account.id, asset, state.rpcUrl, transferData])}
              transferData={transferData}
              asset={asset}
              amount={amount}
              units={units}
              updateAmount={setAmount}
              call={call}
            />
            {amountError && (
              <Text role="alert" fontSize="xs" color="status.error.emphasis">
                {amountError}
              </Text>
            )}
            {assetLabel(asset) === "raw units" && <CopyValue value={asset} label="token contract" />}
          </Box>
          {asset === "eth" && (
            <CalldataSection
              preparation={{
                hexData, setHexData, isHexDataExpanded, setIsHexDataExpanded,
                trimmedHexData: hexData.trim(), hexDataIsEmpty: parsed === "0x",
                isHexDataValid: transferData !== null,
              }}
              chainId={11155111}
              decodeDisabledReason={parsed === "0x" ? "Add calldata to decode." :
                transferData === null ? "Enter valid transaction data to decode." : null}
              helperText="These bytes will be public on the ETH transfer to the one-time address."
              errorText={tooLarge ? `LocalVault payment data must fit within ${LOCAL_VAULT_PAYMENT_DATA_BYTES} bytes.` : undefined}
            />
          )}
        </>
      )}
      {state?.enabled && !configure && (
        <InlineDisclosure label="Advanced details">
          <Box pt={3} px={2}>
            <Button
              variant="outline"
              size="sm"
              w="full"
              minH="44px"
              justifyContent="space-between"
              rightIcon={<ChevronRightIcon aria-hidden />}
              onClick={() => setNetwork(true)}
            >
              Network settings
            </Button>
          </Box>
        </InlineDisclosure>
      )}
    </SendForm>
  );
}
