import { Button, Sheet } from '../ui';
import { useNav } from './nav';
import type { SheetProps } from './screens';

/** Asked when Back (or a tab) would leave a screen with unsaved input. Keep editing is the safe choice. */
export function LeaveConfirm({ params }: SheetProps<'LeaveConfirm'>) {
  const nav = useNav();
  return (
    <Sheet
      title={params.message}
      sub="What you entered here is not saved yet."
      onClose={nav.closeSheet}
      footer={
        <>
          <Button variant="secondary" onClick={nav.closeSheet}>
            KEEP EDITING
          </Button>
          <Button onClick={() => nav.leave(params.then)}>DISCARD</Button>
        </>
      }
    />
  );
}
