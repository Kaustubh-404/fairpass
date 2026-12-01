// One status model for a ticket, shared by the My tickets card and the ticket page.
import type { EventData, TicketData } from './data';

export type TicketPhase =
  /** before the doors, nothing special */
  | 'upcoming'
  /** doors are open right now */
  | 'doors'
  /** the organizer moved the date (refunds may be open) */
  | 'newdate'
  /** on the resale market */
  | 'listed'
  /** used at the door: a keepsake */
  | 'attended'
  /** the event is over and this ticket was never used */
  | 'ended'
  /** the organizer cancelled */
  | 'cancelled';

export function ticketPhase(t: TicketData, e: EventData, now: number): TicketPhase {
  if (t.used) return 'attended';
  if (e.status.cancelled) return 'cancelled';
  if (now > e.schedule.end) return 'ended';
  if (t.listedPrice > 0n) return 'listed';
  if (now >= e.schedule.doorsOpen) return 'doors';
  if (e.status.postponeCount > 0) return 'newdate';
  return 'upcoming';
}

/** A live ticket can still get someone in, so it keeps its colour. */
export const isLive = (p: TicketPhase) => p === 'upcoming' || p === 'doors' || p === 'newdate' || p === 'listed';

/** How long before the doors the door pass becomes the main thing on the ticket. */
export const DOOR_SOON = 3 * 3600;

/** Doors are open, or open within a few hours, and the event is still on. */
export const doorPassTime = (e: EventData, now: number) =>
  !e.status.cancelled && now >= e.schedule.doorsOpen - DOOR_SOON && now <= e.schedule.end;

/** The postponement opened refunds (the delay reached the organizer's locked threshold). */
export const postponeRefundsOpen = (e: EventData, now: number) =>
  e.status.delayDays > 0 && e.status.delayDays >= e.rules.thresholdDays && now <= e.status.refundWindowEnd;
