import { useEffect, useRef, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { watchUpdates, type UpdateAction, type UpdateState } from './update';

export function PwaUpdate() {
  const [state, setState] = useState<UpdateState>({
    action: null,
    applying: false,
  });
  const [confirmation, setConfirmation] = useState<UpdateAction | null>(null);
  const subscription = useRef<ReturnType<typeof watchUpdates> | null>(null);
  useEffect(() => {
    if (
      !import.meta.env.PROD ||
      !window.isSecureContext ||
      !navigator.serviceWorker
    )
      return;
    const observer = watchUpdates(navigator.serviceWorker, setState, () =>
      location.reload(),
    );
    subscription.current = observer;
    return () => {
      subscription.current = null;
      observer.dispose();
    };
  }, []);

  return (
    <>
      {state.applying && (
        <Banner
          status="info"
          container="section"
          title="アプリを更新しています…"
        />
      )}
      {state.action && (
        <Banner
          status="info"
          container="section"
          title="アプリの更新があります"
          endContent={
            <Button
              label="更新して再読み込み"
              variant="primary"
              onClick={() => setConfirmation(state.action)}
            />
          }
        />
      )}
      {confirmation && (
        <AlertDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setConfirmation(null);
          }}
          title="アプリを更新しますか？"
          description="保存中の操作や保存結果が確認できていない回答を確認してください。再読み込みすると未保存の入力が失われます。"
          actionLabel="再読み込みする"
          cancelLabel="あとで"
          actionVariant="primary"
          onAction={() => {
            setConfirmation(null);
            subscription.current?.apply(confirmation);
          }}
        />
      )}
    </>
  );
}
