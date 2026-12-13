// Asset details for the entity panel. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inventoryRecord, ipInCidr, isOrganisationHost, isPrivateIpv4, observedServicePorts, organisationNetwork, parseHostRole,
} from '../src/lib/assetInventory.ts';

const HOSTS = {
  '10.42.85.10': 'Domain controller / file server (DC01)',
  '10.42.85.115': 'Employee desktop (DESKTOP-SDN1RPT)',
};

const pkt = (src_ip: string, dst_ip: string, src_port: number, dst_port: number, protocol = 'TCP') => ({
  timestamp: '2026-01-01T00:00:00Z', protocol, src_ip, dst_ip, src_port, dst_port,
  packet_size: 100, direction: 'internal', classification: 'benign' as const,
});

test('organisation hosts: private unicast IPv4 that is not the suspicious host', () => {
  assert.equal(isOrganisationHost('10.42.85.10', 'victim'), true);
  assert.equal(isOrganisationHost('10.42.85.115', 'next'), true);
  assert.equal(isOrganisationHost('192.168.45.1', undefined), true);
  assert.equal(isOrganisationHost('10.90.90.90', null), true);
  assert.equal(isOrganisationHost('10.42.85.115', 'suspicious'), false);
  assert.equal(isOrganisationHost('194.61.24.102', undefined), false);   // external
  assert.equal(isOrganisationHost('10.42.85.255', undefined), false);    // subnet broadcast
  assert.equal(isOrganisationHost('224.0.0.252', undefined), false);     // multicast
  assert.equal(isOrganisationHost('fe80::1', undefined), false);
  assert.equal(isOrganisationHost(null, undefined), false);
});

test('private address check rejects malformed and public addresses', () => {
  assert.equal(isPrivateIpv4('172.16.0.1'), true);
  assert.equal(isPrivateIpv4('172.32.0.1'), false);
  assert.equal(isPrivateIpv4('10.999.0.1'), false);
  assert.equal(isPrivateIpv4('8.8.8.8'), false);
});

test('inventory records come only from the hosts map, split into role and hostname', () => {
  assert.deepEqual(inventoryRecord('10.42.85.10', HOSTS),
    { ip: '10.42.85.10', role: 'Domain controller / file server', hostname: 'DC01', vulnerabilities: [] });
  assert.equal(inventoryRecord('192.168.45.1', HOSTS), null);
  assert.equal(inventoryRecord('10.42.85.10', undefined), null);
  assert.equal(inventoryRecord('10.0.0.1', { '10.0.0.1': '  ' }), null);
  assert.deepEqual(parseHostRole('File server'), { role: 'File server', hostname: null });
});

test('organisation network is read from the description and matched by CIDR', () => {
  const net = organisationNetwork('Small office network (10.42.85.0/24) with a Windows domain controller');
  assert.equal(net, '10.42.85.0/24');
  assert.equal(organisationNetwork('no range here'), null);
  assert.equal(organisationNetwork(undefined), null);
  assert.equal(ipInCidr('10.42.85.115', '10.42.85.0/24'), true);
  assert.equal(ipInCidr('192.168.45.1', '10.42.85.0/24'), false);
  assert.equal(ipInCidr('10.90.90.90', '10.0.0.0/8'), true);
  assert.equal(ipInCidr('10.90.90.90', 'bad'), false);
});

test('service ports: the host side of each conversation, lower than the peer port and not ephemeral', () => {
  const events = [
    pkt('10.42.85.115', '10.42.85.10', 62058, 53, 'DNS'),
    pkt('10.42.85.10', '10.42.85.115', 53, 62058, 'DNS'),
    pkt('194.61.24.102', '10.42.85.10', 51000, 3389),
    pkt('10.42.85.10', '192.168.45.1', 64939, 53, 'DNS'),   // DC as a client: not its service
    pkt('10.42.85.10', '10.42.85.115', 50000, 60000),        // both ephemeral: ignored
    pkt('10.42.85.115', '10.90.90.90', 50690, 443),          // unrelated host
  ];
  assert.deepEqual(observedServicePorts(events, '10.42.85.10'), [
    { port: 53, packets: 2, protocols: ['DNS'] },
    { port: 3389, packets: 1, protocols: ['TCP'] },
  ]);
  assert.deepEqual(observedServicePorts(events, '10.90.90.90'), [{ port: 443, packets: 1, protocols: ['TCP'] }]);
  assert.deepEqual(observedServicePorts([], '10.42.85.10'), []);
  assert.equal(observedServicePorts(events, '10.42.85.10', 1).length, 1);
});
