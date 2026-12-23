import { BlockList, isIP } from 'node:net';

const nonPublicNetworks = new BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
].forEach(([network, prefix]) => nonPublicNetworks.addSubnet(network, prefix, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['100::', 64],
  ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
].forEach(([network, prefix]) => nonPublicNetworks.addSubnet(network, prefix, 'ipv6'));

export function isPublicIp(value) {
  const version = isIP(String(value || '').trim());
  if (!version) return false;
  return !nonPublicNetworks.check(String(value).trim(), version === 4 ? 'ipv4' : 'ipv6');
}

export function isValidIp(value) {
  return isIP(String(value || '').trim()) !== 0;
}
