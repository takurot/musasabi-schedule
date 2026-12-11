import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { monthlyCsvOptions } from '../../shared/csv-export';
import { downloadCsv } from '../api/client';

export function CsvExport({ month }: { month: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const path = `/reports/export?month=${encodeURIComponent(month)}&`;

  return (
    <VStack gap={2}>
      <HStack gap={2} wrap="wrap">
        {monthlyCsvOptions.map(([type, label]) => (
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
