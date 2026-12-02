// Human messages for FairPass custom errors.
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Hex } from 'viem';
import { FairPassAbi } from './generated/abi.ts';

const CHIP = ['Sale rules', 'Resale rules', 'Escrow rules', 'Door rules'];

export const BAD_PARAMS: Record<number, string> = {
  1: 'Title must be 1–96 characters.',
  2: 'Description is too long.',
  3: 'That payment token is not accepted.',
  4: 'Price must be a whole number of cents.',
  5: 'A free event cannot have a price.',
  6: 'A free event cannot charge a resale royalty.',
  7: 'Capacity must be between 1 and 1,000,000.',
  8: 'The sale must end after it starts.',
  9: 'The sale must end before the event starts.',
  10: 'Dates invalid: the event must end after it starts, last at most 30 days, and a postponement can only move the end and doors later (at most a year).',
  11: 'Doors must open at most 24 hours before the start, and before the end.',
  12: 'The event must end in the future (and before 2096).',
  13: 'Unknown resale cap.',
  14: 'Resale cutoff is too long.',
  15: 'Resale royalty can be at most 10%.',
  16: 'Payout hold must be between 1 hour and 60 days.',
  17: 'Unknown attendance rule.',
  18: 'The change-of-mind refund deadline must be before the start.',
  19: 'An event can be postponed at most 3 times.',
  20: 'Missing buyer.',
  21: 'Choose a different recipient.',
  22: 'Missing treasury.',
  23: 'Missing ticket art.',
  24: 'Token must have 6 decimals.',
  25: 'The postponement refund threshold can be at most 365 days.',
  26: 'Create between 1 and 48 time slots at a time.',
};

const SIMPLE: Record<string, string> = {
  UnknownEvent: 'That event does not exist.',
  NotOrganizer: 'Only the organizer can do that.',
  NotStaff: 'This device is not door staff for the event.',
  NotHolder: 'You do not hold this ticket.',
  BadQuantity: 'Choose between 1 and 20 tickets.',
  BadPrice: 'Price must be a positive whole number of cents.',
  NotListed: 'That ticket is not for sale anymore.',
  PriceChanged: 'The price changed. Please review it and try again.',
  OwnListing: 'You cannot buy your own listing.',
  Expired: 'The signature expired. Please try again.',
  BadSignature: 'The signature did not match.',
  TooLate: 'Too late: the rules no longer allow this.',
  NothingToPay: 'Nothing to pay out.',
  FreeEvent: 'Not available for free events.',
  NotTreasury: 'Only the treasury can do that.',
  ChipTampered: 'A rule chip no longer matches its fingerprint. FairPass has stopped to protect you.',
  ChipMismatch: 'Rule chip mismatch.',
  ERC721NonexistentToken: 'That ticket does not exist.',
};

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      const args = revert.data?.args ?? [];
      if (name) return explainNamed(name, args as readonly unknown[]);
      if (revert.reason) return explainReason(revert.reason);
    }
    const data = findRevertData(e);
    if (data) {
      try {
        const dec = decodeErrorResult({ abi: FairPassAbi, data });
        return explainNamed(dec.errorName, (dec.args ?? []) as readonly unknown[]);
      } catch {
        /* fall through */
      }
    }
    if (/User rejected|denied/i.test(e.message)) return 'You cancelled the request in your wallet.';
    return e.shortMessage || e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export function explainNamed(name: string, args: readonly unknown[]): string {
  if (name === 'Error' && typeof args[0] === 'string') return explainReason(args[0]);
  if (name === 'Panic') return 'The transaction failed (arithmetic check).';
  if (name === 'RuleRejected') return `${CHIP[Number(args[0])] ?? 'Rules'} said no. The locked rules do not allow this right now.`;
  if (name === 'BadParams') return BAD_PARAMS[Number(args[0])] ?? 'Invalid event settings.';
  return SIMPLE[name] ?? name;
}

function explainReason(reason: string): string {
  if (/authorization is used/i.test(reason)) return 'That payment was already used.';
  if (/invalid signature/i.test(reason)) return 'The payment signature did not match. Please try again.';
  if (/faucet cooldown/i.test(reason)) return 'This address already got test dollars in the last 24 hours.';
  if (/expired/i.test(reason)) return 'The payment signature expired. Please try again.';
  if (/transfer amount exceeds balance|insufficient/i.test(reason)) return 'Not enough balance for this payment.';
  return reason;
}

function findRevertData(e: BaseError): Hex | undefined {
  let found: Hex | undefined;
  e.walk((x) => {
    const d = (x as { data?: unknown }).data;
    if (typeof d === 'string' && d.startsWith('0x') && d.length >= 10) found = d as Hex;
    return false;
  });
  return found;
}
