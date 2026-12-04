// Versions, as runtimes print them (4.9.3, 5.7.0, 4.37.1), compared.
/** Whether a version (e.g. 4.9.3) is older than another (5.1) */
export function older(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}
