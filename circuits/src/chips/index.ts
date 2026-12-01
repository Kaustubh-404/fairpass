import { saleChip } from './sale.ts';
import { resaleChip } from './resale.ts';
import { escrowChip } from './escrow.ts';
import { doorChip } from './door.ts';
import type { ChipDef } from './types.ts';

export const CHIPS: ChipDef[] = [saleChip, resaleChip, escrowChip, doorChip];
export { saleChip, resaleChip, escrowChip, doorChip };
export type { ChipDef };
