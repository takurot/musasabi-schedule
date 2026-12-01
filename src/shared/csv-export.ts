export const csvIntentHeader = 'X-Musasabi-Export';

export const eventCsvOptions = [
  ['attendance', '日付別出欠CSV'],
  ['carpool', '乗合希望CSV'],
  ['lunch-orders', '弁当注文CSV'],
  ['lunch-summary', '弁当集計CSV'],
] as const;

export const monthlyCsvOptions = [
  ['attendance', '月間出欠CSV'],
  ['summary', '月間集計CSV'],
] as const;
