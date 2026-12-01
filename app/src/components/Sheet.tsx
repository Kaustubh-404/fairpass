import { useEffect, useRef, type ReactNode } from 'react';
import { IX } from './Icons';
import { useT } from '../i18n';

/** Native <dialog> as a bottom sheet on phones, a centered card on desktop. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useT();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      onClose={onClose}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby="sheet-title"
    >
      {open && (
        <>
          <div className="sheet__head">
            <h2 id="sheet-title">{title}</h2>
            <button className="iconbtn" onClick={onClose} aria-label={t('Close', '关闭')}>
              <IX width={18} height={18} />
            </button>
          </div>
          <div className="sheet__body">{children}</div>
        </>
      )}
    </dialog>
  );
}
