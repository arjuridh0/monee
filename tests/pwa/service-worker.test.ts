import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkForServiceWorkerUpdate } from '@/pwa/service-worker'

const descriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')

function setWorker(value: unknown) {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value })
}

afterEach(() => {
  if (descriptor) Object.defineProperty(navigator, 'serviceWorker', descriptor)
  else Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('checkForServiceWorkerUpdate', () => {
  it('unsupported saat browser tidak punya service worker', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker')
    await expect(checkForServiceWorkerUpdate()).resolves.toBe('unsupported')
  })

  it('unsupported saat belum ada registrasi', async () => {
    setWorker({ getRegistration: vi.fn().mockResolvedValue(undefined) })
    await expect(checkForServiceWorkerUpdate()).resolves.toBe('unsupported')
  })

  it('current saat tidak ada worker yang menunggu', async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    setWorker({ getRegistration: vi.fn().mockResolvedValue({ update, installing: null, waiting: null }) })
    await expect(checkForServiceWorkerUpdate()).resolves.toBe('current')
    expect(update).toHaveBeenCalledOnce()
  })

  it('updated saat worker baru menunggu atau sedang dipasang', async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    setWorker({ getRegistration: vi.fn().mockResolvedValue({ update, installing: {}, waiting: null }) })
    await expect(checkForServiceWorkerUpdate()).resolves.toBe('updated')
    setWorker({ getRegistration: vi.fn().mockResolvedValue({ update, installing: null, waiting: {} }) })
    await expect(checkForServiceWorkerUpdate()).resolves.toBe('updated')
  })
})
