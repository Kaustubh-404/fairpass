import { explorerAddress } from '@fairpass/shared';
import { deployment } from '../env';
import { useT } from '../i18n';

export type ChipKind = 'sale' | 'resale' | 'escrow' | 'door';

export const chipId = (k: ChipKind) =>
  ({ sale: deployment.saleChip, resale: deployment.resaleChip, escrow: deployment.escrowChip, door: deployment.doorChip })[k];

export function useChipName() {
  const t = useT();
  return (k: ChipKind) =>
    ({
      sale: t('Sale chip', '售票芯片'),
      resale: t('Resale chip', '转售芯片'),
      escrow: t('Escrow chip', '托管芯片'),
      door: t('Door chip', '入场芯片'),
    })[k];
}

/** A little IC package: the tangible "rule chip". */
export function ChipGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 30 20" className={className} aria-hidden="true">
      {[5, 10, 15, 20, 25].map((x) => (
        <g key={x} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d={`M${x} 1.2v2.6`} />
          <path d={`M${x} 16.2v2.6`} />
        </g>
      ))}
      <rect x="2.5" y="4" width="25" height="12" rx="2" fill="currentColor" />
      <circle cx="6.5" cy="8" r="1.4" fill="var(--card, #fff)" />
    </svg>
  );
}

/** "chip #13 on X Layer", linking to the processor on the explorer. */
export function ChipLink({ kind, label }: { kind: ChipKind; label?: string }) {
  const t = useT();
  return (
    <a className="chip" href={explorerAddress(deployment.processor)} target="_blank" rel="noreferrer noopener">
      <ChipGlyph />
      <span>
        {label ?? t('chip', '芯片')} #{chipId(kind)} {t('on X Layer', '· X Layer')}
      </span>
    </a>
  );
}
