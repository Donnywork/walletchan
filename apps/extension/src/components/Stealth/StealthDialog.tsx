import {
  Alert,
  AlertIcon,
  Box,
  Button,
  Modal,
  ModalContent,
  ModalOverlay,
  Spinner,
  Tab,
  TabList,
  Tabs,
  Text,
  VStack,
} from "@chakra-ui/react";
import { EditIcon } from "@chakra-ui/icons";
import { useRef, useState, type ReactNode } from "react";
import type { Account } from "@/chrome/types";
import { AppHeader, AppScreen, ScreenBody } from "@/components/ui";
import HomeQuickActions from "@/components/HomeQuickActions";
import { Network } from "./Network";
import { Receive } from "./Receive";
import { Scan } from "./Scan";
import { AddressActivity } from "./AddressActivity";
import { AddressSend } from "./AddressSend";
import { AddressSwap } from "./AddressSwap";
import { AddressMessage } from "./AddressMessage";
import { useAddressPortfolio } from "./useAddressPortfolio";
import PortfolioBalanceChart from "@/components/Portfolio/PortfolioBalanceChart";
import { AddressHoldings } from "./AddressHoldings";
import { StealthAddressCard } from "./StealthAddressCard";
import { usePortfolioValueVisibility } from "@/app/home/usePortfolioValueVisibility";
import type { Asset } from "./model";
import { useStealthWallet } from "./useStealthWallet";

const sections = ["Receive", "Scan", "Activity", "Network"] as const;
type Page = (typeof sections)[number] | "Address" | "Send" | "Swap" | "Message" | "Request";
function AddressTabs({
  labels,
  index,
  change,
  name,
}: {
  labels: readonly string[];
  index: number;
  change(value: number): void;
  name: string;
}) {
  return (
    <Tabs variant="unstyled" index={index} onChange={change}>
      <TabList aria-label={name} borderBottomWidth="1px" borderColor="border.subtle">
        {labels.map((label) => (
          <Tab
            key={label}
            flex={1}
            px={1}
            minH="44px"
            color="fg.secondary"
            position="relative"
            _selected={{
              color: "fg.primary",
              _after: {
                content: '""',
                position: "absolute",
                bottom: "-1px",
                left: "50%",
                transform: "translateX(-50%)",
                w: "28px",
                h: "3px",
                bg: "accent.highlight",
                borderTopRadius: "full",
              },
            }}
          >
            {label}
          </Tab>
        ))}
      </TabList>
    </Tabs>
  );
}

