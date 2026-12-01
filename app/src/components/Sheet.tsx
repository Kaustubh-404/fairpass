import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IX } from './Icons';
import { useT } from '../i18n';

/** Safety net for engines that close without a transition (styles.css exit: 150–200ms). */
const EXIT_FALLBACK_MS = 1000;

/** Native <dialog> as a bottom sheet on phones, a centered card on desktop. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const t = useT();
  // Callers drop the content the moment they close the sheet. Keep showing what it showed while it
  // slides away (decided during render, so it never collapses first), then unmount it as before.
  const last = useRef<{ title: ReactNode; children: ReactNode }>({ title, children });
  if (open) last.current = { title, children };
  const [prevOpen, setPrevOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (prevOpen !== open) {
    setPrevOpen(open);
    setLeaving(!open);
  }
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!leaving || !d) return;
    const done = () => setLeaving(false);
    const onEnd = (e: TransitionEvent) => {
      if (e.target === d && (e.propertyName === 'transform' || e.propertyName === 'opacity')) done();
    };
    d.addEventListener('transitionend', onEnd);
    const id = setTimeout(done, EXIT_FALLBACK_MS);
    return () => {
      d.removeEventListener('transitionend', onEnd);
      clearTimeout(id);
    };
  }, [leaving]);
  const shown = open ? { title, children } : leaving ? last.current : null;
  return (
    <dialog
      ref={ref}
      className="sheet"
      onClose={onClose}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby={titleId}
    >
      {shown && (
        <>
          <div className="sheet__head">
            <h2 id={titleId}>{shown.title}</h2>
            <button className="iconbtn" onClick={onClose} aria-label={t('Close', '关闭')}>
              <IX width={18} height={18} />
            </button>
          </div>
          <div className="sheet__body">{shown.children}</div>
        </>
      )}
    </dialog>
  );
}
