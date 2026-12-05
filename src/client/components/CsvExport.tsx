import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { eventCsvOptions, monthlyCsvOptions } from '../../shared/csv-export';
import { downloadCsv } from '../api/client';

export function CsvExport(
  target:
    { eventId: string; carpool: boolean; lunch: boolean } | { month: string },
) {
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const options =
    'eventId' in target
      ? eventCsvOptions.filter(
          ([type]) =>
            type === 'attendance' ||
            (type === 'carpool' ? target.carpool : target.lunch),
        )
      : monthlyCsvOptions;
  const path =
    'eventId' in target
      ? `/events/${encodeURIComponent(target.eventId)}/export?`
      : `/reports/export?month=${encodeURIComponent(target.month)}&`;

  return (
    <VStack gap={2}>
      <HStack gap={2} wrap="wrap">
        {options.map(([type, label]) => (
          <Button
            key={type}
            label={label}
            variant="secondary"
            isDisabled={state === 'loading'}
            onClick={async () => {
              setState('loading');
              try {
                await downloadCsv(`${path}type=${type}`);
                setState('idle');
              } catch {
                setState('failed');
              }
            }}
          />
        ))}
      </HStack>
      {state === 'failed' && (
        <Text as="p" role="alert">
          CSVをダウンロードできませんでした
        </Text>
      )}
    </VStack>
  );
}
