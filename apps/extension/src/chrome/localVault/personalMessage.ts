import { bytesToHex, getAddress, hexToBytes, recoverMessageAddress, type Address, type Hex } from "viem";
import { createLocalVaultRequestId } from "@/chrome/localVault/envelope";
type Sender = { account: string; stealthAddress: string; ephemeralPubKey: string };

export function messageRequest(match: Sender, input: string, rpc: boolean, id = createLocalVaultRequestId()) {
  let text = input;
  let rpcId: number | string | undefined;
  if (rpc) {
    const request = JSON.parse(input);
    if (
      request.method !== "personal_sign" ||
      !Array.isArray(request.params) ||
      request.params.length !== 2 ||
      typeof request.params[0] !== "string" ||
      typeof request.params[1] !== "string" ||
      getAddress(request.params[1]) !== getAddress(match.stealthAddress)
    )
      throw new Error("Paste a personal_sign request for this address.");
    if (request.id !== undefined && typeof request.id !== "string" && !Number.isSafeInteger(request.id))
      throw new Error("Invalid dapp request ID");
    rpcId = request.id;
    text = request.params[0];
    if (text.startsWith("0x")) {
      if (!/^0x(?:[0-9a-f]{2})+$/i.test(text)) throw new Error("Invalid message bytes.");
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(hexToBytes(text as Hex));
    }
  }
  const bytes = new TextEncoder().encode(text);
  if (
    !bytes.length ||
    bytes.length > 4096 ||
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== text
  )
    throw new Error("Enter 1 to 4096 bytes of UTF-8 text.");

  const from = getAddress(match.stealthAddress);
  const envelope = JSON.stringify({
    v: 1,
    id,
    method: "personal_sign",
    params: {
      chainId: 11155111,
      from,
      stealth: { account: match.account, ephemeralPubKey: match.ephemeralPubKey },
      message: bytesToHex(bytes),
    },
  });
  return { envelope, id, from, text, rpcId };
}
export async function verifyMessageReply(
  request: { id: string; from: Address; text: string },
  response: string,
) {
  if (response.length > 32768) throw new Error("Message response too large.");
  const data = JSON.parse(response);
  const sig = data?.result?.signature;
  if (
    data?.v !== 1 ||
    data.id !== request.id ||
    data.error !== undefined ||
    typeof sig !== "string" ||
    !/^0x[0-9a-f]{128}1[bc]$/i.test(sig)
  )
    throw new Error("Paste the signed response for this message.");
  if ((await recoverMessageAddress({ message: request.text, signature: sig as Hex })) !== request.from)
    throw new Error("Signature does not match this message and address.");
  return sig;
}
