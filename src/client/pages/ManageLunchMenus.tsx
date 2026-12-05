import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { FileInput } from '@astryxdesign/core/FileInput';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Thumbnail } from '@astryxdesign/core/Thumbnail';
import {
  lunchMenuImageLimit,
  lunchMenuUpdate,
  type LunchMenu,
} from '../../shared/lunch-menu';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

export function ManageLunchMenus() {
  const catalog = useResource('lunch-menus', api.lunchMenus);
  const [saved, setSaved] = useState<Record<number, LunchMenu>>({});
  const [selection, setSelection] = useState<number>();
  const menus = catalog.data?.menus.map(
    (menu) => saved[menu.menuNumber] ?? menu,
  );
  const selected = menus?.find((menu) => menu.menuNumber === selection);
  return (
    <Layout height="fill">
      <LayoutContent padding={4}>
        <VStack gap={4}>
          <Heading level={1}>弁当メニュー管理</Heading>
          <Text>
            チーム共通の弁当メニューです。予定ごとの注文メニューは予定の登録・編集画面で設定できます。
          </Text>
          {menus ? (
            <List aria-label="弁当メニュー" density="balanced">
              {menus.map(({ menuNumber, name, priceYen, enabled }) => (
                <ListItem
                  key={menuNumber}
                  label={`メニュー${menuNumber} ${name ?? '名称未設定'}`}
                  description={
                    <Text type="supporting">
                      {priceYen === null
                        ? '価格未設定'
                        : `${priceYen.toLocaleString('ja-JP')}円`}{' '}
                      · {enabled ? '✓ 注文可' : '⦸ 無効'}
                    </Text>
                  }
                  endContent={
                    <Button
                      label={`メニュー${menuNumber}を編集`}
                      onClick={() => setSelection(menuNumber)}
                    />
                  }
                />
              ))}
            </List>
          ) : catalog.failed ? (
            <VStack gap={2}>
              <output
                role="alert"
                className="bg-schedule-danger-surface p-2 text-schedule-danger"
              >
                ⦸ 弁当メニューを取得できませんでした。
              </output>
              <Button label="再試行" onClick={catalog.retry} />
            </VStack>
          ) : (
            <output role="status">弁当メニューを読み込み中…</output>
          )}
          {selected && (
            <MenuEditor
              key={selected.menuNumber}
              menu={selected}
              onClose={() => setSelection(undefined)}
              onSaved={(menu) =>
                setSaved((previous) => ({
                  ...previous,
                  [menu.menuNumber]: menu,
                }))
              }
            />
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

function MenuEditor({
  menu,
  onClose,
  onSaved,
}: {
  menu: LunchMenu;
  onClose: () => void;
  onSaved: (menu: LunchMenu) => void;
}) {
  type Section = 'settings' | 'image';
  const [name, setName] = useState(menu.name ?? '');
  const [price, setPrice] = useState(menu.priceYen?.toString() ?? '');
  const [description, setDescription] = useState(menu.description ?? '');
  const [enabled, setEnabled] = useState(menu.enabled);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState<Section>();
  const [message, setMessage] = useState<{
    section: Section;
    text: string;
    error: boolean;
  }>();
  const pending = saving !== undefined;
  const number = menu.menuNumber;

  async function write(
    section: Section,
    save: () => Promise<LunchMenu>,
    message: string,
  ) {
    if (pending) return false;
    setSaving(section);
    setMessage(undefined);
    try {
      const result = await save();
      if (result.menuNumber !== number)
        throw new Error('Unexpected menu number');
      onSaved(result);
      setMessage({ section, text: message, error: false });
      return true;
    } catch (error) {
      setMessage({
        section,
        text:
          error instanceof Rejected
            ? error.message
            : '操作結果を確認できません。画面を再読み込みして確認してください。',
        error: true,
      });
      return false;
    } finally {
      setSaving(undefined);
    }
  }
  const status = saving ? (
    <output role="status">保存処理中…</output>
  ) : (
    message && (
      <output
        role={message.error ? 'alert' : 'status'}
        className={
          message.error
            ? 'bg-schedule-danger-surface p-2 text-schedule-danger'
            : 'bg-surface p-2 text-primary'
        }
      >
        {message.error ? '⦸ ' : '✓ '}
        {message.text}
      </output>
    )
  );
  const statusSection = saving ?? message?.section;

  return (
    <Dialog
      isOpen
      purpose="form"
      onOpenChange={(open) => !open && !pending && onClose()}
    >
      <DialogHeader
        title={`メニュー${number}を編集`}
        onOpenChange={pending ? undefined : onClose}
      />
      <VStack gap={4}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            const amount = price.trim();
            const input = lunchMenuUpdate.safeParse({
              name: name.trim() || null,
              priceYen:
                amount === ''
                  ? null
                  : /^\d+$/.test(amount)
                    ? Number(amount)
                    : NaN,
              description: description.trim() || null,
              enabled,
            });
            if (!input.success) {
              const field = input.error.issues[0]?.path[0];
              setMessage({
                section: 'settings',
                text:
                  field === 'priceYen'
                    ? '価格は0〜999999999の整数で入力してください。'
                    : 'メニュー名は100文字以内、説明は500文字以内で入力してください。',
                error: true,
              });
              return;
            }
            void write(
              'settings',
              () => api.writeLunchMenu(number, input.data),
              'メニュー設定を保存しました。',
            );
          }}
        >
          <VStack gap={3}>
            <TextInput
              label="メニュー名"
              value={name}
              onChange={setName}
              size="lg"
              isDisabled={pending}
            />
            <TextInput
              label="価格（円）"
              description="未設定の場合は空欄"
              inputMode="numeric"
              value={price}
              onChange={setPrice}
              size="lg"
              isDisabled={pending}
            />
            <TextArea
              label="説明"
              value={description}
              onChange={setDescription}
              isDisabled={pending}
            />
            <CheckboxInput
              label="注文を受け付ける"
              value={enabled}
              onChange={setEnabled}
              isDisabled={pending}
            />
            <Button
              label="設定を保存"
              type="submit"
              size="lg"
              variant="primary"
              isDisabled={pending}
            />
            {statusSection === 'settings' && status}
          </VStack>
        </form>
        <VStack gap={3}>
          <Heading level={3}>画像</Heading>
          {menu.imageUrl && (
            <Thumbnail
              src={menu.imageUrl}
              alt={`メニュー${number}の画像プレビュー`}
            />
          )}
          <FileInput
            label="メニュー画像"
            description="PNG または JPEG、1 MiB 以下"
            accept="image/png,image/jpeg"
            maxSize={lunchMenuImageLimit}
            isDisabled={pending}
            placeholder="画像を選択"
            value={file}
            onChange={(selection) =>
              setFile(selection instanceof File ? selection : null)
            }
          />
          <HStack gap={2} wrap="wrap">
            <Button
              label="画像を保存"
              size="lg"
              isDisabled={!file || pending}
              clickAction={async () => {
                if (
                  file &&
                  (await write(
                    'image',
                    () => api.uploadLunchMenuImage(number, file),
                    '画像を保存しました。',
                  ))
                )
                  setFile(null);
              }}
            />
            {menu.imageUrl && (
              <Button
                label="画像を削除"
                size="lg"
                variant="destructive"
                isDisabled={pending}
                clickAction={async () => {
                  await write(
                    'image',
                    () => api.removeLunchMenuImage(number),
                    '画像を削除しました。',
                  );
                }}
              />
            )}
          </HStack>
          {statusSection === 'image' && status}
        </VStack>
      </VStack>
    </Dialog>
  );
}
