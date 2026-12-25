import { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  currentPasswordInput,
  personalPassword,
} from '../../shared/personal-password';
import { Rejected } from '../api/client';

export function PersonalPasswordSettings({
  changePassword,
}: {
  changePassword: (current: string, next: string) => Promise<void>;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  return (
    <section aria-labelledby="personal-password-heading">
      <VStack gap={4}>
        <Heading level={2} id="personal-password-heading">
          個人パスワードの変更
        </Heading>
        <Text>
          変更すると、すべての端末で新しいパスワードによるログインが必要になります。
        </Text>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (submitting.current) return;
            if (!currentPasswordInput.safeParse(current).success) {
              setError('現在のパスワードは1024文字以内で入力してください');
              return;
            }
            if (!personalPassword.safeParse(next).success) {
              setError(
                '新しいパスワードは10文字以上1024文字以内で入力してください',
              );
              return;
            }
            if (current === next) {
              setError('現在と異なるパスワードを入力してください');
              return;
            }
            submitting.current = true;
            setPending(true);
            setError('');
            try {
              await changePassword(current, next);
            } catch (cause) {
              if (cause instanceof Rejected) {
                setError(
                  cause.code === 'FORBIDDEN' &&
                    cause.details !== null &&
                    typeof cause.details === 'object' &&
                    'reason' in cause.details &&
                    cause.details.reason === 'current_password'
                    ? '現在のパスワードが正しくありません'
                    : cause.code === 'VERSION_CONFLICT'
                      ? 'ログイン状態が変わりました。再読み込みしてから変更してください。'
                      : cause.message,
                );
              } else {
                setError(
                  '変更を確認できません。再読み込みしてログイン状態を確認してください。',
                );
              }
            } finally {
              setCurrent('');
              setNext('');
              setPending(false);
              submitting.current = false;
            }
          }}
        >
          <VStack gap={4}>
            <TextInput
              type="password"
              label="現在のパスワード"
              value={current}
              onChange={setCurrent}
              autoComplete="current-password"
              size="lg"
              isRequired
              isDisabled={pending}
            />
            <TextInput
              type="password"
              label="新しいパスワード"
              description="10文字以上"
              value={next}
              onChange={setNext}
              autoComplete="new-password"
              size="lg"
              isRequired
              isDisabled={pending}
            />
            <Button
              label="パスワードを変更"
              type="submit"
              variant="primary"
              size="lg"
              isLoading={pending}
            />
            {error && <output role="alert">{error}</output>}
          </VStack>
        </form>
      </VStack>
    </section>
  );
}
