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
  const [mode, setMode] = useState<'shared' | 'personal' | 'signup'>('shared');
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
                    : mode === 'personal'
                      ? await api.personalLogin(name, password)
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
                  {mode === 'signup' ? '個人アカウントを作成' : 'ログイン'}
                </Heading>
                <Text>
                  {mode === 'shared'
                    ? 'チームの共有ログインを使用します。'
                    : '個人アカウントで、所属するチームを切り替えられます。'}
                </Text>
                {mode === 'signup' && (
                  <Text>
                    所属がなくなった場合は、以前のログイン名とパスワードで再参加できます。
                  </Text>
                )}
                <label className="grid gap-2">
                  ログイン方法
                  <select
                    className="min-h-tap"
                    value={mode}
                    disabled={pending}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (
                        value !== 'shared' &&
                        value !== 'personal' &&
                        value !== 'signup'
                      )
                        return;
                      setMode(value);
                      setPassword('');
                      setError('');
                    }}
                  >
                    <option value="shared">チームの共有ログイン</option>
                    <option value="personal">個人ログイン</option>
                    <option value="signup">個人アカウントを作成</option>
                  </select>
                </label>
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
            </VStack>
          </form>
        </Section>
      </VStack>
    </Center>
  );
}
