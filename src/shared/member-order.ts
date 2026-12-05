const collator = new Intl.Collator('ja');
type OrderedMember = {
  id: string;
  displayOrder?: number | null;
  grade: number;
  furigana?: string | null;
};
const rank = (displayOrder: OrderedMember['displayOrder']) =>
  displayOrder !== undefined && displayOrder !== null && displayOrder > 0
    ? displayOrder
    : Number.MAX_SAFE_INTEGER;

export function compareMemberDisplay(a: OrderedMember, b: OrderedMember) {
  return (
    rank(a.displayOrder) - rank(b.displayOrder) ||
    a.grade - b.grade ||
    Number(a.furigana == null) - Number(b.furigana == null) ||
    collator.compare(a.furigana ?? '', b.furigana ?? '') ||
    a.id.localeCompare(b.id, 'en')
  );
}
