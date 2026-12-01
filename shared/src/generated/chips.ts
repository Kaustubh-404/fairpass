// Generated. Do not edit.
export const chips = {
  "sale": {
    "title": "FairPass Sale Rules v1",
    "summary": "Tickets sell only inside the sale window, never beyond capacity, and never beyond the per-wallet limit. Nothing sells once the event is cancelled.",
    "nIn": 185,
    "nOut": 1,
    "nState": 0,
    "gates": 925,
    "inputs": [
      {
        "name": "now",
        "width": 32
      },
      {
        "name": "saleStart",
        "width": 32
      },
      {
        "name": "saleEnd",
        "width": 32
      },
      {
        "name": "sold",
        "width": 32
      },
      {
        "name": "capacity",
        "width": 32
      },
      {
        "name": "qty",
        "width": 8
      },
      {
        "name": "walletBought",
        "width": 8
      },
      {
        "name": "walletLimit",
        "width": 8
      },
      {
        "name": "cancelled",
        "width": 1
      }
    ],
    "outputs": [
      {
        "name": "allow",
        "width": 1
      }
    ],
    "netlistHash": "0xde167619be8be15d59b97851b10e342a10d438c46027cf165cc3ab70da307314"
  },
  "resale": {
    "title": "FairPass Resale Rules v1",
    "summary": "Resale is capped at the price the organizer locked in. Used tickets, cancelled events and resales after the deadline are always refused.",
    "nIn": 135,
    "nOut": 1,
    "nState": 0,
    "gates": 1290,
    "inputs": [
      {
        "name": "price",
        "width": 32
      },
      {
        "name": "face",
        "width": 32
      },
      {
        "name": "capCode",
        "width": 3
      },
      {
        "name": "isGift",
        "width": 1
      },
      {
        "name": "giftsAllowed",
        "width": 1
      },
      {
        "name": "now",
        "width": 32
      },
      {
        "name": "resaleDeadline",
        "width": 32
      },
      {
        "name": "used",
        "width": 1
      },
      {
        "name": "cancelled",
        "width": 1
      }
    ],
    "outputs": [
      {
        "name": "allow",
        "width": 1
      }
    ],
    "netlistHash": "0xbee24c4ad284cb6c3e752d8961050bd32848ccdc8101202efca99ba5c83d8ec7"
  },
  "escrow": {
    "title": "FairPass Escrow Rules v1",
    "summary": "Ticket money stays locked until the event is over and the hold period has passed. The organizer is paid in full only if enough ticket holders actually got in; otherwise the organizer is paid only for tickets that were used, and every unused ticket can be refunded. Cancellation always refunds every ticket in full, and a big postponement opens refunds until the new date.",
    "nIn": 253,
    "nOut": 3,
    "nState": 0,
    "gates": 1647,
    "inputs": [
      {
        "name": "now",
        "width": 32
      },
      {
        "name": "eventEnd",
        "width": 32
      },
      {
        "name": "holdSecs",
        "width": 24
      },
      {
        "name": "sold",
        "width": 32
      },
      {
        "name": "checkedIn",
        "width": 32
      },
      {
        "name": "attendCode",
        "width": 3
      },
      {
        "name": "cancelled",
        "width": 1
      },
      {
        "name": "delayDays",
        "width": 16
      },
      {
        "name": "thresholdDays",
        "width": 16
      },
      {
        "name": "refundWindowEnd",
        "width": 32
      },
      {
        "name": "voluntaryDeadline",
        "width": 32
      },
      {
        "name": "used",
        "width": 1
      }
    ],
    "outputs": [
      {
        "name": "release",
        "width": 1
      },
      {
        "name": "refund",
        "width": 1
      },
      {
        "name": "partial",
        "width": 1
      }
    ],
    "netlistHash": "0xab440282a867fd5bb4bd90de204a251ad66a9976d134aa8d4df2b55d268655ad"
  },
  "door": {
    "title": "FairPass Door Rules v1",
    "summary": "Each ticket opens the door exactly once, only while doors are open, and never for a cancelled event. The used mark is stored in the chip state and can never be cleared.",
    "nIn": 98,
    "nOut": 1,
    "nState": 1,
    "gates": 365,
    "inputs": [
      {
        "name": "scan",
        "width": 1
      },
      {
        "name": "now",
        "width": 32
      },
      {
        "name": "doorsOpen",
        "width": 32
      },
      {
        "name": "doorsClose",
        "width": 32
      },
      {
        "name": "cancelled",
        "width": 1
      }
    ],
    "outputs": [
      {
        "name": "admit",
        "width": 1
      }
    ],
    "netlistHash": "0x8b3cf2a6d1a8c043797b9b4c5a26895a6e05e9dd979118a09a37243a9b514743"
  }
} as const;
