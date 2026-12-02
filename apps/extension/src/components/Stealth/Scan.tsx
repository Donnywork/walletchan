import { Button, Flex, FormControl, FormHelperText, FormLabel, Input, Text, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { InlineDisclosure } from "@/components/ui";
import { EnvelopeExchange } from "./EnvelopeExchange";
import { Explorer } from "./Explorer";
import { completedScanMessage, DEPLOY_BLOCK, parseBlock, type ScanResult } from "./model";
import type { Wallet, WalletState } from "./useStealthWallet";

export function Scan({ wallet, state }: { wallet: Wallet; state: WalletState }) {
  const batch = state.pendingScan;
  const [scanNotice, setScanNotice] = useState("");
  const [start, setStart] = useState("");
  const [scanning, setScanning] = useState(false);
  const [pauseRequested, setPauseRequested] = useState(false);
  const scanGeneration = useRef(0);
  useEffect(
    () => () => {
      ++scanGeneration.current;
    },
    [wallet.call, state.rpcUrl],
  );
  const runScan = (response?: string, rescan?: "all" | "block") =>
    void wallet.run(async () => {
      const generation = scanGeneration.current;
      setScanNotice("");
      const continuous = !!rescan || (!batch && state.hasMoreScanBlocks);
      setScanning(true);
      setPauseRequested(false);
      try {
        const firstBlock = rescan === "block" ? parseBlock(start.trim())
          : rescan === "all" ? DEPLOY_BLOCK
          : state.scanProgress?.nextBlock ?? (state.checkpoint === null ? state.startBlock : state.checkpoint + 1);
        let result = rescan
          ? await wallet.call<ScanResult>(
              "rescan",
              rescan === "all" ? {} : { startBlock: firstBlock },
            )
          : batch && response !== undefined
            ? await wallet.call<ScanResult>("finishScan", { id: batch.id, response })
            : await wallet.call<ScanResult>("scan");
        while (continuous && "more" in result && scanGeneration.current === generation)
          result = await wallet.call<ScanResult>("scan");
        if ("done" in result && generation === scanGeneration.current)
          setScanNotice(completedScanMessage(result.throughBlock, firstBlock, response !== undefined));
      } finally {
        setScanning(false);
        setPauseRequested(false);
      }
    });
  return (
    <VStack align="stretch" spacing={3}>
      <Text fontSize="sm" color="fg.secondary" role="status">
        {batch
          ? "Check these announcements in LocalVault."
          : state.scanProgress
            ? `Next block ${state.scanProgress.nextBlock.toLocaleString()} of ${state.scanProgress.endBlock.toLocaleString()}. Continue to search the remaining history.`
            : scanNotice || (state.checkpoint !== null
              ? `Last scan reached finalized Sepolia block ${state.checkpoint.toLocaleString()}. Scan now checks for newer announcements.`
              : state.startBlock !== null
                ? `WalletChan will check finalized Sepolia blocks starting at ${state.startBlock.toLocaleString()}.`
                : "WalletChan searches finalized Sepolia blocks from the earliest verified registration, or from the announcement contract’s deployment if registration history is incomplete.")}
      </Text>
      {batch ? (
        <EnvelopeExchange
          key={batch.id}
          envelope={batch.envelope}
          busy={wallet.busy}
          requestLabel="Scan request for LocalVault"
          copyLabel="Copy scan request"
          instruction="Copy this scan request. In the unlocked LocalVault terminal, enter stealth, then scan, and paste the copied JSON."
          submitLabel="Apply matches"
          submit={runScan}
        />
      ) : scanning ? (
        <Button
          variant="secondary"
          isDisabled={pauseRequested}
          onClick={() => {
            ++scanGeneration.current;
            setPauseRequested(true);
          }}
        >
          {pauseRequested ? "Pausing after this batch…" : "Pause scan"}
        </Button>
      ) : (
        <Button variant="brand" isDisabled={wallet.busy} onClick={() => runScan()}>
          {state.hasMoreScanBlocks ? "Continue scan" : "Scan now"}
        </Button>
      )}
      {(!batch || wallet.error) && (
        <InlineDisclosure label="Search older payments">
          <VStack align="stretch" spacing={3} pt={2}>
            <Text fontSize="sm">
              Search from the block where the Sepolia announcement contract was deployed. This
              includes payments announced before you registered.
            </Text>
            <Button
              variant="outline"
              isDisabled={wallet.busy}
              onClick={() => runScan(undefined, "all")}
            >
              Search full history
            </Button>
            <FormControl>
              <FormLabel>Start at a specific block (optional)</FormLabel>
              <FormHelperText fontSize="xs" color="fg.secondary" mb={2}>
                For a specific payment, enter the block from its announcement receipt or an earlier block.
              </FormHelperText>
              <Flex gap={2} wrap="wrap">
                <Input
                  inputMode="numeric"
                  placeholder="Enter a Sepolia block number"
                  flex="1 1 15rem"
                  minW={0}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
                <Button
                  variant="outline"
                  flex="1 0 auto"
                  isDisabled={wallet.busy || !start.trim()}
                  onClick={() => runScan(undefined, "block")}
                >
                  Search from block
                </Button>
              </Flex>
            </FormControl>
            <Text><Explorer path="/blocks">View latest blocks on Sepolia Etherscan</Explorer></Text>
          </VStack>
        </InlineDisclosure>
      )}
    </VStack>
  );
}
