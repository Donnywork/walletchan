import { VStack } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { AppHeader, AppScreen, ScreenBody } from "@/components/ui";

export function SendForm({
  title,
  onBack,
  sender,
  children,
  actions,
}: {
  title: string;
  onBack(): void;
  sender?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <AppScreen stickyActionClearance={4}>
      <AppHeader title={title} onBack={onBack} trailing={sender} />
      <ScreenBody pt={4} pb={4}>
        <VStack spacing={5} align="stretch">
          {children}
        </VStack>
      </ScreenBody>
      {actions}
    </AppScreen>
  );
}
