import { encodeFunctionData, erc20Abi, getAddress, isAddress, parseAbi, type Address, type Hex } from "viem";
import { PINNED_TOKEN } from "./deployment";
import type { StealthClient } from "./rpc";

// Official Uniswap v2 Router02 deployment on Ethereum Sepolia.
export const SWAP_ROUTER = getAddress("0xee567fe1712faf6149d80da1e6934e354124cfe3");
export const swapAbi = parseAbi([
  "function WETH() view returns (address)",
  "function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[])",
  "function swapExactETHForTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable returns (uint256[])",
  "function swapExactTokensForETH(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[])",
]);
export type SwapQuote = {
  sell: "eth" | "usdc";
  amount: string;
  minimum: string;
  output: string;
  wrapped: Address;
  deadline: number;
  needsApproval: boolean;
};
export type SwapIntent = {
  kind: "swap" | "approve";
  account: Address;
  stealthAddress: Address;
  ephemeralPubKey: Hex;
  sell: SwapQuote["sell"];
  amount: string;
  minimum: string;
  wrapped: Address;
  deadline: number;
};
function units(value: unknown) {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,77}$/.test(value) || BigInt(value) >= 1n << 256n)
    throw new Error("Invalid swap amount");
  return BigInt(value);
}
export async function quoteSwap(
  client: StealthClient,
  from: Address,
  sell: unknown,
  value: unknown,
): Promise<SwapQuote> {
  const amount = units(value);
  if (sell !== "eth" && sell !== "usdc") throw new Error("Select ETH or USDC");
  if ((await client.getChainId()) !== 11155111) throw new Error("Select Ethereum Sepolia");
  const wrapped = await client.readContract({ address: SWAP_ROUTER, abi: swapAbi, functionName: "WETH" });
  const token = PINNED_TOKEN.address;
  const path = sell === "eth" ? [wrapped, token] : [token, wrapped];
  const amounts = await client
    .readContract({ address: SWAP_ROUTER, abi: swapAbi, functionName: "getAmountsOut", args: [amount, path] })
    .catch(() => {
      throw new Error("No quote available for this ETH/USDC pair. Check Sepolia liquidity and your RPC.");
    });
  if (amounts.length !== 2 || amounts[0] !== amount || amounts[1] <= 1n)
    throw new Error("Invalid Sepolia swap quote");
  const allowance =
    sell === "usdc"
      ? await client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "allowance",
          args: [from, SWAP_ROUTER],
        })
      : amount;
  const block = await client.getBlock({ blockTag: "latest" });
  return {
    sell,
    amount: amount.toString(),
    wrapped,
    output: String(amounts[1]),
    minimum: String((amounts[1] * 995n) / 1000n),
    deadline: Number(block.timestamp) + 1200,
    needsApproval: allowance < amount,
  };
}
export function swapCall(intent: SwapIntent) {
  const amount = units(intent.amount);
  const minimum = units(intent.minimum);
  if (
    !Number.isSafeInteger(intent.deadline) ||
    intent.deadline <= 0 ||
    !isAddress(intent.wrapped) ||
    !["eth", "usdc"].includes(intent.sell) ||
    !/^0x0[23][0-9a-f]{64}$/i.test(intent.ephemeralPubKey)
  )
    throw new Error("Invalid swap terms");
  const token = PINNED_TOKEN.address;
  const from = getAddress(intent.stealthAddress);
  const stealth = { account: getAddress(intent.account), ephemeralPubKey: intent.ephemeralPubKey };
  if (intent.kind === "approve") {
    if (intent.sell !== "usdc" || amount === (1n << 256n) - 1n)
      throw new Error("Approval requires an exact USDC amount");
    return {
      from,
      stealth,
      to: token,
      value: 0n,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [SWAP_ROUTER, amount] }),
    };
  }
  const eth = intent.sell === "eth";
  const deadline = BigInt(intent.deadline);
  return {
    from,
    stealth,
    to: SWAP_ROUTER,
    value: eth ? amount : 0n,
    data: eth
      ? encodeFunctionData({
          abi: swapAbi,
          functionName: "swapExactETHForTokens",
          args: [minimum, [intent.wrapped, token], from, deadline],
        })
      : encodeFunctionData({
          abi: swapAbi,
          functionName: "swapExactTokensForETH",
          args: [amount, minimum, [token, intent.wrapped], from, deadline],
        }),
  };
}
