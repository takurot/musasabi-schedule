import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Center } from '@astryxdesign/core/Center';
import { Section } from '@astryxdesign/core/Section';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, Rejected, type Session } from '../api/client';

export function Login({
  onLogin,
  passwordChanged,
}: {
  onLogin: (session: Session) => void;
  passwordChanged?: boolean;
}) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [onboarding, setOnboarding] = useState<'create' | 'join'>('create');
  const [teamName, setTeamName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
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
                const account =
                  mode === 'signup'
                    ? await api.personalSignup(
                        name,
                        password,
                        onboarding === 'create' ? { teamName } : { inviteCode },
                      )
                    : await api.login(name, password);
                onLogin(account);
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
                <Heading level={1}>
                  {mode === 'signup' ? 'アカウント作成' : 'ログイン'}
                </Heading>
                {mode === 'login' && passwordChanged && (
                  <output>
                    パスワードを変更しました。新しいパスワードでログインしてください。
                  </output>
                )}
                {mode === 'signup' && (
                  <Text>
                    所属がなくなった場合は、以前のログイン名とパスワードで再参加できます。
                  </Text>
                )}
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
                  autoComplete={
                    mode === 'signup' ? 'new-password' : 'current-password'
                  }
                  description={mode === 'signup' ? '10文字以上' : undefined}
                  isRequired
                  size="lg"
                />
                {mode === 'signup' && (
                  <>
                    <label className="grid gap-2">
                      チームへの参加方法
                      <select
                        className="min-h-tap"
                        value={onboarding}
                        onChange={(event) =>
                          setOnboarding(
                            event.target.value === 'join' ? 'join' : 'create',
                          )
                        }
                      >
                        <option value="create">新しいチームを作成</option>
                        <option value="join">招待コードで参加</option>
                      </select>
                    </label>
                    {onboarding === 'create' ? (
                      <TextInput
                        label="チーム名"
                        value={teamName}
                        onChange={setTeamName}
                        isRequired
                      />
                    ) : (
                      <TextInput
                        label="招待コード"
                        value={inviteCode}
                        onChange={setInviteCode}
                        isRequired
                        autoComplete="off"
                      />
                    )}
                  </>
                )}
              </VStack>
              {error && <output role="alert">{error}</output>}
              <Button
                type="submit"
                label={mode === 'signup' ? '作成して開始' : 'ログイン'}
                variant="primary"
                size="lg"
                width="100%"
                isLoading={pending}
              />
              <Button
                type="button"
                label={mode === 'signup' ? 'ログインに戻る' : 'アカウント作成'}
                variant="secondary"
                size="lg"
                width="100%"
                isDisabled={pending}
                onClick={() => {
                  setMode(mode === 'signup' ? 'login' : 'signup');
                  setPassword('');
                  setError('');
                }}
              />
            </VStack>
          </form>
        </Section>
      </VStack>
    </Center>
  );
}
