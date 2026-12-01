import { useT } from '../i18n';

/**
 * A spinner that stands alone (no words beside it). The label is read by screen readers, and shown
 * when the visitor asks for reduced motion, where the spinner stops turning.
 */
export function Spinner({ label }: { label?: string }) {
  const t = useT();
  return (
    <span className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="loading__label">{label ?? t('Loading…', '加载中…')}</span>
    </span>
  );
}
