import { Box, Button, Heading, HStack, Image, Text, VStack } from "@chakra-ui/react";
import { CheckCircleIcon, TimeIcon, WarningIcon } from "@chakra-ui/icons";
import { useEffect, useRef, useState } from "react";
import { AppHeader, AppScreen, AssetDeltaRow, InlineDisclosure, ScreenBody } from "@/components/ui";
import { SummaryRow } from "@/components/TransactionDetails/SummaryRow";
import { CopyButton } from "@/components/CopyButton";
import ChainIcon from "@/components/ChainIcon";
import MiddleTruncatedAddress from "@/components/MiddleTruncatedAddress";
import { activityIcons } from "./AddressActivityEntry";
import { activityAmount, type ActivityRecord } from "./activityModel";
import { assetLabel, displayAmount } from "./model";
import { Explorer, RegistryLink } from "./Explorer";
import { receiptMessage, type CheckedReceipt } from "./receiptStatus";
import type { Wallet } from "./useStealthWallet";
import { ETH_NATIVE_ASSET_LOGO_URL } from "@/lib/chains";

function AddressValue({ address, copyLabel = "Copy address" }: { address: string; copyLabel?: string }) {
  return (
    <HStack minW={0} maxW="70%" title={address} fontFamily="mono" fontSize="sm">
      <MiddleTruncatedAddress address={address} />
      <CopyButton value={address} label={copyLabel} />
    </HStack>
  );
}

