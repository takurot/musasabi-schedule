import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { readDevice, writeDevice } from '../hooks/device-settings';

export function OperatorSettings({ teamId }: { teamId: string }) {
  const [operator, setOperator] = useState(() => readDevice(teamId).operator);
  const [feedback, setFeedback] = useState<'saved' | 'invalid'>();
  return (
    <details>
      <summary className="min-h-tap cursor-pointer content-center text-accent focus-visible:outline-2 focus-visible:outline-accent">
        操作者名の設定
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setFeedback(writeDevice(teamId, { operator }) ? 'saved' : 'invalid');
        }}
      >
        <VStack gap={2} align="start">
          <TextInput
            label="操作者名"
            description="この端末から行った回答や管理操作の履歴に記録されます。"
            value={operator}
            onChange={(value) => {
              setOperator(value);
              setFeedback(undefined);
            }}
            status={
              feedback === 'invalid'
                ? {
                    type: 'error',
                    message: '操作者名は20文字以内で入力してください',
                  }
                : undefined
            }
          />
          <Button label="操作者名を保存" type="submit" />
          {feedback === 'saved' && <p role="status">この端末に保存しました</p>}
        </VStack>
      </form>
    </details>
  );
}
