import type { ConvId } from '../../store/types';

let openRequest: ((conv: ConvId) => boolean) | undefined;

export function bindRequestIsland(open: (conv: ConvId) => boolean) {
  openRequest = open;
  return () => { if (openRequest === open) openRequest = undefined; };
}

export function openRequestIsland(conv: ConvId): boolean {
  return openRequest?.(conv) ?? false;
}
