/** False for addresses that are not a single host: multicast, broadcast and the unspecified address. */
export function isUnicastHost(ip: string): boolean {
  // 224-255 = multicast and limited broadcast. A .255 ending is a subnet broadcast only on the private
  // /24 networks we capture; a public address may legitimately end in .255.
  const broadcast = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.).*\.255$/.test(ip);
  return !/^(2(2[4-9]|[34]\d|5[0-5]))\./.test(ip) && !broadcast && ip !== '0.0.0.0' && !/^ff[0-9a-f]{2}:/i.test(ip);
}
