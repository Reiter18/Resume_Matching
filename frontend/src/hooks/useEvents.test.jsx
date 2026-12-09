import { renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useEvents } from './useEvents.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('переподключает SSE, если сервер временно ответил 503', async () => {
  vi.useFakeTimers()
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('data: {"type":"matches_refreshed"}\n\n'))
  vi.stubGlobal('fetch', fetchMock)
  const onEvent = vi.fn()
  const { unmount } = renderHook(() => useEvents(onEvent))

  await vi.advanceTimersByTimeAsync(3000)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(onEvent).toHaveBeenCalledWith({ type: 'matches_refreshed' })
  unmount()
  await vi.advanceTimersByTimeAsync(3000)
  expect(fetchMock).toHaveBeenCalledTimes(2)
})
