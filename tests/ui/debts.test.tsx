import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { bucketRepo, categoryRepo, DEFAULT_BUCKETS, DEFAULT_CATEGORIES, profileRepo, transactionRepo } from '@/core/db/repositories'
import { getToday } from '@/core/finance/period'
import type { Profile, Transaction } from '@/core/finance/types'
import { SavingsScreen } from '@/features/savings/SavingsScreen'
import { useMoneeStore } from '@/store'

const profile: Profile = {
  id: 'profile',
  name: 'Nara',
  mascotId: 'mochi',
  periodStartDay: 1,
  defaultBucketId: 'bucket-needs',
  pinHash: '',
  pinSalt: '',
  createdAt: 1,
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  resetDbSingleton()
  const db = await openDatabase()
  await profileRepo.save(db, profile)
  await bucketRepo.saveAll(db, DEFAULT_BUCKETS)
  await Promise.all(DEFAULT_CATEGORIES.map(c => categoryRepo.save(db, c)))
  const income: Transaction = {
    id: 'inc-1',
    type: 'income',
    amount: 2_000_000,
    date: getToday(),
    categoryId: 'cat-gaji',
    refundedAmount: 0,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
  }
  await transactionRepo.save(db, income)
  useMoneeStore.setState(useMoneeStore.getInitialState(), true)
  await useMoneeStore.getState().load()
})

afterEach(() => {
  cleanup()
  resetDbSingleton()
  vi.unstubAllGlobals()
})

describe('Tabungan | Hutang UI flow', () => {
  it('switches to Hutang tab, records receivable, receives repayment into Kas Hutang, and allocates Kas Hutang to Dana Utama', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/tabungan']}>
        <SavingsScreen />
      </MemoryRouter>,
    )

    // Default tab is Tabungan
    expect(screen.getByText('Total tabungan')).toBeVisible()

    // Switch to Hutang via segmented control
    await user.click(screen.getByRole('radio', { name: /Hutang/ }))
    expect(await screen.findByText('Belum ada catatan hutang atau piutang')).toBeVisible()

    // Open Add Debt dialog
    await user.click(screen.getByRole('button', { name: /Catat baru/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Catat Hutang / Piutang' })

    // Choose Piutang orang
    await user.click(within(dialog).getByRole('radio', { name: 'Piutang orang' }))
    await user.type(within(dialog).getByLabelText('Dipinjamkan ke siapa?'), 'Rina')
    await user.type(within(dialog).getByLabelText('Nominal (Rp)'), '300000')
    await user.type(within(dialog).getByLabelText('No. WhatsApp (opsional)'), '081234567890')
    await user.type(within(dialog).getByLabelText('Catatan (opsional)'), 'Patungan makan')
    await user.click(within(dialog).getByRole('button', { name: 'Simpan catatan' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Rina')).toBeVisible()
    // Balance & net allocatable reduced from 2.000.000 to 1.700.000
    expect(useMoneeStore.getState().snapshot?.balance.balance).toBe(1_700_000)
    expect(useMoneeStore.getState().snapshot?.balance.allocatable).toBe(1_700_000)

    // Expand Rina card -> WhatsApp link & Catat penerimaan button appear
    await user.click(screen.getByRole('button', { name: /Rina/ }))
    const waLink = await screen.findByRole('link', { name: /Ingatkan via WA/ })
    expect(waLink).toHaveAttribute('href', expect.stringContaining('https://wa.me/6281234567890'))

    // Record partial installment 100.000 -> defaults into Kas Hutang!
    await user.click(screen.getByRole('button', { name: 'Catat penerimaan' }))
    const payDialog = await screen.findByRole('dialog', { name: /Terima piutang/ })
    const amountInput = within(payDialog).getByLabelText('Nominal pembayaran / cicilan (Rp)')
    await user.clear(amountInput)
    await user.type(amountInput, '100000')
    await user.click(within(payDialog).getByRole('button', { name: 'Simpan pembayaran' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMoneeStore.getState().snapshot?.debts.kasBalance).toBe(100_000)
    expect(useMoneeStore.getState().snapshot?.balance.balance).toBe(1_700_000)
    expect(useMoneeStore.getState().snapshot?.debts.totalReceivable).toBe(200_000)

    // Allocate 60.000 from Kas Hutang -> Dana Utama
    await user.click(screen.getByRole('button', { name: /Alokasikan dana/ }))
    const transferDialog = await screen.findByRole('dialog', { name: 'Alokasikan Kas Hutang' })
    const transferAmount = within(transferDialog).getByLabelText('Nominal yang dipindahkan (Rp)')
    await user.clear(transferAmount)
    await user.type(transferAmount, '60000')
    await user.click(within(transferDialog).getByRole('button', { name: 'Pindahkan dana' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMoneeStore.getState().snapshot?.debts.kasBalance).toBe(40_000)
    expect(useMoneeStore.getState().snapshot?.balance.balance).toBe(1_760_000)
  })

  it('configures protected buckets via Batas Aman sheet and splits a receivable across Kas Hutang + Dana Utama', async () => {
    // Seed 100rb in Kas Hutang
    const db = await openDatabase()
    await transactionRepo.save(db, {
      id: 'kas-seed',
      type: 'debt_in',
      amount: 100_000,
      debtFund: true,
      date: getToday(),
      refundedAmount: 0,
      deleted: false,
      createdAt: 2,
      updatedAt: 2,
    })
    await useMoneeStore.getState().load()

    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/tabungan']}>
        <SavingsScreen />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('radio', { name: /Hutang/ }))

    // Configure protected bucket: Kebutuhan Pokok (40% of 2M = 800rb -> maxFromMain becomes 1.2M)
    await user.click(await screen.findByRole('button', { name: /Atur batas aman/ }))
    const guardDialog = await screen.findByRole('dialog', { name: 'Atur Batas Aman Hutang' })
    await user.click(within(guardDialog).getByRole('checkbox', { name: /Kebutuhan/ }))
    await user.click(within(guardDialog).getByRole('button', { name: 'Simpan batas aman' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMoneeStore.getState().snapshot?.debts.capacity.maxFromMain).toBe(1_200_000)

    // Create a 250rb receivable using "Gabung sumber" (auto-splits 100rb Kas Hutang + 150rb Dana Utama)
    await user.click(screen.getByRole('button', { name: /Catat baru/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Catat Hutang / Piutang' })
    await user.click(within(dialog).getByRole('radio', { name: 'Piutang orang' }))
    await user.type(within(dialog).getByLabelText('Dipinjamkan ke siapa?'), 'Fajar')
    await user.type(within(dialog).getByLabelText('Nominal (Rp)'), '250000')
    await user.click(within(dialog).getByRole('button', { name: /Gabung sumber/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Simpan catatan' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMoneeStore.getState().snapshot?.debts.kasBalance).toBe(0)
    expect(useMoneeStore.getState().snapshot?.balance.balance).toBe(1_850_000)
  })
})
