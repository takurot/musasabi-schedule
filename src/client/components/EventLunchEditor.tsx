import { useEffect, useRef } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  defaultLunchMenuNumbers,
  lunchMenuUpdate,
  maxLunchMenuNumber,
  type EventLunchMenuDraft,
  type LunchMenu,
} from '../../shared/lunch-menu';

export type LunchChoice = Omit<EventLunchMenuDraft, 'priceYen'> & {
  price: string;
  orderedQuantity: number;
};

export const emptyLunchChoice = (menuNumber: number): LunchChoice => ({
  menuNumber,
  name: null,
  price: '',
  description: null,
  enabled: true,
  orderedQuantity: 0,
});

type OrderedMenu = LunchMenu & { orderedQuantity: number };
export const lunchChoices = (menus: OrderedMenu[] | undefined) =>
  menus?.length
    ? menus.map((menu) => ({
        ...emptyLunchChoice(menu.menuNumber),
        name: menu.name,
        price: menu.priceYen?.toString() ?? '',
        description: menu.description,
        enabled: menu.enabled,
        orderedQuantity: menu.orderedQuantity,
      }))
    : defaultLunchMenuNumbers.map(emptyLunchChoice);

export function prepareLunchChoices(
  choices: LunchChoice[],
  initialMenus: OrderedMenu[] | undefined,
) {
  const menus: EventLunchMenuDraft[] = [];
  const priceChanges: string[] = [];
  let changed = false;
  for (const choice of choices) {
    const price = choice.price.trim();
    const parsed = lunchMenuUpdate.safeParse({
      name: choice.name?.trim() || null,
      priceYen: price === '' ? null : /^\d+$/.test(price) ? Number(price) : NaN,
      description: choice.description?.trim() || null,
      enabled: choice.enabled,
    });
    if (!parsed.success)
      return {
        error: `弁当の番号${choice.menuNumber}の名称・価格・説明を確認してください。`,
      };
    const before = initialMenus?.find(
      (menu) => menu.menuNumber === choice.menuNumber,
    );
    if (
      !before ||
      before.name !== parsed.data.name ||
      before.description !== parsed.data.description ||
      before.priceYen !== parsed.data.priceYen ||
      before.enabled !== parsed.data.enabled
    )
      changed = true;
    if (before && before.priceYen !== parsed.data.priceYen)
      priceChanges.push(`番号${before.menuNumber}`);
    menus.push({ menuNumber: choice.menuNumber, ...parsed.data });
  }
  return { menus, priceChanges, changed };
}

export function EventLunchEditor({
  enabled,
  onEnabledChange,
  choices,
  onChange,
  readOnly,
  recurring,
}: {
  enabled: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  choices: LunchChoice[];
  onChange: (choices: LunchChoice[]) => void;
  readOnly: boolean;
  recurring: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (location.hash === '#lunch') section.current?.focus();
  }, []);
  const update = (menuNumber: number, change: Partial<LunchChoice>) =>
    onChange(
      choices.map((choice) =>
        choice.menuNumber === menuNumber ? { ...choice, ...change } : choice,
      ),
    );

  return (
    <section
      id="lunch"
      aria-labelledby={onEnabledChange ? 'lunch-heading' : undefined}
      tabIndex={-1}
      ref={section}
    >
      <VStack gap={2}>
        {onEnabledChange && (
          <>
            <Heading id="lunch-heading" level={2}>
              この予定の弁当
            </Heading>
            <CheckboxInput
              label="弁当を有効にする"
              value={enabled}
              onChange={onEnabledChange}
              isDisabled={readOnly}
            />
          </>
        )}
        {enabled && (
          <>
            {readOnly ? (
              <Text as="p" type="supporting">
                受付終了・中止の予定では弁当の設定を更新できません。
              </Text>
            ) : (
              <Text as="p" type="supporting">
                番号だけで受付を開始できます。メニュー名や価格は後から入力できます。
              </Text>
            )}
            {recurring && (
              <Text as="p" type="supporting">
                同時に登録する繰り返し予定に、同じ選択肢を設定します。
              </Text>
            )}
            {choices.map((choice) => {
              const {
                menuNumber,
                name,
                price,
                description,
                enabled,
                orderedQuantity,
              } = choice;
              return (
                <Collapsible
                  key={menuNumber}
                  defaultIsOpen={false}
                  trigger={
                    <Text wordBreak="break-word">
                      番号{menuNumber}
                      {name && ` ${name}`} ·{' '}
                      {enabled
                        ? readOnly
                          ? '受付終了'
                          : '受付中'
                        : '受付停止'}{' '}
                      · 注文{orderedQuantity}個
                    </Text>
                  }
                >
                  <VStack gap={2}>
                    <CheckboxInput
                      label="注文を受け付ける"
                      value={enabled}
                      onChange={(enabled) => update(menuNumber, { enabled })}
                      isDisabled={readOnly}
                    />
                    <TextInput
                      label="メニュー名（任意）"
                      value={name ?? ''}
                      onChange={(name) => update(menuNumber, { name })}
                      isReadOnly={readOnly}
                    />
                    <TextInput
                      label="価格（円・任意）"
                      inputMode="numeric"
                      placeholder="未定"
                      value={price}
                      onChange={(price) => update(menuNumber, { price })}
                      isReadOnly={readOnly}
                    />
                    <TextArea
                      label="説明（任意）"
                      value={description ?? ''}
                      onChange={(description) =>
                        update(menuNumber, { description })
                      }
                      isReadOnly={readOnly}
                    />
                  </VStack>
                </Collapsible>
              );
            })}
            {!readOnly && (
              <Button
                label="選択肢を追加"
                isDisabled={choices.length >= maxLunchMenuNumber}
                onClick={() =>
                  onChange([...choices, emptyLunchChoice(choices.length + 1)])
                }
              />
            )}
          </>
        )}
      </VStack>
    </section>
  );
}
