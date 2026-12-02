import { Interface } from "ethers";
import { erc20Abi, erc721Abi, erc1155Abi, hexToBytes, type Hex } from "viem";
import type { DecodeRecursiveResult } from "./types";

const tokenInterface = new Interface([...erc20Abi, ...erc721Abi, ...erc1155Abi]);

/** A one-time address has no contract ABI. Interpret the attached bytes on-device. */
export function decodeAttachedData(data: Hex): DecodeRecursiveResult {
  try {
    const call = tokenInterface.parseTransaction({ data });
    if (call && tokenInterface.encodeFunctionData(call.fragment, call.args) === data.toLowerCase()) {
      return {
        functionName: call.name,
        signature: call.signature,
        rawArgs: call.args,
        args: call.fragment.inputs.map((param, i) => {
          const rawValue = call.args[i];
          const value = Array.isArray(rawValue)
            ? JSON.stringify(rawValue, (_, v) => typeof v === "bigint" ? v.toString() : v)
            : String(rawValue);
          return { name: param.name, type: param.type, baseType: param.baseType, rawValue, value };
        }),
      };
    }
  } catch {
    // A selector can also be the beginning of arbitrary bytes.
  }
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(data));
    if (!value || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)) return null;
    return {
      functionName: "UTF-8 text", signature: "", rawArgs: [value],
      args: [{ name: "Text", type: "string", baseType: "string", value, rawValue: value }],
    };
  } catch {
    return null;
  }
}
