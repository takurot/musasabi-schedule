import { useEffect } from 'react';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Heading, Text } from '@astryxdesign/core/Text';
import { maxLunchMenuNumber } from '../../shared/lunch-menu';
import { maxLunchQuantity } from '../../shared/schemas';

const guide = [
  {
    id: 'quick-start',
    title: 'クイックスタート',
    chapters: [
      {
        id: 'create-event',
        title: '予定を登録する',
        audience: '管理者のみ',
        steps: [
          '月間予定で「予定を登録」を押します。',
          '予定名と開催日を入力し、集合時刻と回答の対象となる選手を設定します。',
          'お弁当を受け付ける場合は、使用する番号にチェックを入れます。初期状態は #1〜#5 で、行の追加や削除もできます。',
          '「予定を保存」を押し、月間予定に表示されたことを確認します。',
        ],
        note: 'お弁当が未定なら、番号だけ有効にしておけます。保存後、予定詳細の上部で「当番」から在籍選手の名字を選べます。',
        alt: '予定登録の画面。予定名と開催日の入力欄がある。',
        caption: '予定登録画面の入力例',
        width: 544,
        height: 1440,
      },
      {
        id: 'answer',
        title: '出欠を入力する',
        steps: [
          '月間予定から回答する予定を開き、対象選手の行を探します。',
          '「出欠」から出席・遅刻・早退・欠席を選びます。空欄は未回答です。',
          '乗合が有効な予定では、出席・遅刻・早退を選ぶと「行き」「帰り」「往復」「-」から選べます。「-」は乗合不要です。',
          '必要に応じて「備考」に連絡事項を入力します。出欠・乗合・備考は自動で保存されます。「保存済み」を確認します。',
        ],
        note: '弁当や乗合の回答済みの選手を欠席・未回答にすると、取り消しの確認が出る場合があります。',
        alt: '選手の回答欄。出欠を出席に設定し、保存済みと表示された例。',
        caption: '選手ごとの回答欄',
        width: 526,
        height: 74,
      },
      {
        id: 'lunch',
        title: 'お弁当を入力する',
        steps: [
          '予定詳細で対象選手の「お弁当」欄の「-」または「あり」を押します。',
          '写真が登録されているときは、「写真1を拡大」などを押して内容を確認できます。',
          `「お弁当の注文」で、番号ごとに必要な個数を選びます。たとえば、#1を1個、#3を2個なら合計3個です。選手1人につき合計${maxLunchQuantity}個まで注文できます。`,
          '個数の変更は自動で保存されます。取り消す番号は0個に戻し、「保存済み」を確認して閉じます。',
        ],
        note: '弁当欄を操作できないときは、予定で弁当が有効か、出欠が「出席」「遅刻」「早退」のいずれかを確認します。',
        alt: 'お弁当の注文画面。写真の拡大ボタンと、1番を1個、3番を2個に設定した例。',
        caption: '写真を確認して、番号ごとに個数を選ぶ',
        width: 544,
        height: 446,
      },
      {
        id: 'attendance',
        title: '回答一覧で出欠を確認する',
        steps: [
          '予定詳細の「回答一覧」で、選手ごとの出欠を確認します。',
          '絞り込みを使っているときは、「絞り込みをリセット」を押すと対象者全員の回答を確認できます。',
          '出席は青、遅刻・早退は黄、欠席は赤です。出欠欄が空欄のときは未回答です。',
        ],
        note: '回答は該当する選手の行で変更できます。変更した行に「保存済み」と表示されたことを確認します。',
        alt: '予定詳細の回答一覧。選手、出欠、乗合、お弁当、備考の列と絞り込みをリセットするボタンがある。',
        caption: '絞り込みをリセットして対象者全員の出欠を確認する',
        width: 528,
        height: 349,
      },
      {
        id: 'daily-summary',
        title: '日付別集計を見る',
        steps: [
          '予定詳細の下にある「日付別集計」までスクロールします。回答一覧を絞り込んでも、集計は対象者全員分です。',
          '「遅刻・早退・欠席」では該当する選手と備考、未回答の人数を確認できます。乗合が有効な予定では「乗合集計」に希望の方向と選手名が表示されます。',
          'お弁当が有効な予定では、お弁当集計で種類ごとの個数と合計を確認できます。注文があるときは「選手別の注文内訳」を開くと、選手ごとの注文と合計が表示されます。価格が未定の注文があると、金額は「未確定」と表示されます。',
        ],
        note: '管理者が月単位のCSVを保存する場合は、「メニュー」から「月間集計」を開き、「月間出欠CSV」または「月間集計CSV」を選びます。',
        alt: '日付別集計。欠席の備考、乗合希望者、お弁当の選手別注文内訳と合計の表示例。',
        caption: '予定ごとの回答を集計で確認する',
        width: 528,
        height: 622,
      },
    ],
  },
  {
    id: 'team-guide',
    title: 'チーム管理ガイド',
    chapters: [
      {
        id: 'lunch-management',
        title: 'お弁当の選択肢と写真を管理する',
        audience: '管理者のみ',
        steps: [
          'お弁当が有効で回答受付中の予定を開き、「お弁当の選択肢」の編集ロックを解除します。',
          '番号ごとに名前と価格を入力し、欄を離して「お弁当の設定を保存しました」を確認します。注文済みの価格を変えるときは、内容を確認して「価格変更を確定」を押します。',
          `「お弁当の行を追加」で最大${maxLunchMenuNumber}種類まで設定できます。不要な行はゴミ箱で削除できます。注文がある行は削除できません。`,
          '「写真1を選ぶ」または「写真2を選ぶ」で、メニュー表などの写真を2枚まで登録できます。「写真を処理中…」が消え、写真が表示されたことを確認します。',
          '写真は拡大・変更・削除ができます。作業が終わったら編集をロックします。',
        ],
        note: '写真はJPEG・PNGに対応しています。大きな画像は対応できる範囲で端末内で縮小します。HEICはJPEGかPNGに変換してください。保存できない場合は写真枠にエラーが表示され、登録済みの写真は残ります。',
        alt: 'お弁当の選択肢の編集画面。編集ロックの状態、写真の操作、番号ごとの名前と価格の入力欄がある。',
        caption: '写真と番号ごとの名前・価格を設定する',
        width: 528,
        height: 439,
      },
      {
        id: 'players',
        title: '選手を登録・編集する',
        audience: '管理者のみ',
        steps: [
          'メニュー → 設定 → 選手管理を開きます。',
          '新規の場合は「選手を登録」、登録済みの場合は対象選手の「編集」を押します。',
          '氏名・学年などを入力し、「選手情報を保存」を押します。',
        ],
        note: '選手は予定の回答対象です。ログインするユーザーは招待で登録します。選手が既存の予定に表示されない場合は、対象条件を確認し、該当する場合は編集画面の「今後の予定に追加」を使います。',
        alt: '選手登録の画面。氏名を入力する欄がある。',
        caption: '新しい選手の情報を登録する',
        width: 400,
        height: 888,
      },
      {
        id: 'teams',
        title: 'チームを作成・切り替える',
        audience: '個人アカウントが必要',
        steps: [
          '初めての方は、ログイン画面の「アカウント作成」で「新しいチームを作成」を選びます。',
          'ログイン済みの方は、メニューの「設定」または「個人設定」から「所属チーム」を開きます。新しいチーム名を入力し、「チームを作成」を押します。',
          '所属一覧の「利用中」で現在のチームを確認できます。別のチームを使うときは、そのチームの「切り替える」を押します。',
        ],
        note: '現在のチームで一般ユーザーでも新しいチームを作成できます。作成したチームでは管理者になります。',
        alt: '所属チームの画面。利用中のチームとチーム作成の入力欄がある。',
        caption: '利用中のチームを確認する',
        width: 528,
        height: 365,
      },
      {
        id: 'invite',
        title: 'ユーザーを招待・管理する',
        audience: '管理者のみ',
        steps: [
          '設定の「チームへの招待と所属」で「一般メンバーの招待コードを発行」を押します。コードは1回限りです。招待する相手にコードと、画面に表示される有効期限（JST）を伝えます。',
          '相手は、初めてなら「アカウント作成」で「招待コードで参加」を選びます。個人アカウントを持っていれば、「所属チーム」の「招待コードで参加」から入力します。',
          '所属一覧で役割を確認します。個人アカウントの管理者は、同じチームの一般メンバーを「管理者にする」ことができます。確認画面でチーム名と相手を確かめてから確定します。',
          '一般メンバーをチームから外す場合は、対象者の「所属を解除」を選び、「所属解除を確定」を押します。',
        ],
        note: '昇格した人は、そのチームに入り直すと管理機能を使えます。所属解除では対象者のこのチームへのアクセスが失効します。',
        alt: 'チームへの招待と所属の画面。一般メンバー用の招待コードを発行できる。',
        caption: '招待と所属を管理する',
        width: 528,
        height: 185,
      },
    ],
  },
];

