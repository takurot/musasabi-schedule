import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import {
  attendanceLabels,
  carpoolLabels,
  isAttending,
} from '../../shared/answer-options';
import type { Participant } from '../../shared/schemas';

const attendanceSurface = {
  unanswered: undefined,
  present: 'bg-schedule-success-surface',
  late: 'bg-schedule-warning/15',
  early: 'bg-schedule-warning/15',
  absent: 'bg-schedule-danger-surface',
} satisfies Record<Participant['attendance'], string | undefined>;

export function AttendanceList({
  rows,
  carpoolEnabled,
  isUnconfirmed,
  onClose,
}: {
  rows: Participant[];
  carpoolEnabled: boolean;
  isUnconfirmed: (memberId: string) => boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      isOpen
      purpose="info"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      width="min(36rem, 100%)"
      maxHeight="90dvh"
    >
      <VStack gap={3} className="min-h-0">
        <DialogHeader title="出欠リスト" subtitle="対象者全員" />
        {rows.length === 0 ? (
          <Text>この予定に回答対象者はいません。</Text>
        ) : (
          <section
            aria-label="対象者全員の出欠"
            tabIndex={0}
            className="min-h-0 max-h-64 overflow-y-auto overscroll-contain rounded-lg focus-visible:outline-2 focus-visible:outline-accent md:max-h-96"
          >
            <Table density="compact" className="w-full table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell className="w-1/4">選手名</TableHeaderCell>
                  <TableHeaderCell className="w-1/6">出欠</TableHeaderCell>
                  <TableHeaderCell className="w-1/5">乗合</TableHeaderCell>
                  <TableHeaderCell>備考</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(
                  ({ memberId, name, attendance, carpool, remarks }) => {
                    const unanswered = attendance === 'unanswered';
                    const pending = isUnconfirmed(memberId);
                    const ride =
                      carpoolEnabled && isAttending(attendance)
                        ? carpool === 'unanswered'
                          ? ''
                          : carpoolLabels[carpool]
                        : '—';
                    return (
                      <TableRow
                        key={memberId}
                        className={attendanceSurface[attendance]}
                      >
                        <TableCell className="wrap-anywhere">{name}</TableCell>
                        <TableCell
                          className="wrap-anywhere"
                          aria-label={
                            unanswered && pending
                              ? '未回答（確定済み）'
                              : undefined
                          }
                        >
                          {unanswered ? '' : attendanceLabels[attendance]}
                          {!unanswered && pending && '（確定済み）'}
                        </TableCell>
                        <TableCell className="wrap-anywhere">{ride}</TableCell>
                        <TableCell className="whitespace-pre-wrap wrap-anywhere">
                          {remarks}
                        </TableCell>
                      </TableRow>
                    );
                  },
                )}
              </TableBody>
            </Table>
          </section>
        )}
        <HStack gap={2} align="end" className="shrink-0">
          <Button label="閉じる" className="min-h-tap" onClick={onClose} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
