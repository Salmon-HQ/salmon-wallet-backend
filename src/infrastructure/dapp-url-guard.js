'use strict';

/**
 * SSRF guard for every fetch of a URL someone else chose: the dApp metadata
 * fetcher uses all of it, the NFT metadata fetch uses `isBlockedAddress`.
 *
 * `GET /v1/dapp/metadata` fetches a URL supplied by an unauthenticated caller,
 * so without a guard the Lambda is a general-purpose HTTP client for whoever
 * asks: internal hosts, loopback, cloud metadata endpoints, and any port on
 * any address reachable from wherever the function runs.
 *
 * The guard is applied per hop, not once: a permitted public host can redirect
 * to a private one, so every redirect target is re-validated before it is
 * followed.
 */

const dns = require('dns').promises;
const net = require('net');

/** Only these schemes are ever fetched. */
const ALLOWED_PROTOCOLS = ['http:', 'https:'];

class DappUrlError extends Error {
  constructor(message, errorCode = 'invalid_url', statusCode = 400) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

/**
 * IPv4 ranges that must never be fetched: unspecified, private, shared CGNAT,
 * loopback, link-local (which covers cloud metadata at 169.254.169.254),
 * IETF protocol assignments, documentation (192.0.2.0/24), benchmarking,
 * multicast and reserved.
 */
const isBlockedIpv4 = (address) => {
  const [a, b, c] = address.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // Only the two reserved /24s: the rest of 192.0.0.0/16 is public hosting.
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return a >= 224;
};

/**
 * IPv6: only global unicast (2000::/3) is fetchable, and inside it not
 * Teredo or the documentation prefix. IPv4-mapped, NAT64 and 6to4 addresses
 * are judged by the IPv4 address they carry. IPv4-mapped ones are unwrapped
 * in either spelling, dotted or hex groups, so a private IPv4 cannot slip through as
 * `::ffff:10.0.0.1` or as its canonical form `::ffff:a00:1`.
 */
const expandIpv6 = (address) => {
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (fill < 0) return null;
  const groups = [...left, ...Array(fill).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
};

/**
 * The IPv4 address inside an IPv4-mapped IPv6 one, or null.
 *
 * The same address is equally valid dotted (`::ffff:127.0.0.1`) or as two hex
 * groups (`::ffff:7f00:1`); `new URL()` rewrites the first into the second,
 * and a DNS answer may arrive in either. A guard that reads only one spelling
 * has every IPv4 range check bypassed by the other.
 *
 * @param {string} address - an IPv6 address.
 * @returns {string|null} the dotted IPv4 address it maps, if it maps one.
 */
const mappedIpv4 = (address) => {
  const normalized = address.toLowerCase().split('%')[0];
  const dotted = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1];

  const groups = expandIpv6(normalized);
  if (groups && groups[5] === 0xffff && groups.slice(0, 5).every((group) => group === 0)) {
    const [high, low] = groups.slice(6);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return null;
};

const isBlockedIpv6 = (address) => {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;

  const mapped = mappedIpv4(normalized);
  if (mapped) return isBlockedIpv4(mapped);

  const groups = expandIpv6(normalized);
  if (!groups) return true;
  const embeddedIpv4 = (high, low) => [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');

  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address and are
  // routed to it, so that address is the one to judge.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    return isBlockedIpv4(embeddedIpv4(groups[6], groups[7]));
  }
  if (groups[0] === 0x2002) return isBlockedIpv4(embeddedIpv4(groups[1], groups[2]));

  // Teredo (2001::/32) hides an IPv4 address; 2001:db8::/32 is documentation.
  if (groups[0] === 0x2001 && (groups[1] === 0 || groups[1] === 0xdb8)) return true;

  // Everything public lives in global unicast, 2000::/3. Outside it are
  // loopback, unique-local, link-local, multicast, discard and the rest.
  return (groups[0] & 0xe000) !== 0x2000;
};

/**
 * True when an IP literal must not be fetched.
 * @param {string} address
 * @returns {boolean}
 */
const isBlockedAddress = (address) => {
  const version = net.isIP(address);
  if (version === 4) return isBlockedIpv4(address);
  if (version === 6) return isBlockedIpv6(address);
  return true;
};

/**
 * Parses and validates a caller-supplied dApp URL.
 *
 * Resolves the hostname and rejects the request when ANY resolved address is
 * private — a hostname can legitimately resolve to several addresses, and
 * accepting the URL because one of them is public would let an attacker point
 * a public name at an internal address.
 *
 * Returns the address that was validated alongside the URL so the caller can
 * pin the connection to it: resolving again at connect time would let a
 * DNS answer that flips between validation and connect (rebinding) reach a
 * private address the guard never saw.
 *
 * @param {string} rawUrl
 * @returns {Promise<{url: URL, address: string, family: 4|6}>} the validated
 *   URL and the resolved address the connection must use
 * @throws {DappUrlError} 400 when the URL is missing, malformed, non-HTTP, or
 *   resolves to a non-public address.
 */
const assertFetchableUrl = async (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new DappUrlError('Missing url query parameter', 'missing_parameter');
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new DappUrlError('The url query parameter is not a valid URL.');
  }

  if (!ALLOWED_PROTOCOLS.includes(url.protocol)) {
    throw new DappUrlError('Only http and https URLs can be fetched.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) {
      throw new DappUrlError('The url query parameter points to a non-public address.');
    }
    return { url, address: hostname, family: net.isIP(hostname) };
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new DappUrlError('The url query parameter points to a host that cannot be resolved.');
  }

  if (records.length === 0 || records.some(({ address }) => isBlockedAddress(address))) {
    throw new DappUrlError('The url query parameter points to a non-public address.');
  }

  const [{ address, family }] = records;
  return { url, address, family };
};

module.exports = { assertFetchableUrl, isBlockedAddress, DappUrlError };