export function Help() {
  useEffect(() => {
    const anchor = location.hash.slice(1);
    if (
      anchor === 'help-contents' ||
      guide.some(
        ({ id, chapters }) =>
          id === anchor || chapters.some((chapter) => chapter.id === anchor),
      )
    ) {
      document.getElementById(anchor)?.scrollIntoView?.();
    }
  }, []);

  return (
    <Layout height="auto">
      <LayoutContent isScrollable={false} padding={0}>
        <VStack gap={6} paddingBlockEnd={8}>
          <header className="grid gap-2 border-b border-border pb-4">
            <Heading level={1}>ヘルプ</Heading>
            <Text as="p" color="secondary">
              予定の登録から出欠・弁当の回答、チームの管理まで。
            </Text>
            <Text as="p" color="secondary" type="supporting">
              画面例には架空のチームと選手を使っています。
            </Text>
          </header>

          <section className="grid items-start gap-6 md:grid-cols-[minmax(10rem,1fr)_minmax(0,4fr)]">
            <nav
              id="help-contents"
              aria-labelledby="help-contents-title"
              className="scroll-mt-4 rounded-lg border border-border bg-surface p-4 md:sticky md:top-4"
            >
              <VStack gap={3}>
                <Heading id="help-contents-title" level={2}>
                  目次
                </Heading>
                {guide.map(({ id, title, chapters }) => (
                  <section key={id} aria-label={title}>
                    <Text as="p" weight="semibold" type="supporting">
                      {title}
                    </Text>
                    <ul>
                      {chapters.map((chapter) => (
                        <li
                          key={chapter.id}
                          className="flex min-h-tap items-center"
                        >
                          <Link href={`#${chapter.id}`} hasUnderline>
                            {chapter.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </VStack>
            </nav>

            <VStack gap={8} className="min-w-0">
              {guide.map(({ id, title, chapters }) => (
                <section key={id} id={id} aria-labelledby={`${id}-title`}>
                  <VStack gap={4}>
                    <Heading level={2} id={`${id}-title`}>
                      {title}
                    </Heading>
                    {chapters.map((chapter) => (
                      <article
                        key={chapter.id}
                        id={chapter.id}
                        aria-labelledby={`${chapter.id}-title`}
                        tabIndex={-1}
                        className="scroll-mt-4 rounded-lg border border-border bg-surface p-4 target:border-accent"
                      >
                        <VStack gap={3}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Heading level={3} id={`${chapter.id}-title`}>
                              {chapter.title}
                            </Heading>
                            {chapter.audience && (
                              <Text
                                weight="semibold"
                                type="supporting"
                                color="secondary"
                              >
                                {chapter.audience}
                              </Text>
                            )}
                          </HStack>

                          <section className="grid items-start gap-4 lg:grid-cols-2">
                            <VStack gap={3} className="min-w-0">
                              <ol className="list-decimal space-y-2 ps-5 marker:font-semibold marker:text-accent">
                                {chapter.steps.map((step) => (
                                  <li key={step}>
                                    <Text>{step}</Text>
                                  </li>
                                ))}
                              </ol>
                              <aside className="border-s-2 border-accent bg-body p-3">
                                <Text>{chapter.note}</Text>
                              </aside>
                            </VStack>
                            <figure className="min-w-0">
                              <img
                                src={`/help/${chapter.id}.webp`}
                                alt={chapter.alt}
                                width={chapter.width}
                                height={chapter.height}
                                loading="lazy"
                                decoding="async"
                                className="mx-auto block h-auto w-full max-w-sm rounded-lg border border-border"
                              />
                              <figcaption className="mt-2 text-center">
                                <Text type="supporting" color="secondary">
                                  {chapter.caption}
                                </Text>
                                {chapter.height > chapter.width && (
                                  <p>
                                    <Link
                                      href={`/help/${chapter.id}.webp`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      hasUnderline
                                    >
                                      画面例を拡大
                                    </Link>
                                  </p>
                                )}
                              </figcaption>
                            </figure>
                          </section>
                        </VStack>
                      </article>
                    ))}
                  </VStack>
                </section>
              ))}
              <footer>
                <Link href="#help-contents" hasUnderline>
                  目次に戻る
                </Link>
              </footer>
            </VStack>
          </section>
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
