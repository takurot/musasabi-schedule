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
import type { Participant } from '../../shared/schemas';

const attendanceLabel = {
  present: '出席',
  absent: '欠席',
  unanswered: '未回答',
};

export function AttendanceList({
  rows,
  isUnconfirmed,
  onClose,
}: {
  rows: Participant[];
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
            <Table density="compact">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>選手名</TableHeaderCell>
                  <TableHeaderCell>出欠</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ memberId, name, attendance }) => (
                  <TableRow
                    key={memberId}
                    className={attendance === 'absent' ? 'bg-muted' : undefined}
                  >
                    <TableCell>{name}</TableCell>
                    <TableCell>
                      {attendanceLabel[attendance]}
                      {isUnconfirmed(memberId) && '（確定済み）'}
                    </TableCell>
                  </TableRow>
                ))}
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
