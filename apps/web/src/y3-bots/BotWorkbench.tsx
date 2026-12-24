import { T, useGT } from "gt-react";
import type { ReactNode } from "react";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { useMediaQuery } from "../hooks/useMediaQuery";

export type BotPanel = {
  open: boolean | null;
  onOpenChange: (open: boolean) => void;
  closeOnNavigation: (focusTarget?: HTMLElement) => void;
  returnSheetFocus: () => HTMLElement | true;
};

export function BotWorkbench({
  main,
  context,
  panel,
  scroll = true,
}: {
  main: ReactNode;
  context: ReactNode;
  panel: BotPanel;
  scroll?: boolean;
}) {
  const gt = useGT();
  const wide = useMediaQuery({ min: 1160 });
  const open = panel.open ?? wide;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-0 lg:gap-2">
      <div
        className={
          scroll
            ? "min-w-0 flex-1 overflow-auto overscroll-contain"
            : "flex min-w-0 flex-1 flex-col overflow-hidden"
        }
      >
        {main}
      </div>
      {wide ? (
        open && (
          <aside
            className="m-3 ms-0 w-70 shrink-0 self-start overflow-hidden rounded-xl border border-border bg-card/65 stock-dark:silk-hairline-top stock-dark:silk-workbench-canvas"
            aria-label={gt`Bot details`}
          >
            <div className="max-h-[calc(100dvh-7rem)] overflow-auto overscroll-contain">
              {context}
            </div>
          </aside>
        )
      ) : (
        <Sheet open={open} onOpenChange={panel.onOpenChange}>
          <SheetPopup side="right" finalFocus={panel.returnSheetFocus}>
            <SheetHeader>
              <SheetTitle>
                <T>Bot details</T>
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-auto">{context}</div>
          </SheetPopup>
        </Sheet>
      )}
    </div>
  );
}

export function BotPageBody({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-5 sm:px-7 lg:px-10">{children}</div>
  );
}
