import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';
import { attendanceBreakdown } from '../../shared/answer-counts';
import { attendanceLabels } from '../../shared/answer-options';
import { currentMonth, moveMonth } from '../../shared/jst';
import { api } from '../api/client';
import { CsvExport } from '../components/CsvExport';
import { useResource } from '../hooks/useResource';

const attendanceColumns = [
  {
    key: 'present',
    icon: 'success',
    color: 'text-schedule-success',
  },
  {
    key: 'late',
    icon: 'warning',
    color: 'text-schedule-warning',
  },
  {
    key: 'early',
    icon: 'warning',
    color: 'text-schedule-warning',
  },
  {
    key: 'absent',
    icon: 'error',
    color: 'text-schedule-danger',
  },
  {
    key: 'unanswered',
    icon: 'warning',
    color: 'text-schedule-warning',
  },
] as const;

export function MonthlyReport({ canExport = false }: { canExport?: boolean }) {
  const [month, setMonth] = useState(currentMonth);
  const { data, failed, retry } = useResource(month, api.monthlyReport);

  return (
    <Layout contentWidth={960}>
      <LayoutContent padding={0}>
        <VStack padding={4} gap={8}>
          <VStack gap={6} paddingBlockEnd={4}>
            <HStack gap={3} vAlign="center" wrap="wrap">
              <Heading level={1}>月間集計</Heading>
              <Button label="この月の予定を開く" href={`/?month=${month}`} />
            </HStack>
            <HStack gap={3} vAlign="center" wrap="wrap">
              <Button
                label="前月"
                isDisabled={month === '0001-01'}
                onClick={() => setMonth((value) => moveMonth(value, -1))}
              />
              <Text>
                {month.slice(0, 4)}年{Number(month.slice(5))}月
              </Text>
              <Button
                label="翌月"
                isDisabled={month === '9999-12'}
                onClick={() => setMonth((value) => moveMonth(value, 1))}
              />
              <Button label="今月" onClick={() => setMonth(currentMonth())} />
            </HStack>
            {canExport && <CsvExport key={month} month={month} />}
            <Text as="p" color="secondary">
              出欠は参加予定の回答です。終了した予定の出席率には遅刻・早退も出席として含めます。
            </Text>
          </VStack>
          {failed ? (
            <section role="alert">
              <VStack gap={2}>
                <Text>月間集計を取得できませんでした</Text>
                <Button label="再試行" onClick={retry} />
              </VStack>
            </section>
          ) : !data ? (
            <p role="status">月間集計を読み込み中…</p>
          ) : data.members.length === 0 ? (
            <Text>対象の予定はありません</Text>
          ) : (
            <Table density="compact">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>選手</TableHeaderCell>
                  <TableHeaderCell>出欠</TableHeaderCell>
                  <TableHeaderCell>出席率</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.members.map((member) => {
                  const counts = attendanceBreakdown(member);
                  return (
                    <TableRow key={member.memberId}>
                      <TableCell>
                        <p className="break-all">{member.name}</p>
                        <Text as="p" type="supporting" color="secondary">
                          {member.grade}年
                        </Text>
                        <Text as="p" type="supporting" color="secondary">
                          対象予定 {member.total}件
                        </Text>
                      </TableCell>
                      <TableCell>
                        <VStack gap={1}>
                          {attendanceColumns.map(({ key, icon, color }) => (
                            <HStack key={key} gap={1} vAlign="center">
                              <Icon icon={icon} className={color} size="xsm" />
                              <Text type="inherit">
                                {attendanceLabels[key]} {counts[key]}
                              </Text>
                            </HStack>
                          ))}
                        </VStack>
                      </TableCell>
                      <TableCell>
                        <p className="text-center font-kpi font-bold tabular-nums">
                          {member.attendanceRate === null
                            ? '―'
                            : `${Math.round(member.attendanceRate * 100)}%`}
                        </p>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
