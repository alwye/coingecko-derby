import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIp } from '../src/util.js';

const req = (headers, remoteAddress = '10.0.0.1') => ({ headers, socket: { remoteAddress } });

test('with no proxy setting the address is the socket address', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': '203.0.113.9', 'fly-client-ip': '203.0.113.7' }), {}), '10.0.0.1');
  assert.equal(clientIp(req({}, '::ffff:192.0.2.4'), {}), '192.0.2.4');
});

test('behind one proxy (TRUST_PROXY=1) it is the rightmost X-Forwarded-For entry', () => {
  const env = { TRUST_PROXY: '1' };
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.1, 203.0.113.9' }), env), '203.0.113.9');
  assert.equal(clientIp(req({ 'x-forwarded-for': 'not-an-ip' }), env), '10.0.0.1');
  assert.equal(clientIp(req({}), env), '10.0.0.1');
});

test('on Fly it is the Fly-Client-IP header, not the rightmost X-Forwarded-For entry', () => {
  // On Fly the rightmost X-Forwarded-For entry is the app's own address (docs.fly.io, request headers).
  const headers = { 'fly-client-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7, 77.83.142.33' };
  for (const env of [{ FLY_APP_NAME: 'derby' }, { FLY_APP_NAME: 'derby', TRUST_PROXY: '1' }]) {
    assert.equal(clientIp(req(headers, '172.16.0.2'), env), '203.0.113.7');
  }
  // Two visitors behind the same Fly address stay apart.
  assert.notEqual(
    clientIp(req({ 'fly-client-ip': '198.51.100.20', 'x-forwarded-for': '198.51.100.20, 77.83.142.33' }), { FLY_APP_NAME: 'derby' }),
    clientIp(req(headers), { FLY_APP_NAME: 'derby' }),
  );
});

test('the Fly header counts only on Fly, and only when it holds an address', () => {
  assert.equal(clientIp(req({ 'fly-client-ip': '203.0.113.7' }), {}), '10.0.0.1');
  assert.equal(clientIp(req({ 'fly-client-ip': 'junk' }), { FLY_APP_NAME: 'derby' }), '10.0.0.1');
  assert.equal(clientIp(req({ 'fly-client-ip': 'junk', 'x-forwarded-for': '203.0.113.9' }), { FLY_APP_NAME: 'derby', TRUST_PROXY: '1' }), '203.0.113.9');
});

test('IPv6 visitors are counted by their /64', () => {
  assert.equal(clientIp(req({ 'fly-client-ip': '2001:db8:1:2:3:4:5:6' }), { FLY_APP_NAME: 'derby' }), '2001:db8:1:2::/64');
  assert.equal(clientIp(req({}, '2001:DB8::1'), {}), '2001:db8:0:0::/64');
});
