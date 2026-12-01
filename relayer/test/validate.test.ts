import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequest, identity, parse } from '../src/validate.ts';
import { toCall } from '../src/relay.ts';

const A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const H32 = `0x${'11'.repeat(32)}`;
const SIG = `0x${'22'.repeat(65)}`;
const auth = { validAfter: '0', validBefore: '9999999999', v: 27, r: H32, s: H32 };

test('parses a gasless buy and maps it to buyWithAuthorization', () => {
  const p = parse('buy', { eventId: '3', qty: 2, buyer: A.toLowerCase(), salt: H32, auth });
  assert.equal(p.action, 'buy');
  const call = toCall(p);
  assert.equal(call.functionName, 'buyWithAuthorization');
  assert.equal(call.args[0], 3n);
  assert.equal(call.args[2], A); // checksummed
  assert.equal(identity(p), A.toLowerCase());
});

test('checkin chooses the staff or self path', () => {
  const self = parse('checkin', { ticketId: '9', validUntil: '100', holderSig: SIG });
  assert.equal(toCall(self).functionName, 'checkIn');
  const staff = parse('checkin', { ticketId: '9', validUntil: '100', holderSig: SIG, staff: { staff: A, deadline: '5', sig: SIG } });
  assert.equal(toCall(staff).functionName, 'checkInBySig');
});

test('rejects malformed input', () => {
  const bad: [string, unknown][] = [
    ['buy', { eventId: '-1', qty: 1, buyer: A, salt: H32, auth }],
    ['buy', { eventId: '1', qty: 21, buyer: A, salt: H32, auth }],
    ['buy', { eventId: '1', qty: 1, buyer: '0x1234', salt: H32, auth }],
    ['buy', { eventId: '1', qty: 1, buyer: A, salt: '0x12', auth }],
    ['buy', { eventId: '1', qty: 1, buyer: A, salt: H32, auth: { ...auth, v: 1 } }],
    ['list', { ticketId: '1', price: '1e6', deadline: '1', sig: SIG }],
    ['list', { ticketId: '1', price: '1', deadline: '1', sig: '0x1234' }],
    ['refund', { ticketId: '1', deadline: '18446744073709551616', sig: SIG }],
    ['drain', {}],
    ['buy', []],
  ];
  for (const [action, body] of bad) assert.throws(() => parse(action, body), BadRequest, `${action} ${JSON.stringify(body)}`);
});
