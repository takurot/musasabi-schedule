import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import type { Participant, Summary as Data } from '../../shared/schemas';
import { LineShare } from './LineShare';
import { CsvExport } from './CsvExport';
const rate = (n: number | null) =>
  n === null ? '―' : `${Math.round(n * 100)}%`;
const yen = (n: number) => `${n.toLocaleString('ja-JP')} 円`;
export function Summary({
  data,
  rows,
  stale,
  shareText,
  canExport = false,
}: {
  data: Data;
  rows: Participant[];
  stale: boolean;
  shareText?: string;
  canExport?: boolean;
}) {
  const values = [
    ['出席', data.present],
    ['欠席', data.absent],
    ['未回答', data.unanswered],
    ['回答率', rate(data.responseRate)],
    ['出席予定率', rate(data.attendanceRate)],
  ];
  return (
    <section id="summary" className="scroll-mt-4">
      <VStack gap={3}>
        <Heading level={2}>日付別集計</Heading>
        <LineShare key={shareText} text={shareText} />
        {canExport && <CsvExport eventId={data.eventId} />}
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
        {data.carpool && (
          <Card>
            <VStack gap={1}>
              <Heading level={3}>乗合集計</Heading>
              <Text>
                必要 {data.carpool.required} ／ 不要 {data.carpool.notRequired}{' '}
                ／ 未回答 {data.carpool.unanswered}
              </Text>
              <Text>乗合希望者</Text>
              <ul>
                {rows
                  .filter(
                    (r) =>
                      r.attendance === 'present' && r.carpool === 'required',
                  )
                  .map((r) => (
                    <li key={r.memberId}>{r.name}</li>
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
                  const menu = data.lunch?.pricing?.menus[i];
                  return (
                    <li key={i}>
                      <Text>
                        {menu?.name ?? `種類 ${i + 1}`}: {n} 個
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
