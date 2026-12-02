import { Button, Text, VStack } from "@chakra-ui/react";
import { useState } from "react";
import { EnvelopeExchange } from "./EnvelopeExchange";
import { useStealthWallet } from "./useStealthWallet";

export function DappMessageApproval({
  accountId,
  sigId,
  onConfirmed,
}: {
  accountId: string;
  sigId: string;
  onConfirmed?: () => void;
}) {
  const wallet = useStealthWallet(accountId);
  const [envelope, setEnvelope] = useState("");
  return (
    <VStack align="stretch" spacing={3}>
      {wallet.error && (
        <Text role="alert" color="status.error.fg">
          {wallet.error}
        </Text>
      )}
      {!envelope ? (
        <Button
          variant="brand"
          isDisabled={wallet.busy}
          onClick={() =>
            void wallet.run(async () => {
              const result = await wallet.call<{ envelope: string }>("prepareDappMessage", { sigId });
              setEnvelope(result.envelope);
            })
          }
        >
          Review in LocalVault
        </Button>
      ) : (
        <EnvelopeExchange
          envelope={envelope}
          busy={wallet.busy}
          instruction="In LocalVault, choose sign. Compare the signing address and the dapp’s message before approving."
          submitLabel="Verify and share with dapp"
          submit={(response) =>
            void wallet.run(async () => {
              await wallet.call("submitDappMessage", { sigId, response });
              onConfirmed?.();
            })
          }
        />
      )}
    </VStack>
  );
}
