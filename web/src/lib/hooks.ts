import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
    },
  });
}
