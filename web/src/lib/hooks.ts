import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type AppConfig, api, type Meta } from './api';

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/meta') });
}

export function useConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/config') });
}

export function useSaveConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cfg: AppConfig) => api.put<AppConfig>('/config', cfg),
    onSuccess: (cfg) => {
      qc.setQueryData(['config'], cfg);
      qc.invalidateQueries({ queryKey: ['meta'] });
      qc.invalidateQueries({ queryKey: ['equipment-missing'] }); // R-EQUIP-05
    },
  });
}

/** The value once it has stopped changing for `ms` milliseconds. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** R-DIALOG-01: true once the values of a form differ from those it opened with. */
export function useChanged(values: unknown): boolean {
  const now = JSON.stringify(values);
  const first = useRef(now);
  return now !== first.current;
}
