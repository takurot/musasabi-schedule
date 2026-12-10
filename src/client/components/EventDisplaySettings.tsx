import { useId, useRef, type SVGProps } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

type Photo = { slot: 1 | 2; url: string | null; revision: string | null };
type PhotoFeedback = { slot: Photo['slot']; error?: string };

function LockIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function UnlockIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 7-2" />
    </svg>
  );
}

export function TrashIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7" />
    </svg>
  );
}

export function EventLunchLock({
  locked,
  onToggle,
}: {
  locked: boolean;
  onToggle: () => void;
}) {
  return (
    <HStack gap={1}>
      <Text type="supporting">{locked ? 'ロック中' : '編集中'}</Text>
      <Button
        label={locked ? 'お弁当の編集ロックを解除' : 'お弁当の編集をロック'}
        icon={<Icon icon={locked ? LockIcon : UnlockIcon} />}
        isIconOnly
        className="min-h-tap min-w-11"
        onClick={onToggle}
      />
    </HStack>
  );
}

export function EventDuty({
  surname,
  options,
  editable,
  busy,
  onChange,
}: {
  surname: string | null;
  options: string[];
  editable: boolean;
  busy: boolean;
  onChange: (surname: string | null) => void;
}) {
  const id = useId();
  if (!editable) return <Text>当番：{surname ?? '未設定'}</Text>;
  const historical = surname !== null && !options.includes(surname);
  return (
    <HStack gap={2}>
      <label htmlFor={id}>当番</label>
      <select
        id={id}
        className="min-h-tap min-w-0 max-w-full rounded-md border border-border bg-surface px-2 text-primary"
        value={surname ?? ''}
        disabled={busy}
        onChange={(event) => onChange(event.currentTarget.value || null)}
      >
        <option value="">未設定</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        {historical && (
          <option value={surname} disabled>
            {surname}（登録時）
          </option>
        )}
      </select>
    </HStack>
  );
}

function PhotoPreview({ photo }: { photo: Photo }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useId();
  if (!photo.url) return null;
  return (
    <section>
      <button
        ref={trigger}
        type="button"
        aria-label={`写真${photo.slot}を拡大`}
        aria-haspopup="dialog"
        className="block min-h-tap w-full max-w-48 rounded-lg border border-border bg-surface p-1 text-start text-accent focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => dialog.current?.showModal()}
      >
        <img
          alt=""
          src={photo.url}
          className="block max-h-24 w-full rounded-md object-contain"
        />
        <Text as="span" color="inherit">{`写真${photo.slot}を拡大`}</Text>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        className="m-auto max-h-[85dvh] w-[calc(100%-1rem)] max-w-5xl overflow-y-auto rounded-lg border border-border bg-surface p-2 text-primary backdrop:bg-black/55"
        onClose={() => trigger.current?.focus()}
      >
        <VStack gap={2}>
          <HStack gap={2} justify="between">
            <Heading
              id={title}
              level={2}
            >{`お弁当の写真 ${photo.slot}`}</Heading>
            <Button label="閉じる" onClick={() => dialog.current?.close()} />
          </HStack>
          <img
            alt={`お弁当の写真 ${photo.slot}`}
            loading="lazy"
            src={photo.url}
            className="max-h-[69dvh] w-full rounded-md object-contain"
          />
        </VStack>
      </dialog>
    </section>
  );
}

export function EventPhotoPreviews({
  photos,
  feedback,
}: {
  photos: readonly Photo[];
  feedback?: PhotoFeedback;
}) {
  const visible = photos.filter(
    (photo) => photo.url || (feedback?.slot === photo.slot && feedback.error),
  );
  if (!visible.length) return null;
  return (
    <section aria-label="お弁当の写真" className="grid grid-cols-2 gap-2">
      {visible.map((photo) => {
        const error =
          feedback?.slot === photo.slot ? feedback.error : undefined;
        return error ? (
          <section key={photo.slot}>
            <p role="alert" className="text-schedule-danger wrap-anywhere">
              写真{photo.slot} {error}
            </p>
            <PhotoPreview photo={photo} />
          </section>
        ) : (
          <PhotoPreview key={photo.slot} photo={photo} />
        );
      })}
    </section>
  );
}

function PhotoEditorSlot({
  photo,
  disabled,
  feedback,
  onChange,
}: {
  photo: Photo;
  disabled: boolean;
  feedback?: { error?: string };
  onChange: (photo: Photo, file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const feedbackId = useId();
  return (
    <section>
      <VStack gap={1}>
        <HStack gap={1} wrap="wrap">
          <input
            ref={input}
            hidden
            type="file"
            accept="image/jpeg,image/png"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) onChange(photo, file);
            }}
          />
          <Button
            label={`写真${photo.slot}を${photo.url ? '変更' : '選ぶ'}`}
            isDisabled={disabled}
            aria-describedby={feedback ? feedbackId : undefined}
            className="min-h-tap"
            onClick={() => input.current?.click()}
          />
          {photo.url && (
            <Button
              label={`写真${photo.slot}を削除`}
              isIconOnly
              icon={<Icon icon={TrashIcon} />}
              isDisabled={disabled}
              className="min-h-tap min-w-11"
              onClick={() => onChange(photo, null)}
            />
          )}
        </HStack>
        {feedback && (
          <p
            id={feedbackId}
            role={feedback.error ? 'alert' : 'status'}
            className={
              feedback.error ? 'text-schedule-danger wrap-anywhere' : undefined
            }
          >
            {feedback.error ?? '写真を処理中…'}
          </p>
        )}
        <PhotoPreview photo={photo} />
      </VStack>
    </section>
  );
}

export function EventPhotoEditor({
  photos,
  disabled,
  feedback,
  onChange,
}: {
  photos: readonly Photo[];
  disabled: boolean;
  feedback?: PhotoFeedback;
  onChange: (photo: Photo, file: File | null) => void;
}) {
  return (
    <section aria-label="お弁当の写真" className="grid grid-cols-2 gap-2">
      {photos.map((photo) => (
        <PhotoEditorSlot
          key={photo.slot}
          photo={photo}
          disabled={disabled}
          feedback={feedback?.slot === photo.slot ? feedback : undefined}
          onChange={onChange}
        />
      ))}
    </section>
  );
}
