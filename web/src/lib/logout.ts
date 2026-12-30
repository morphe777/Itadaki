import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { forget } from './kept';

/** Nothing of the family stays readable on the device (R-OFF-01). What waits to be sent does stay: it is not lost. */
export async function logout(qc: QueryClient) {
  await api.post('/auth/logout');
  await forget();
  await qc.invalidateQueries();
}
