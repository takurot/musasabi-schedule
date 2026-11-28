import { memberInput, type MemberInput } from '../../shared/member-input';

const keys = {
  姓: 'lastName',
  名: 'firstName',
  学年: 'grade',
  ふりがな: 'furigana',
  所属グループ: 'groupName',
  在籍状態: 'status',
  背番号: 'jerseyNumber',
  入団日: 'joinedAt',
  退団日: 'leftAt',
  表示順: 'displayOrder',
} as const;

function splitCsv(text: string) {
  const lines: string[][] = [];
  let row: string[] = [],
    field = '',
    state: 'plain' | 'quoted' | 'closed' = 'plain';
  const nextField = () => {
    row.push(field);
    field = '';
    state = 'plain';
  };
  const nextRow = () => {
    nextField();
    lines.push(row);
    row = [];
  };
  const limit = 81;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (state === 'quoted') {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') state = 'closed';
      else field += ch;
    } else if (ch === ',') nextField();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      nextRow();
      if (lines.length > limit) return null;
    } else if (ch === '"' && state === 'plain' && field === '')
      state = 'quoted';
    else if (state === 'closed' || ch === '"') return null;
    else field += ch;
  }
  if (state === 'quoted') return null;
  if (row.length || field !== '' || state === 'closed') nextRow();
  return lines.length <= limit ? lines : null;
}

export function parseMembersCsv(text: string) {
  const records = splitCsv(text.replace(/^\uFEFF/, ''));
  const [header, ...rows] = records ?? [];
  if (
    !header ||
    !rows.length ||
    new Set(header).size !== header.length ||
    header.some((label) => !Object.hasOwn(keys, label)) ||
    !['姓', '名', '学年'].every((key) => header.includes(key))
  )
    return {
      errors: [
        {
          row: 1,
          message: 'CSVの見出し・形式・件数を確認してください（最大80件）',
        },
      ],
    };
  const members: MemberInput[] = [];
  const errors: { row: number; message: string }[] = [];
  for (const [idx, values] of rows.entries()) {
    const map = Object.fromEntries(
      header.map((label, i) => {
        const key = keys[label as keyof typeof keys],
          value = values[i]?.trim();
        return [
          key,
          ['grade', 'jerseyNumber', 'displayOrder'].includes(key) && value
            ? Number(value)
            : value || undefined,
        ];
      }),
    );
    const checked = memberInput.safeParse(map);
    if (!checked.success || values.length !== header.length)
      errors.push({
        row: idx + 2,
        message: '選手情報の形式を確認してください',
      });
    else members.push(checked.data);
  }
  return errors.length ? { errors } : { members };
}
