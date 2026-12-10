import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import {
  attendanceBreakdown,
  carpoolBreakdown,
} from '../../shared/answer-counts';
import {
  attendanceLabels,
  isAttending,
  isRideRequested,
} from '../../shared/answer-options';
import {
  answerLunchOrders,
  type Participant,
  type Summary as Data,
} from '../../shared/schemas';
import { compactCarpoolLabels } from './answer-presentation';
import { LineShare } from './LineShare';
import { CsvExport } from './CsvExport';
const yen = (n: number) => `${n.toLocaleString('ja-JP')} 円`;
const exceptionStatuses = ['late', 'early', 'absent'] as const;
const rideDirections = ['outbound', 'return', 'round_trip'] as const;
function payment(
  orders: ReturnType<typeof answerLunchOrders>,
  prices: ReadonlyMap<number, number | null>,
) {
  let known = 0;
  let knownCount = 0;
  let hasUnpriced = false;
  for (const { menuNumber, quantity } of orders) {
    const price = prices.get(menuNumber);
    if (price == null) {
      hasUnpriced = true;
    } else {
      known += price * quantity;
      knownCount += quantity;
    }
  }
  if (!hasUnpriced) return yen(known);
  return knownCount ? `未確定（確定分 ${yen(known)}）` : '未確定';
}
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
  const rideRequests = rows.filter(
    (row) => isAttending(row.attendance) && isRideRequested(row.carpool),
  );
  const lunch = data.lunch;
  const orderedLunches = rows
    .filter(({ attendance }) => isAttending(attendance))
    .map((row) => ({ row, orders: answerLunchOrders(row) }))
    .filter(({ orders }) => orders.length > 0);
  const menuPrices = new Map(
    lunch?.pricing?.menus.map(({ menuNumber, priceYen }) => [
      menuNumber,
      priceYen,
    ]),
  );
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
        <Card>
          <VStack gap={1}>
            <Heading level={3}>遅刻・早退・欠席</Heading>
            <Text>
              {exceptionStatuses
                .map(
                  (status) =>
                    `${attendanceLabels[status]} ${attendance[status]}人`,
                )
                .join(' ／ ')}
            </Text>
            <ul>
              {exceptionStatuses.flatMap((status) =>
                rows
                  .filter((row) => row.attendance === status)
                  .map((row) => (
                    <li key={row.memberId}>
                      <Text as="span">{row.name} </Text>
                      <Text
                        as="span"
                        className={
                          status === 'absent'
                            ? 'bg-answer-absent text-white!'
                            : 'bg-schedule-warning/15 text-schedule-warning!'
                        }
                      >
                        {attendanceLabels[status]}
                      </Text>
                      {row.remarks?.trim() && (
                        <Text
                          as="p"
                          type="supporting"
                          className="whitespace-pre-wrap wrap-anywhere"
                        >
                          {row.remarks}
                        </Text>
                      )}
                    </li>
                  )),
              )}
            </ul>
            <Text as="p" type="supporting">
              未回答 {data.unanswered}人
            </Text>
          </VStack>
        </Card>
        {rides && (
          <Card>
            <VStack gap={1}>
              <Heading level={3}>乗合集計</Heading>
              <Text>
                {rideDirections
                  .map((key) => `${compactCarpoolLabels[key]} ${rides[key]}`)
                  .join(' ／ ')}
                {rides.required > 0 &&
                  ` ／ ${compactCarpoolLabels.required} ${rides.required}`}
              </Text>
              <Text>乗合希望者</Text>
              {rideRequests.length ? (
                <ul>
                  {rideRequests.map((row) => (
                    <li key={row.memberId}>
                      {row.name}（{compactCarpoolLabels[row.carpool]}）
                    </li>
                  ))}
                </ul>
              ) : (
                <Text type="supporting">乗合希望者はいません。</Text>
              )}
            </VStack>
          </Card>
        )}
        {lunch && (
          <Card>
            <VStack gap={1}>
              <Heading level={3}>お弁当集計</Heading>
              <Text>
                合計 {lunch.total}個 ·{' '}
                {lunch.pricing?.totalYen != null
                  ? yen(lunch.pricing.totalYen)
                  : payment(
                      lunch.byType.flatMap((quantity, index) =>
                        quantity ? [{ menuNumber: index + 1, quantity }] : [],
                      ),
                      menuPrices,
                    )}
              </Text>
              <ul>
                {lunch.byType.map((quantity, index) => {
                  const menuNumber = index + 1;
                  if (!visibleLunchNumbers.has(menuNumber) && quantity === 0)
                    return null;
                  const menu = lunch.pricing?.menus.find(
                    (item) => item.menuNumber === menuNumber,
                  );
                  return (
                    <li key={menuNumber}>
                      <Text>
                        {menuNumber}番{menu?.name && ` ${menu.name}`}:{' '}
                        {quantity} 個
                      </Text>
                    </li>
                  );
                })}
              </ul>
              {orderedLunches.length > 0 && (
                <details>
                  <summary className="min-h-tap cursor-pointer py-2 text-accent focus-visible:outline-2 focus-visible:outline-accent">
                    選手別の注文内訳
                  </summary>
                  <ul>
                    {orderedLunches.map(({ row, orders }) => (
                      <li key={row.memberId}>
                        <Text className="wrap-anywhere">
                          {row.name} ·{' '}
                          {orders
                            .map(
                              ({ menuNumber, quantity }) =>
                                `#${menuNumber} × ${quantity}`,
                            )
                            .join('、')}
                        </Text>
                        <Text type="supporting">
                          合計 {payment(orders, menuPrices)}
                        </Text>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </VStack>
          </Card>
        )}
      </VStack>
    </section>
  );
}
