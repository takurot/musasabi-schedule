import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Center } from '@astryxdesign/core/Center';
import { Section } from '@astryxdesign/core/Section';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, Rejected, type Session } from '../api/client';

export function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return (
    <Center>
      <VStack width="100%">
        <Section padding={6} variant="section" width="100%" maxWidth={800}>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (pending) return;
              setPending(true);
              setError('');
              try {
                onLogin(await api.login(name, password));
              } catch (cause) {
                setError(
                  cause instanceof Rejected
                    ? cause.message
                    : 'ログインの結果を確認できません。再読み込みしてください。',
                );
              } finally {
                setPassword('');
                setPending(false);
              }
            }}
          >
            <VStack gap={6}>
              <VStack gap={2}>
                <Heading level={1}>ログイン</Heading>
                <Text>チームの共有ログインを使用します。</Text>
              </VStack>
              <VStack gap={5}>
                <TextInput
                  label="ログイン名"
                  value={name}
                  onChange={setName}
                  autoComplete="username"
                  isRequired
                  size="lg"
                />
                <TextInput
                  label="パスワード"
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="current-password"
                  isRequired
                  size="lg"
                />
              </VStack>
              {error && <output role="alert">{error}</output>}
              <Button
                type="submit"
                label="ログイン"
                variant="primary"
                size="lg"
                width="100%"
                isLoading={pending}
              />
            </VStack>
          </form>
        </Section>
      </VStack>
    </Center>
  );
}
