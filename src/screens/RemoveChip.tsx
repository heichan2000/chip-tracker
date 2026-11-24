import { useNav } from '../app/nav';
import type { SheetProps } from '../app/screens';
import { Button, Caption, Sheet } from '../ui';

/**
 * Placeholder sheet. Build from the exit sheet in design/2026-11-23-phone-v1/screens/ExitSheet.dc.html
 * (and Prototype.dc.html sheetExit); target screenshots/09-remove-chip-sheet.png.
 */
export function RemoveChip({ params }: SheetProps<'RemoveChip'>) {
  const nav = useNav();
  return (
    <Sheet
      title={`Remove slot ${params.slot}`}
      onClose={nav.closeSheet}
      footer={
        <>
          <Button variant="secondary" onClick={nav.closeSheet}>
            CANCEL
          </Button>
          <Button dim>REMOVE</Button>
        </>
      }
    >
      <Caption>Sheet placeholder: Stand By / Rework / Fail plus a reason.</Caption>
    </Sheet>
  );
}
