import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from './client'

export const dashboardQueryKey = ['dashboard'] as const

/** Dashboard KPIs, chart series and recent flags. Shared by the page and the sidebar badge. */
export function useDashboard() {
  return useQuery({
    queryKey: dashboardQueryKey,
    queryFn: async () => unwrap(await api.GET('/api/reports/kpis')),
  })
}
