import type { BuiltCircuit, Field } from '../netlist.ts';
import type { Values } from '../layout.ts';

export interface ChipDef {
  /** Stable identifier, also used for output file names. */
  key: 'sale' | 'resale' | 'escrow' | 'door';
  title: string;
  /** Plain-language rule, shown to buyers. */
  summary: string;
  inputs: Field[];
  outputs: Field[];
  /** Number of LATCH state bits (0 = combinational, use eval). */
  stateBits: number;
  build(): BuiltCircuit;
  /**
   * Reference semantics in plain code. For sequential chips `state` holds the
   * named state bits and the result includes the next state.
   */
  reference(v: Values, state?: Values): { outputs: Record<string, bigint>; nextState?: Record<string, bigint> };
}

export const big = (v: bigint | number | boolean | undefined): bigint =>
  typeof v === 'boolean' ? (v ? 1n : 0n) : BigInt(v ?? 0);
