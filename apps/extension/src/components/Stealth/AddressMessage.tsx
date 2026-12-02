import { Button, FormControl, FormLabel, Select, Text, Textarea, VStack } from "@chakra-ui/react";
import { useState } from "react";
import { CopyValue } from "./CopyValue";
import { EnvelopeExchange } from "./EnvelopeExchange";
import type { Match } from "./model";
import type { Wallet } from "./useStealthWallet";
import { messageRequest, verifyMessageReply } from "@/chrome/localVault/personalMessage";
export function AddressMessage({ match, wallet }: { match: Match; wallet: Wallet }) {
  const [rpc, setRpc] = useState(false);
  const [input, setInput] = useState("");
  const [request, setRequest] = useState<ReturnType<typeof messageRequest>>();
  const [enabledForDapps, setEnabledForDapps] = useState(false);
  const [signature, setSignature] = useState("");
  const clear = () => {
    setSignature("");
    setRequest(undefined);
  };
  return (
    <VStack align="stretch" spacing={3}>
      <Text fontSize="sm" color="fg.secondary">
        To receive signing prompts from a connected site, add this address to the wallet account picker and
        select it for that site.
      </Text>
      <Button
        variant="outline"
        isDisabled={wallet.busy || enabledForDapps}
        onClick={() =>
          void wallet.run(async () => {
            await wallet.call("enableAddressForDapps", { stealthAddress: match.stealthAddress });
            setEnabledForDapps(true);
          })
        }
      >
        {enabledForDapps ? "Available in account picker" : "Use this address with dapps"}
      </Button>
      <FormControl>
        <FormLabel>Sign with this address</FormLabel>
        <Select
          value={rpc ? "rpc" : "text"}
          onChange={(e) => {
            clear();
            setInput("");
            setRpc(e.target.value === "rpc");
          }}
        >
          <option value="text">Personal message</option>
          <option value="rpc">Dapp personal_sign request</option>
        </Select>
      </FormControl>
      <FormControl>
        <FormLabel>{rpc ? "Dapp request JSON" : "Message"}</FormLabel>
        <Textarea
          value={input}
          onChange={(e) => {
            clear();
            setInput(e.target.value);
          }}
        />
      </FormControl>
      {!request && (
        <Button
          variant="brand"
          isDisabled={!input || wallet.busy}
          onClick={() => void wallet.run(async () => setRequest(messageRequest(match, input, rpc)))}
        >
          Review message
        </Button>
      )}
      {request && !signature && (
        <>
          <Text whiteSpace="pre-wrap" overflowWrap="anywhere">
            {request.text}
          </Text>
          <EnvelopeExchange
            key={request.id}
            envelope={request.envelope}
            busy={wallet.busy}
            instruction="In LocalVault, choose sign and compare the message and signing address before approving."
            submitLabel="Verify signature"
            submit={(reply) =>
              void wallet.run(async () => setSignature(await verifyMessageReply(request, reply)))
            }
          />
        </>
      )}
      {signature && request && (
        <>
          <Text fontWeight="600">Verified signature</Text>
          <CopyValue label="signature" value={signature} />
          {request.rpcId !== undefined && (
            <>
              <Text>Dapp response</Text>
              <CopyValue
                label="dapp response"
                value={JSON.stringify({ jsonrpc: "2.0", id: request.rpcId, result: signature })}
              />
            </>
          )}
        </>
      )}
    </VStack>
  );
}
