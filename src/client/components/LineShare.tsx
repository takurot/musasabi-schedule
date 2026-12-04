import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Layout';
import { TextArea } from '@astryxdesign/core/TextArea';

export function LineShare({ getText }: { getText?: () => string }) {
  const [result, setResult] = useState<'copied' | { text: string }>();

  async function copy() {
    if (!getText) return;
    const text = getText();
    setResult(undefined);
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult({ text });
    }
  }
  return (
    <VStack gap={2}>
      <Button
        label="LINE共有用テキストをコピー"
        isDisabled={!getText}
        clickAction={copy}
      />
      {result === 'copied' && getText && <p role="status">コピーしました</p>}
      {typeof result === 'object' && getText && (
        <>
          <p role="status">
            コピーできませんでした。下のテキストを選択してコピーしてください。
          </p>
          <TextArea
            label="LINE共有用テキスト"
            value={result.text}
            isReadOnly
            rows={6}
          />
        </>
      )}
    </VStack>
  );
}
