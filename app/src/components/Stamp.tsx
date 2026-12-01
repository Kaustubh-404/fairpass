import type { ReactNode } from 'react';
import { ChipGlyph } from './Chip';

export type VerdictState = 'idle' | 'checking' | 'allowed' | 'blocked';

/** The chip's verdict, stamped onto the page. Announced politely to screen readers. */
export function Stamp({ state, allowed, blocked, checking, idle, note }: {
  state: VerdictState;
  allowed: ReactNode;
  blocked: ReactNode;
  checking?: ReactNode;
  idle?: ReactNode;
  note?: ReactNode;
}) {
  const cls = state === 'allowed' ? 'stamp stamp--go stamp--in' : state === 'blocked' ? 'stamp stamp--stop stamp--in' : 'stamp stamp--wait';
  const body = state === 'allowed' ? allowed : state === 'blocked' ? blocked : state === 'checking' ? checking ?? '…' : idle ?? '…';
  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      <span className={cls} key={state}>
        <ChipGlyph />
        <span>
          {body}
          {note && <small>{note}</small>}
        </span>
      </span>
    </div>
  );
}

export function verdictOf(q: { data?: boolean; isFetching: boolean; isError?: boolean }, enabled = true): VerdictState {
  if (!enabled) return 'idle';
  if (q.data === undefined) return q.isFetching ? 'checking' : 'idle';
  return q.data ? 'allowed' : 'blocked';
}
