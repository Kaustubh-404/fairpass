// Minimal read-only ABI of a TapeOut processor (the circuits contract FairPass pins as CHIPS).
// Used to verify chips live: compare keccak256(netlist(id)) with FairPass's pinned *_CHIP_HASH.
export const TapeOutCircuitsAbi = [
  {
    type: 'function',
    name: 'netlist',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [{ name: '', type: 'bytes' }],
  },
  {
    type: 'function',
    name: 'circuitInfo',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [
      { name: 'nIn', type: 'uint32' },
      { name: 'nOut', type: 'uint32' },
      { name: 'nState', type: 'uint32' },
      { name: 'gateCount', type: 'uint32' },
    ],
  },
] as const;

/** ERC-1967 beacon slot of the TapeOut processor proxy (holds the beacon address). */
export const TAPEOUT_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50' as const;

/** Circuits implementation behind the beacon at the 2026-10-22 TapeOut freeze. */
export const TAPEOUT_FROZEN_IMPLEMENTATION = '0x977f217887E085D298Cb3819cDAD5A0ee35F29B2' as const;

export const TapeOutBeaconAbi = [
  { type: 'function', name: 'implementation', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] },
] as const;

export const TapeOutFactoryAbi = [
  { type: 'function', name: 'isSealed', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'bool' }] },
] as const;
