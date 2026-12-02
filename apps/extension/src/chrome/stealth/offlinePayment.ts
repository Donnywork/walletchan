import {
  keccak256,
  serializeTransaction,
  stringToHex,
  type Hex,
  type TransactionSerializableEIP1559,
} from "viem";
import {
  buildSignTransactionRequest,
  parseLocalVaultResponse,
  verifyLocalVaultSignedTransaction,
} from "../localVault/envelope";
import { paymentCalls, type PreparedSend } from "./send";

/** Use the mined nonces for previous steps and the live nonce for the current
 * step. Only the selected transaction is signed. LocalVault reviews all calls. */
export function offlinePaymentRequest(
  draft: PreparedSend,
  tx: TransactionSerializableEIP1559,
  index: number,
  session: string,
  network: string,
  stealth?: { account: string; ephemeralPubKey: Hex },
) {
  const nonce = tx.nonce;
  if (draft.atomic || nonce === undefined)
    throw Error("LocalVault requires ordered payment transactions");
  if (index > 0 && nonce <= draft.steps[index - 1].nonce!)
    throw Error("The Sepolia RPC has not advanced past the previous payment nonce yet. Try again.");

  const unsignedTx = serializeTransaction(tx);
  const payment = paymentCalls(draft).map((call, i) =>
    serializeTransaction({
      ...tx,
      to: call.to,
      value: call.value,
      data: call.data,
      gas: BigInt(draft.steps[i].gas),
      nonce: i < index ? draft.steps[i].nonce! : nonce + i - index,
    }),
  );
  if (payment[index] !== unsignedTx)
    throw Error("The transaction differs from the reviewed payment step");
  const binding = [session, network, draft.id, draft.accountId, index, payment, stealth];
  const id = keccak256(stringToHex(JSON.stringify(binding))).slice(2);
  const envelope = buildSignTransactionRequest({
    id, chainId: 11155111, from: draft.account, unsignedTx, payment, stealth, recipientPublicKey: draft.recipientPublicKey,
  });
  return { id, envelope, unsignedTx };
}

export async function verifyPaymentReply(
  request: ReturnType<typeof offlinePaymentRequest>,
  from: string,
  text: string,
) {
  const response = parseLocalVaultResponse(text);
  if (response.id !== request.id)
    throw Error("This response belongs to another step or an expired request. Refresh the signing request and sign it in LocalVault.");
  if (response.kind === "error") throw Error("LocalVault declined this payment step");
  await verifyLocalVaultSignedTransaction({ ...response, from, unsignedTx: request.unsignedTx });
  return response.signedTx;
}
