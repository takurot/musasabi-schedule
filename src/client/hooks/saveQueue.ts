import { isAttending } from '../../shared/answer-options';
import { answerLunchOrders } from '../../shared/schemas';
import type {
  AnswerPatch,
  ConfirmedAnswer,
  Participant,
} from '../../shared/schemas';
import { Rejected } from '../api/client';
export type State =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'rejected'
  | 'uncertain'
  | 'conflict'
  | 'reconciled';
type Change = Omit<AnswerPatch, 'version'>;
function changedField(change: Change | undefined) {
  if (change?.attendance !== undefined) return 'attendance';
  if (change?.carpool !== undefined) return 'carpool';
  if (change?.remarks !== undefined) return 'remarks';
  if (
    change?.lunchOrders !== undefined ||
    change?.lunchQuantity !== undefined ||
    change?.lunchType !== undefined
  )
    return 'lunch';
}
export class SaveQueue {
  state: State = 'idle';
  row: Participant;
  private pending: Change[] = [];
  private failed: ReturnType<typeof changedField>;
  get failedField() {
    return this.failed;
  }
  constructor(
    row: Participant,
    private save: (patch: AnswerPatch) => Promise<ConfirmedAnswer>,
    private notify: () => void,
    private confirmed: () => void,
  ) {
    this.row = row;
  }
  get blocked() {
    return (
      this.state === 'rejected' ||
      this.state === 'uncertain' ||
      this.state === 'conflict' ||
      this.state === 'reconciled'
    );
  }
  get pinned() {
    return this.blocked || this.state === 'saving';
  }
  get draft() {
    return this.pending.reduce<Participant>(
      (row, patch) => ({
        ...row,
        ...(patch.attendance && !isAttending(patch.attendance)
          ? {
              carpool: 'unanswered' as const,
              lunchType: 0,
              lunchQuantity: 0,
              lunchOrders: [],
            }
          : {}),
        ...patch,
      }),
      this.row,
    );
  }
  enqueue(change: Change) {
    if (this.blocked) return;
    this.pending.push(change);
    if (this.state === 'saving') {
      this.notify();
      return;
    }
    void this.drain();
  }
  private async drain() {
    this.state = 'saving';
    this.notify();
    try {
      while (this.pending.length) {
        const saved = await this.save({
          ...this.pending[0],
          version: this.row.version,
        });
        if (
          saved.memberId !== this.row.memberId ||
          saved.version !== this.row.version + 1
        )
          throw new Error('Non-causal success response');
        this.row = {
          ...this.row,
          ...saved,
          lunchOrders: answerLunchOrders(saved),
        };
        this.pending.shift();
        this.confirmed();
        this.notify();
      }
      this.state = 'saved';
    } catch (error) {
      this.failed = changedField(this.pending[0]);
      this.pending = [];
      this.state =
        error instanceof Rejected
          ? error.code === 'VERSION_CONFLICT'
            ? 'conflict'
            : 'rejected'
          : 'uncertain';
    }
    this.notify();
  }
  reconcile(row: Participant) {
    this.row = row;
    this.state = 'reconciled';
    this.notify();
  }
  dismiss() {
    if (this.state === 'reconciled') {
      this.failed = undefined;
      this.state = 'idle';
      this.notify();
    }
  }
}
