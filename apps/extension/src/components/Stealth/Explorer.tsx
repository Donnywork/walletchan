import { Link } from "@chakra-ui/react";
import { ExternalLinkIcon } from "@chakra-ui/icons";
import type { ReactNode } from "react";
import { SEPOLIA_ETHERSCAN_URL } from "@/constants/externalUrls";
import { REGISTRY } from "@/chrome/stealth/deployment";

export function Explorer({ path, children }: { path: string; children: ReactNode }) {
  return (
    <Link
      href={SEPOLIA_ETHERSCAN_URL + path}
      isExternal
      rel="noopener noreferrer"
      fontSize="sm"
      textDecoration="underline"
      textUnderlineOffset="3px"
    >
      {children} <ExternalLinkIcon mx="2px" />
    </Link>
  );
}
export function RegistryLink() {
  return <Explorer path={`/address/${REGISTRY}#readContract`}>Public registry</Explorer>;
}
