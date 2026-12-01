import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChipGlyph, chipId, useChipName, type ChipKind } from './Chip';
import { useT } from '../i18n';

export type VerdictState = 'idle' | 'checking' | 'allowed' | 'blocked';

/**
 * A rule verdict, stamped onto the page: the human outcome first ("Too high · max 22.50"), then a
 * small proof seal naming the public chip that decided it ("checked by Resale chip #17").
 * Announced politely to screen readers.
 */
export function Stamp({ state, allowed, blocked, checking, idle, note, seal, sealNote, allowedTone = 'go', blockedTone = 'stop' }: {
  state: VerdictState;
  allowed: ReactNode;
  blocked: ReactNode;
  checking?: ReactNode;
  idle?: ReactNode;
  note?: ReactNode;
  /** The chip that gave the verdict, shown as a seal line once there is a verdict. */
  seal?: ChipKind;
  /** Replaces the seal line's wording (e.g. the static landing demo). */
  sealNote?: ReactNode;
  allowedTone?: 'go' | 'calm';
  blockedTone?: 'stop' | 'calm';
}) {
  const t = useT();
  const chipName = useChipName();
  const tone = state === 'allowed' ? allowedTone : state === 'blocked' ? blockedTone : null;
  const cls = tone ? `stamp stamp--${tone}` : 'stamp stamp--wait';
  const body = state === 'allowed' ? allowed : state === 'blocked' ? blocked : state === 'checking' ? checking ?? '…' : idle ?? '…';
  const verdict = state === 'allowed' || state === 'blocked';
  // Stamp in only when the verdict changes. Typing a price re-checks on every keystroke; landing on
  // the same answer again should not replay the stamp.
  const shown = useRef<VerdictState | null>(null);
  const fresh = verdict && shown.current !== state;
  useEffect(() => {
    if (verdict) shown.current = state;
  }, [verdict, state]);
  const sealLine = verdict ? sealNote ?? (seal ? t(`checked by ${chipName(seal)} #${chipId(seal)}`, `由${chipName(seal)} #${chipId(seal)} 校验`) : null) : null;
  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      <Face className={cls} stampIn={fresh} key={state}>
        <ChipGlyph />
        <span>
          {body}
          {note && <small>{note}</small>}
          {sealLine && <small className="stamp__seal">{sealLine}</small>}
        </span>
      </Face>
    </div>
  );
}

/** Decides once, when it mounts, whether to stamp in, so a re-render mid-stamp cannot cut it short. */
function Face({ className, stampIn, children }: { className: string; stampIn: boolean; children: ReactNode }) {
  const [animate] = useState(stampIn);
  return <span className={animate ? `${className} stamp--in` : className}>{children}</span>;
}

export function verdictOf(q: { data?: boolean; isFetching: boolean; isError?: boolean }, enabled = true): VerdictState {
  if (!enabled) return 'idle';
  if (q.data === undefined) return q.isFetching ? 'checking' : 'idle';
  return q.data ? 'allowed' : 'blocked';
}
