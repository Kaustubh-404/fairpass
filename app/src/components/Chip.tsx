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
      <circle cx="6.5" cy="8" r="1.4" style={{ fill: 'var(--card)' }} />
    </svg>
  );
}