export function StealthTransactionDetails({
  row,
  hidden,
  wallet,
  enabled,
  back,
  openAddress,
}: {
  row: ActivityRecord;
  hidden: boolean;
  wallet: Wallet;
  enabled: boolean;
  back(): void;
  openAddress?(address: string): void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [receipt, setReceipt] = useState<CheckedReceipt>();
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const Icon = activityIcons[row.kind];
  const confirmed = row.status === "confirmed" || row.status === "success";
  const failed = ["failed", "reverted", "dropped"].includes(row.status);
  const StatusIcon = confirmed
    ? CheckCircleIcon
    : failed
      ? WarningIcon
      : row.status === "announced"
        ? Icon
        : TimeIcon;
  const status = confirmed ? "Confirmed" : row.status.charAt(0).toUpperCase() + row.status.slice(1);
  const label = row.payment && assetLabel(row.payment.asset);
  const asset = label === "raw units" ? "ERC-20" : label;
  const logo =
    asset === "ETH" ? ETH_NATIVE_ASSET_LOGO_URL : asset === "USDC" ? "/preview-assets/usdc.svg" : undefined;
  const amount = activityAmount(row, hidden);
  const explorerPath = row.hash && "/tx/" + row.hash + (row.kind === "announcement" ? "#eventlog" : "");
  const card = {
    bg: "surface.raised",
    borderWidth: "1px",
    borderColor: "border.default",
    borderRadius: "lg",
    overflow: "hidden",
  } as const;
  return (
    <AppScreen
      maxW="480px"
      mx="auto"
      aria-label="Transaction details"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          back();
        }
      }}
    >
      <AppHeader
        title="Transaction details"
        onBack={back}
        backLabel="Back to Activity"
        headingRef={heading}
      />
      <ScreenBody pt={2} pb={6}>
        <VStack spacing={4} align="stretch">
          <VStack spacing={2} py={2}>
            <Box boxSize={9} display="grid" placeItems="center" bg="surface.raised" borderRadius="md">
              {logo ? <Image alt="" src={logo} boxSize={6} /> : <Icon aria-hidden boxSize={5} />}
            </Box>
            <Text fontWeight="700" textAlign="center">
              {row.title}
            </Text>
          </VStack>
          <HStack
            justify="center"
            spacing={3}
            flexWrap="wrap"
            color="fg.secondary"
            fontSize="xs"
            fontWeight="600"
            pb={2}
          >
            <HStack
              spacing={1}
              color={
                confirmed ? "status.success.emphasis" : failed ? "status.error.emphasis" : "fg.secondary"
              }
            >
              <StatusIcon />
              <Text>{status}</Text>
            </HStack>
            <HStack spacing={1}>
              <ChainIcon chainId={11155111} chainName="Ethereum Sepolia" size="16px" withChip />
              <Text>Ethereum Sepolia</Text>
            </HStack>
            {explorerPath && <Explorer path={explorerPath}>Explorer</Explorer>}
          </HStack>

          {row.direction && row.payment && (
            <Box as="section">
              <Heading as="h2" size="md" mb={3}>
                Balance changes
              </Heading>
              <Box {...card} px={3}>
                <AssetDeltaRow
                  direction={row.direction}
                  asset={asset}
                  amount={amount}
                  media={logo && <Image alt="" src={logo} boxSize={7} />}
                />
              </Box>
            </Box>
          )}

          <Box as="section">
            <Heading as="h2" size="md" mb={3}>
              Transaction summary
            </Heading>
            <Box {...card}>
              <SummaryRow label="Action" divider={false}>
                <Text fontWeight="600" textAlign="end">
                  {row.title}
                </Text>
              </SummaryRow>
              {asset && (
                <SummaryRow label="Asset">
                  <HStack>
                    {logo && <Image alt="" src={logo} boxSize={5} />}
                    <Text>{asset}</Text>
                  </HStack>
                </SummaryRow>
              )}
              {label === "raw units" && row.payment && (
                <SummaryRow label="Token contract">
                  <AddressValue address={row.payment.asset} />
                </SummaryRow>
              )}
              {!row.direction && amount && (
                <SummaryRow label="Amount">
                  <Text>{amount}</Text>
                </SummaryRow>
              )}
              {row.from && (
                <SummaryRow label="From">
                  <AddressValue address={row.from} />
                </SummaryRow>
              )}
              {row.recipient && (
                <SummaryRow label="Recipient">
                  <AddressValue address={row.recipient} />
                </SummaryRow>
              )}
              {row.address && row.address !== row.recipient && (
                <SummaryRow label="Stealth address">
                  <AddressValue address={row.address} />
                </SummaryRow>
              )}
              {row.transfers?.map((hash, i, list) => (
                <SummaryRow key={hash} label={list.length > 1 ? "Transfer " + (i + 1) : "Transfer"}>
                  <Explorer path={"/tx/" + hash}>
                    {hash.slice(0, 8)}…{hash.slice(-6)}
                  </Explorer>
                </SummaryRow>
              ))}
              {row.event && (
                <SummaryRow label="Announcement">
                  <Explorer path={"/tx/" + row.event.transactionHash + "#eventlog"}>View log</Explorer>
                </SummaryRow>
              )}
              {row.registry && (
                <SummaryRow label="Registry">
                  <RegistryLink />
                </SummaryRow>
              )}
            </Box>
          </Box>
          {row.feeWei !== undefined && (
            <SummaryRow label="Network fee" divider={false}>
              <Text>{hidden ? "••••" : displayAmount(row.feeWei, "eth")}</Text>
            </SummaryRow>
          )}
          {row.timestamp !== undefined && (
            <Text fontSize="xs" color="fg.muted" align="center">
              {new Date(row.timestamp).toLocaleString()}
            </Text>
          )}
          {row.checkReceipt && row.hash && (
            <Button
              variant="outline"
              isDisabled={!enabled || wallet.busy}
              onClick={() =>
                void wallet.run(async () => {
                  setReceipt(await wallet.call<CheckedReceipt>("checkReceipt", { hash: row.hash }));
                })
              }
            >
              Check receipt
            </Button>
          )}
          {receipt && (
            <Text role="status" fontSize="sm">
              {receiptMessage(receipt)}
            </Text>
          )}
          {row.checkReceipt && wallet.error && (
            <Text role="alert" fontSize="sm">
              {wallet.error}
            </Text>
          )}
          {(row.hash || row.event) && (
            <InlineDisclosure label="Advanced details">
              {row.hash && (
                <SummaryRow label="Transaction hash" divider={false}>
                  <AddressValue address={row.hash} copyLabel="Copy transaction hash" />
                </SummaryRow>
              )}
              {row.event && (
                <>
                  <SummaryRow label="Announcement block">
                    <Text>{row.event.blockNumber.toLocaleString()}</Text>
                  </SummaryRow>
                  <SummaryRow label="Log index">
                    <Text>{row.event.logIndex}</Text>
                  </SummaryRow>
                </>
              )}
            </InlineDisclosure>
          )}
          {openAddress && row.address && (
            <Button variant="outline" onClick={() => openAddress(row.address!)}>
              Open address
            </Button>
          )}
        </VStack>
      </ScreenBody>
    </AppScreen>
  );
}
