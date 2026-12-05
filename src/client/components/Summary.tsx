import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import {
  attendanceBreakdown,
  attendanceBreakdownKeys,
  carpoolBreakdown,
  carpoolBreakdownKeys,
} from '../../shared/answer-counts';
import {
  attendanceLabels,
  carpoolLabels,
  isAttending,
  isRideRequested,
} from '../../shared/answer-options';
import type { Participant, Summary as Data } from '../../shared/schemas';
import { LineShare } from './LineShare';
import { CsvExport } from './CsvExport';
const rate = (n: number | null) =>
  n === null ? '―' : `${Math.round(n * 100)}%`;
const yen = (n: number) => `${n.toLocaleString('ja-JP')} 円`;
export function Summary({
  data,
  rows,
  visibleLunchNumbers,
  stale,
  shareText,
  canExport = false,
}: {
  data: Data;
  rows: Participant[];
  visibleLunchNumbers: ReadonlySet<number>;
  stale: boolean;
  shareText?: () => string;
  canExport?: boolean;
}) {
  const output = useRef<HTMLDialogElement>(null);
  const outputButton = useRef<HTMLButtonElement>(null);
  const [outputOpen, setOutputOpen] = useState(false);
  useEffect(() => {
    if (outputOpen && !output.current?.open) output.current?.showModal();
  }, [outputOpen]);
  const attendance = attendanceBreakdown(data);
  const rides = data.carpool && carpoolBreakdown(data.carpool);
  const values = [
    ...attendanceBreakdownKeys.map((key) => [
      attendanceLabels[key],
      attendance[key],
    ]),
    ['回答率', rate(data.responseRate)],
    ['出席予定率', rate(data.attendanceRate)],
  ];
  return (
    <section
      id="summary"
      tabIndex={-1}
      aria-labelledby="summary-title"
      className="scroll-mt-4"
    >
      <VStack gap={3}>
        <HStack gap={2} wrap="wrap" justify="between">
          <Heading level={2} id="summary-title">
            日付別集計
          </Heading>
          {(shareText || canExport || outputOpen) && (
            <Button
              label="出力"
              ref={outputButton}
              aria-haspopup="dialog"
              onClick={() => setOutputOpen(true)}
            />
          )}
        </HStack>
        <dialog
          ref={output}
          aria-labelledby="event-output-title"
          className="m-auto w-full max-w-sm rounded-lg border border-border bg-surface p-4 text-primary"
          onClose={() => {
            setOutputOpen(false);
            (shareText || canExport
              ? outputButton.current
              : document.getElementById('summary')
            )?.focus();
          }}
        >
          {outputOpen && (
            <VStack gap={3}>
              <Heading level={2} id="event-output-title">
                出力
              </Heading>
              {canExport && (
                <section aria-labelledby="csv-output-title">
                  <VStack gap={2}>
                    <Heading level={3} id="csv-output-title">
                      CSV出力
                    </Heading>
                    <CsvExport
                      eventId={data.eventId}
                      carpool={!!data.carpool}
                      lunch={!!data.lunch}
                    />
                  </VStack>
                </section>
              )}
              <LineShare getText={shareText} />
              <Button
                label="出力を閉じる"
                onClick={() => output.current?.close()}
              />
            </VStack>
          )}
        </dialog>
        {stale && <p role="status">集計の最新値を取得できませんでした</p>}
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-5">
          {values.map(([name, count]) => (
            <Card key={name}>
              <dt>{name}</dt>
              <dd className="font-kpi text-2xl font-bold tabular-nums">
                {count}
              </dd>
            </Card>
          ))}
        </dl>
        {data.unanswered > 0 && (
          <p className="rounded-lg bg-surface p-2 text-schedule-warning">
            ⓘ 未回答が {data.unanswered} 人います
          </p>
        )}
        {rides && (
          <Card>
            <VStack gap={1}>
              <Heading level={3}>乗合集計</Heading>
              <Text>
                {carpoolBreakdownKeys
                  .map((key) => `${carpoolLabels[key]} ${rides[key]}`)
                  .join(' ／ ')}
              </Text>
              <Text>乗合希望者</Text>
              <ul>
                {rows
                  .filter(
                    (r) =>
                      isAttending(r.attendance) && isRideRequested(r.carpool),
                  )
                  .map((r) => (
                    <li key={r.memberId}>
                      {r.name}（{carpoolLabels[r.carpool]}）
                    </li>
                  ))}
              </ul>
            </VStack>
          </Card>
        )}
        {data.lunch && (
          <Card>
            <VStack gap={1}>
              <Heading level={3}>弁当集計</Heading>
              <Text>総数 {data.lunch.total}</Text>
              <ul>
                {data.lunch.byType.map((n, i) => {
                  if (!visibleLunchNumbers.has(i + 1)) return null;
                  const menu = data.lunch?.pricing?.menus.find(
                    (menu) => menu.menuNumber === i + 1,
                  );
                  return (
                    <li key={i}>
                      <Text>
                        {menu?.name
                          ? `${i + 1}番 ${menu.name}`
                          : `種類 ${i + 1}`}
                        : {n} 個
                      </Text>
                      {menu && (n > 0 || menu.priceYen !== null) && (
                        <Text>
                          小計{' '}
                          {menu.subtotalYen === null
                            ? '算出不可'
                            : yen(menu.subtotalYen)}
                        </Text>
                      )}
                    </li>
                  );
                })}
              </ul>
              {data.lunch.pricing && (
                <Text>
                  総額{' '}
                  {data.lunch.pricing.totalYen === null
                    ? '算出不可（単価未設定）'
                    : yen(data.lunch.pricing.totalYen)}
                </Text>
              )}
            </VStack>
          </Card>
        )}
      </VStack>
    </section>
  );
}
