// Sidechat02 uses a tilted ellipse for the moons and a small tide in a charcoal shell.
export const MOON_D = 12;
export const PANE_MOON_D = 36;

export function moonOrbit(planetSize: number): string {
  const x = planetSize / 2 + 10;
  const tilt = -18 * Math.PI / 180;
  const px = (x * Math.cos(tilt)).toFixed(2);
  const py = (x * Math.sin(tilt)).toFixed(2);
  const arc = `a ${x} 16 -18 0 1`;
  return `path("M ${px} ${py} ${arc} ${-2 * Number(px)} ${-2 * Number(py)} ${arc} ${2 * Number(px)} ${2 * Number(py)} Z")`;
}
