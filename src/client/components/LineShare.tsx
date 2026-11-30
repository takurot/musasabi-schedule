import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Layout';
import { TextArea } from '@astryxdesign/core/TextArea';

export function LineShare({ text }: { text?: string }) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    if (!text) return;
    setResult('idle');
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  return (
    <VStack gap={2}>
      <Button
        label="LINE共有用テキストをコピー"
        isDisabled={!text}
        clickAction={copy}
      />
      {result === 'copied' && text && <p role="status">コピーしました</p>}
      {result === 'failed' && text && (
        <>
          <p role="status">
            コピーできませんでした。下のテキストを選択してコピーしてください。
          </p>
          <TextArea
            label="LINE共有用テキスト"
            value={text}
            isReadOnly
            rows={6}
          />
        </>
      )}
    </VStack>
  );
}
