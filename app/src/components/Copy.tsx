import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { ICopy } from './Icons';
import { useToast } from './Toast';

/** Copies a value (an address, a link) and says so. */
export function CopyButton({ text, label, className = 'copybtn', children }: { text: string; label: string; className?: string; children?: ReactNode }) {
  const t = useT();
  const toast = useToast();
  return (
    <button
      type="button"
      className={className}
      aria-label={children ? undefined : label}
      title={children ? undefined : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast({ text: t('Copied', '已复制') });
        } catch {
          toast({ text: t('Could not copy. Select the text and copy it instead.', '无法复制，请手动选择文本复制。'), bad: true });
        }
      }}
    >
      <ICopy width={18} height={18} />
      {children}
    </button>
  );
}