function AddressSurface({
  embedded,
  close,
  label,
  children,
  detailOpen,
}: {
  detailOpen: boolean;
  embedded: boolean;
  close(): void;
  label: string;
  children: ReactNode;
}) {
  if (embedded)
    return (
      <Box aria-label={label} w="full" maxW="480px" mx="auto">
        {children}
      </Box>
    );
  return (
    <Modal isOpen onClose={close} size="full" closeOnEsc={!detailOpen}>
      <ModalOverlay bg="surface.base" />
      <ModalContent
        aria-label={label}
        w="full"
        maxW="480px"
        mx="auto"
        my={0}
        h="100dvh"
        minH={0}
        border={0}
        borderRadius={0}
        boxShadow="none"
      >
        <AppScreen>{children}</AppScreen>
      </ModalContent>
    </Modal>
  );
}
export function StealthDialog({
  account,
  ownAddresses,
  initialAddress,
  embedded = false,
  onClose,
}: {
  account: Pick<Account, "id" | "type" | "address" | "displayName">;
  ownAddresses: string[];
  initialAddress?: string;
  embedded?: boolean;
  onClose(): void;
}) {
  const wallet = useStealthWallet(account.id);
  const state = wallet.state;
  const { hideValue, toggleHideValue } = usePortfolioValueVisibility();
  const [page, setPage] = useState<Page>(initialAddress ? "Address" : "Receive");
  const [child, setChild] = useState(initialAddress);
  const detailHost = useRef<HTMLDivElement>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const activityPage = embedded ? {} : { detailHost, onDetailChange: setDetailOpen };
  const [childTab, setChildTab] = useState(0);
  const [sendAsset, setSendAsset] = useState<Asset>();
  const openSend = (asset?: Asset) => {
    setSendAsset(asset);
    setPage("Send");
  };
  const match = state?.matches.find((m) => m.stealthAddress.toLowerCase() === child?.toLowerCase());
  const viewingAddress = page === "Address" && match;
  const portfolio = useAddressPortfolio(
    viewingAddress ? account.address : undefined,
    viewingAddress ? match.balances : [],
  );
  const address = (page === "Request" && state?.pendingVault?.from) || child || account.address;
  const atChild = !!child;
  const pending = state?.pendingVault;
  const nextRequest = () => setPage("Request");
  const back = () => {
    if (atChild && page !== "Address") setPage("Address");
    else if (atChild && !initialAddress) {
      setChild(undefined);
      setPage("Activity");
    } else if (!atChild && page === "Request") setPage("Activity");
    else onClose();
  };
  return (
    <AddressSurface
      embedded={embedded}
      close={onClose}
      detailOpen={detailOpen}
      label={atChild ? "Stealth address" : "Stealth payments"}
    >
      <Box display={detailOpen ? "none" : "contents"}>
        {(!embedded || page !== "Address") && (
          <AppHeader
            title={
              page === "Address"
                ? "Stealth address"
                : page === "Message"
                  ? "Sign message"
                  : page === "Request"
                    ? "LocalVault approval"
                    : atChild
                      ? page
                      : "Stealth payments"
            }
            onBack={back}
          />
        )}
        <ScreenBody pt={4} pb={6}>
          <VStack align="stretch" spacing={4} w="full">
            <StealthAddressCard
              key={address}
              address={address}
              child={atChild && child?.toLowerCase() === address.toLowerCase()}
              label={atChild ? "Ethereum Sepolia" : account.displayName || "LocalVault account"}
            />
            {wallet.error && (
              <Alert role="alert" status="error">
                <AlertIcon />
                {wallet.error}
              </Alert>
            )}
            {!state ? (
              wallet.error ? (
                <Button onClick={() => void wallet.run(wallet.refresh)}>Try again</Button>
              ) : (
                <Spinner />
              )
            ) : (
              <>
                {!atChild && page !== "Request" && (
                  <AddressTabs
                    labels={sections}
                    name="Stealth payments"
                    index={sections.findIndex((s) => s === page)}
                    change={(i) => setPage(sections[i])}
                  />
                )}
                {!state.enabled && page !== "Network" && (
                  <Button variant="outline" onClick={() => setPage("Network")}>
                    Set up Sepolia RPC
                  </Button>
                )}
                {page === "Network" && <Network key={state.rpcUrl} state={state} wallet={wallet} />}
                {page === "Scan" && state.enabled && <Scan wallet={wallet} state={state} />}
                {page === "Receive" && (
                  <Receive wallet={wallet} state={state} onlyRegistration owner={account.address} />
                )}
                {page === "Activity" && (
                  <>
                    <AddressActivity
                      {...activityPage}
                      hidden={hideValue}
                      state={state}
                      wallet={wallet}
                      openAddress={(a) => {
                        setChild(a);
                        setChildTab(1);
                        setPage("Address");
                      }}
                    />
                    {!state.matches.length && !state.withdrawals.length && (
                      <Text color="fg.secondary">No saved stealth activity yet.</Text>
                    )}
                  </>
                )}
                {page === "Request" && (
                  <Receive showSetup={false} wallet={wallet} state={state} owner={account.address} />
                )}
                {pending &&
                  (page === "Activity" ||
                    page === "Send" ||
                    page === "Swap" ||
                    (page === "Address" && pending.from?.toLowerCase() === child?.toLowerCase())) && (
                    <Button variant="outline" onClick={nextRequest}>
                      Open pending {pending.kind === "register" ? "registration" : "LocalVault request"}
                    </Button>
                  )}
                {page === "Address" && match && (
                  <>
                    <VStack align="stretch" spacing={2}>
                      <PortfolioBalanceChart
                        key={match.stealthAddress}
                        address={match.stealthAddress}
                        totalValueUsd={portfolio.totalUsd}
                        loading={portfolio.loading}
                        hideValue={hideValue}
                        onToggleHideValue={toggleHideValue}
                        refreshTrigger={portfolio.refreshTrigger}
                        refreshDisabled={!state.enabled || wallet.busy}
                        onRefresh={() =>
                          wallet.run(async () => {
                            portfolio.refreshPrices();
                            await wallet.call("refresh", { stealthAddress: match.stealthAddress });
                          })
                        }
                      />
                    </VStack>
                    <HomeQuickActions
                      moreLabel="Sign"
                      moreIcon={<EditIcon boxSize="18px" />}
                      onSend={() => openSend()}
                      onSwap={() => setPage("Swap")}
                      onMore={() => setPage("Message")}
                    />
                    <AddressTabs
                      labels={["Assets", "Activity"]}
                      name="Address sections"
                      index={childTab}
                      change={setChildTab}
                    />
                    {childTab === 0 ? (
                      <AddressHoldings
                        holdings={portfolio.holdings}
                        hidden={hideValue}
                        send={openSend}
                      />
                    ) : (
                      <AddressActivity
                        {...activityPage}
                        wallet={wallet}
                        state={state}
                        address={address}
                        hidden={hideValue}
                      />
                    )}
                  </>
                )}
                {atChild && !match && <Text>This address is no longer saved for this account.</Text>}
                {page === "Send" && match && !pending && state.enabled && (
                  <AddressSend
                    initialAsset={sendAsset}
                    match={match}
                    owner={account.address}
                    ownAddresses={ownAddresses}
                    wallet={wallet}
                    prepared={nextRequest}
                  />
                )}
                {page === "Swap" && match && !pending && state.enabled && (
                  <AddressSwap match={match} wallet={wallet} prepared={nextRequest} />
                )}
                {page === "Message" && match && <AddressMessage match={match} wallet={wallet} />}
              </>
            )}
          </VStack>
        </ScreenBody>
      </Box>
      {!embedded && (
        <Box
          ref={detailHost}
          display={detailOpen ? "flex" : "none"}
          flexDirection="column"
          h="full"
          minH={0}
        />
      )}
    </AddressSurface>
  );
}
