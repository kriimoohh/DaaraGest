import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';

const POLICES = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

// Réseaux qui ne sont pas l'internet public : machine, conteneurs, réseau local, métadonnées d'hébergeur.
const reserves = new BlockList();
for (const [ip, n] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) reserves.addSubnet(ip, n, 'ipv4');
for (const [ip, n] of [['::', 96], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) reserves.addSubnet(ip, n, 'ipv6');

export function ipPublique(ip: string): boolean {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  const adresse = v4 ?? ip;
  const famille = isIP(adresse);
  return famille !== 0 && !reserves.check(adresse, famille === 4 ? 'ipv4' : 'ipv6');
}

type Resoudre = (hote: string) => Promise<{ address: string }[]>;

// Un document à imprimer ne charge que des images intégrées, les polices Google et des images https
// publiques (logo, photo, cachet). Tout le reste est refusé.
export async function ressourcePdfAutorisee(url: string, type: string, resoudre: Resoudre = h => lookup(h, { all: true })): Promise<boolean> {
  if (url.startsWith('data:')) return type === 'image' || type === 'font' || type === 'stylesheet';
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.port) return false;
  if (POLICES.has(u.hostname)) return type === 'stylesheet' || type === 'font';
  if (type !== 'image') return false;
  try {
    const hote = u.hostname.replace(/^\[|\]$/g, '');
    const ips = isIP(hote) ? [{ address: hote }] : await resoudre(hote);
    return ips.length > 0 && ips.every(i => ipPublique(i.address));
  } catch { return false; }
}
