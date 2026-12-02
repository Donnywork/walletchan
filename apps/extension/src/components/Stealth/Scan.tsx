import { Button, Flex, FormControl, FormHelperText, FormLabel, Input, Text, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { InlineDisclosure } from "@/components/ui";
import { EnvelopeExchange } from "./EnvelopeExchange";
import { Explorer } from "./Explorer";
import { parseBlock, type ScanResult } from "./model";
import type { Wallet, WalletState } from "./useStealthWallet";

export function Scan({ wallet, state }: { wallet: Wallet; state: WalletState }) {
  const batch = state.pendingScan;
  const [scannedThrough, setScannedThrough] = useState<number | null>(null);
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
      setScannedThrough(null);
      const continuous = !!rescan || (!batch && state.hasMoreScanBlocks);
      setScanning(true);
      setPauseRequested(false);
      try {
        let result = rescan
          ? await wallet.call<ScanResult>(
              "rescan",
              rescan === "all" ? {} : { startBlock: parseBlock(start.trim()) },
            )
          : batch && response !== undefined
            ? await wallet.call<ScanResult>("finishScan", { id: batch.id, response })
            : await wallet.call<ScanResult>("scan");
        if (rescan) setStart("");
        while (continuous && "more" in result && scanGeneration.current === generation)
          result = await wallet.call<ScanResult>("scan");
        if ("done" in result) setScannedThrough(result.throughBlock);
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
            : state.checkpoint !== null
              ? "WalletChan will check for new payments since your last scan."
              : state.startBlock !== null
                ? "WalletChan will check for payments from your saved starting point."
                : "WalletChan searches finalized Sepolia blocks from the earliest verified registration, or from the announcement contract’s deployment if registration history is incomplete."}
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
      {!batch && !state.hasMoreScanBlocks && scannedThrough !== null && (
        <Text fontSize="sm" role="status">
          Scan complete. If you are expecting a recent payment, scan again after Sepolia finalizes
          it.
        </Text>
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
