import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Wrench } from 'lucide-react'
import { getMaintenanceMode, setMaintenanceMode, storefrontBaseUrl } from '../services/api'

/**
 * One switch that closes the storefront: while it is on, customers see only a "Website Under
 * Maintenance" page. Turning it on asks once more first, because it stops all sales.
 */
export default function MaintenancePage() {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['maintenance-mode'],
    queryFn: getMaintenanceMode,
  })
  const enabled = Boolean(data?.enabled)

  const change = useMutation({
    mutationFn: setMaintenanceMode,
    onSuccess: result => {
      setConfirming(false)
      queryClient.setQueryData(['maintenance-mode'], result)
    },
  })

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--burgundy-soft)] text-[var(--burgundy)]">
          <Wrench className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--text)]">Website Maintenance</h1>
          <p className="text-sm text-[var(--muted)]">Close the website for customers while you work on it.</p>
        </div>
      </div>

      <section className="admin-card rounded-lg p-6">
        {isLoading ? (
          <div className="flex min-h-[140px] items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--burgundy)]" />
          </div>
        ) : isError ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm font-semibold text-red-600">The maintenance setting could not be loaded.</p>
            <button
              type="button"
              onClick={() => refetch()}
              className="cursor-pointer rounded-full border border-[var(--line)] px-4 py-2 text-xs font-semibold text-[var(--text)] hover:border-[var(--burgundy)]"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <div
              role="status"
              className={`flex items-start gap-3 rounded-lg border p-4 ${
                enabled ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {enabled
                ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />}
              <div>
                <p className="text-[15px] font-bold">
                  {enabled ? 'The website is under maintenance' : 'The website is live'}
                </p>
                <p className="mt-1 text-sm leading-relaxed">
                  {enabled
                    ? 'Customers see only the “Website Under Maintenance” page. They cannot browse or place orders.'
                    : 'Customers can browse the shop and place orders as usual.'}
                </p>
              </div>
            </div>

            <div className="mt-6">
              {enabled ? (
                <button
                  type="button"
                  onClick={() => change.mutate(false)}
                  disabled={change.isPending}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {change.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Turn off maintenance: make the website live
                </button>
              ) : !confirming ? (
                <button
                  type="button"
                  onClick={() => { change.reset(); setConfirming(true) }}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-[var(--burgundy)] px-6 text-sm font-semibold text-white transition hover:opacity-90"
                >
                  <Wrench className="h-4 w-4" />
                  Put website under maintenance
                </button>
              ) : (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                  <p className="text-sm font-bold text-amber-900">Close the website now?</p>
                  <p className="mt-1 text-sm leading-relaxed text-amber-900">
                    Every page of the shop will show only “Website Under Maintenance”, and nobody can order until you turn this off.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => change.mutate(true)}
                      disabled={change.isPending}
                      className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-amber-600 px-5 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                    >
                      {change.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      Yes, close the website
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={change.isPending}
                      className="cursor-pointer text-sm font-bold text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {change.isError && (
                <p className="mt-3 text-sm font-semibold text-red-600">
                  Not saved: {change.error instanceof Error ? change.error.message : 'please try again.'}
                </p>
              )}
            </div>

            <div className="mt-6 border-t border-[var(--line)] pt-4 text-xs leading-relaxed text-[var(--muted)]">
              <p>The change shows on the website within about 15 seconds. This admin panel keeps working the whole time.</p>
              <a
                href={storefrontBaseUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 font-semibold text-[var(--burgundy)] hover:underline"
              >
                Open the website to check <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
