import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

export function ScheduleFormDialog({
  title,
  dismiss,
  dirty,
  busy,
  children,
}: {
  title: string;
  dismiss: () => void;
  dirty: boolean;
  busy: boolean;
  children: (cancel: () => void) => ReactNode;
}) {
  const [discard, setDiscard] = useState(false);
  const lastContentFocus = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!discard) {
      restoreFocus.current?.focus({ preventScroll: true });
      restoreFocus.current = null;
    }
  }, [discard]);
  const cancel = () => {
    if (busy) return;
    if (discard) {
      setDiscard(false);
    } else if (dirty) {
      const active = document.activeElement;
      restoreFocus.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : lastContentFocus.current;
      setDiscard(true);
    } else dismiss();
  };
  return (
    <Dialog
      isOpen
      purpose="form"
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
      width="min(42rem, 100%)"
      maxHeight="90dvh"
    >
      <DialogHeader title={title} onOpenChange={busy ? undefined : cancel} />
      <section
        hidden={discard}
        className="min-h-0 overflow-y-auto overscroll-contain p-1"
        onFocus={(event) => {
          if (event.target instanceof HTMLElement)
            lastContentFocus.current = event.target;
        }}
      >
        {children(cancel)}
      </section>
      {discard && (
        <VStack gap={3}>
          <Text role="alert">未保存の変更を破棄しますか？</Text>
          <HStack gap={2} wrap="wrap">
            <Button
              label="編集を続ける"
              ref={(button) => {
                button?.focus();
              }}
              onClick={() => setDiscard(false)}
            />
            <Button label="破棄する" variant="destructive" onClick={dismiss} />
          </HStack>
        </VStack>
      )}
    </Dialog>
  );
}
