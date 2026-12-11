import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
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
}: {
  data: Data;
  rows: Participant[];
  visibleLunchNumbers: ReadonlySet<number>;
  stale: boolean;
}) {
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
        <Heading level={2} id="summary-title">
          日付別集計
        </Heading>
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
            <ul role="list" className="space-y-2">
              {exceptionStatuses.flatMap((status) =>
                rows
                  .filter((row) => row.attendance === status)
                  .map((row) => (
                    <li key={row.memberId} className="grid gap-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Text as="span" className="min-w-0 wrap-anywhere">
                          {row.name}
                        </Text>
                        <Text
                          as="span"
                          className={
                            status === 'absent'
                              ? 'rounded-md bg-answer-absent px-2 py-0.5 text-white!'
                              : 'rounded-md bg-schedule-warning/15 px-2 py-0.5 text-schedule-warning!'
                          }
                        >
                          {attendanceLabels[status]}
                        </Text>
                      </p>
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
                  <ul role="list" className="space-y-2">
                    {orderedLunches.map(({ row, orders }) => (
                      <li key={row.memberId} className="grid gap-1">
                        <p className="grid grid-cols-2 items-baseline gap-2">
                          <Text as="span" className="min-w-0 wrap-anywhere">
                            {row.name}
                          </Text>
                          <Text
                            as="span"
                            type="supporting"
                            className="min-w-0 text-right wrap-anywhere"
                          >
                            合計 {payment(orders, menuPrices)}
                          </Text>
                        </p>
                        <Text as="p" className="wrap-anywhere">
                          {orders
                            .map(
                              ({ menuNumber, quantity }) =>
                                `#${menuNumber} × ${quantity}`,
                            )
                            .join('、')}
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
