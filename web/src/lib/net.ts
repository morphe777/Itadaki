import { useSyncExternalStore } from 'react';

/** R-OFF-01: whether the last call reached the server. Truer than what the browser says of the network: a shop with one
 * bar of signal is « online ». */
let offline = false;
const listeners = new Set<() => void>();

export function setOffline(value: boolean) {
  if (value === offline) return;
  offline = value;
  for (const l of listeners) l();
}

export const isOffline = () => offline;

export function onNetwork(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const useOffline = () => useSyncExternalStore(onNetwork, isOffline);
