import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { HandCoins, PiggyBank } from 'lucide-react'
import { Button, Card } from '@/components/ui/controls'
import { RubberSegment } from '@/components/reactbits/RubberSegment'
import { useMoneeStore } from '@/store'
import { useRupiah } from '@/hooks/useRupiah'
import { periodLabel } from './format'
import { SavingsExpenseDialog } from './SavingsExpenseDialog'
import { SavingsDepositDialog } from './SavingsDepositDialog'
import type { SavingsSource } from '@/core/finance/types'
import { GoalsPanel } from './GoalsPanel'
import { SavingsLedger } from './SavingsLedger'
import { DebtsPanel } from '@/features/debts/DebtsPanel'
import { MascotCanvas } from '@/features/mascot/MascotCanvas'
import './savings.css'

type SavingsTab = 'tabungan' | 'hutang'

export function SavingsScreen() {
  const rupiah = useRupiah()
  const reduce = useReducedMotion()
  const snapshot = useMoneeStore(state => state.snapshot)
  const sweeps = useMoneeStore(state => state.sweeps)
  const transactions = useMoneeStore(state => state.transactions)
  const mascotId = useMoneeStore(state => state.profile?.mascotId ?? 'mochi')
  const orderedSweeps = [...sweeps].sort((a, b) => b.periodKey.localeCompare(a.periodKey))
  const [params, setParams] = useSearchParams()
  const activeTab: SavingsTab = params.get('tab') === 'hutang' ? 'hutang' : 'tabungan'
  const [spending, setSpending] = useState<SavingsSource | null>(params.get('action') === 'spend' ? 'sisa' : null)
  const [depositing, setDepositing] = useState(params.get('action') === 'deposit')
  const closeForm = () => {
    setSpending(null)
    setDepositing(false)
    setParams(activeTab === 'hutang' ? { tab: 'hutang' } : {}, { replace: true })
  }
  const switchTab = (next: string) => {
    const tab = next === 'hutang' ? 'hutang' : 'tabungan'
    setParams(tab === 'hutang' ? { tab: 'hutang' } : {}, { replace: true })
  }

  const hasActivity = sweeps.length > 0 || transactions.some(tx => !tx.deleted && (
    tx.type === 'savings_deposit' || tx.type === 'savings_expense'
    || (tx.type === 'debt_transfer' && Boolean(tx.savingsSource))
  ))
  const locked = snapshot?.locked ?? false
  const activeDebtsCount = (snapshot?.debts.activePayableCount ?? 0) + (snapshot?.debts.activeReceivableCount ?? 0)

  return <section className="savings-screen">
    <header className="savings-header">
      <h1>Tabungan</h1>
      <p>{activeTab === 'hutang' ? 'Kas Hutang, batas aman, dan catatan cicilanmu' : 'Setoran, dana sisa periode, dan tujuan impianmu'}</p>
    </header>

    <RubberSegment
      aria-label="Bagian Tabungan atau Hutang"
      value={activeTab}
      onChange={switchTab}
      items={[
        { value: 'tabungan', label: 'Tabungan', icon: <PiggyBank size={15} aria-hidden="true" /> },
        {
          value: 'hutang',
          label: activeDebtsCount > 0 ? `Hutang (${activeDebtsCount})` : 'Hutang',
          icon: <HandCoins size={15} aria-hidden="true" />,
        },
      ]}
    />

    <AnimatePresence mode="wait" initial={false}>
      {activeTab === 'tabungan' ? (
        <motion.div
          key="tabungan"
          className="savings-tab-panel"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          <section aria-label="Total tabungan">
            <Card className="savings-hero"><div><p>Total tabungan</p>
              <strong className="font-tabular">{rupiah(snapshot?.savings.totalSavings ?? 0)}</strong>
              <span>Gabungan Tabungan Sisa dan Dari Allocation</span></div>{hasActivity
                ? <MascotCanvas mascotId={mascotId} state="happy" size={80} />
                : <PiggyBank size={40} aria-hidden="true" />}
            </Card>
          </section>
          {!hasActivity && <section className="savings-empty" aria-label="Mulai menabung">
            <div className="savings-empty-mascot"><MascotCanvas mascotId={mascotId} state="idle" size={144} /></div>
            <h2>Mulai tabunganmu</h2><p>Setor dana dari Allocation. Saat periode ditutup, saldo tersisa masuk ke Sisa.</p>
            {(snapshot?.balance.balance ?? 0) > 0 ? <Button disabled={locked} onClick={() => setDepositing(true)}>Setor pertama</Button>
              : <Link className="ui-button ui-button--primary" to="/">Catat pemasukan</Link>}
          </section>}
          {locked && <p className="savings-hint" role="status">Periode ini sudah ditutup. Setoran dan pemakaian tersedia kembali pada periode berjalan.</p>}
          <section aria-label="Kompartemen Sisa">
            <Card className="savings-pocket"><header><div><h2>Sisa</h2><p>Otomatis terkumpul dari sisa saldo setiap akhir periode</p></div></header>
              <strong className="savings-pocket-amount font-tabular">{rupiah(snapshot?.savings.sisaBalance ?? 0)}</strong>
              <Button variant="secondary" disabled={locked || (snapshot?.savings.sisaBalance ?? 0) <= 0} onClick={() => setSpending('sisa')}>Pakai Sisa</Button>
              <section className="savings-sweeps" aria-label="Sisa dari periode sebelumnya"><h3>Sisa dari periode sebelumnya</h3>
                {orderedSweeps.length > 0 ? <ul>{orderedSweeps.map(sweep => <li key={sweep.id}>
                  <span>{periodLabel(sweep.periodKey)}</span><strong className="font-tabular">+{rupiah(sweep.amount)}</strong>
                </li>)}</ul> : <p>Belum ada periode yang ditutup.</p>}
              </section>
            </Card>
          </section>
          <section aria-label="Kompartemen Allocation"><Card className="savings-pocket">
            <header><div><h2>Dari Allocation</h2><p>Tabungan rencana yang kamu sisihkan untuk tujuan impian</p></div></header>
            <strong className="savings-pocket-amount font-tabular">{rupiah(snapshot?.savings.allocationBalance ?? 0)}</strong>
            <div className="savings-actions"><Button disabled={locked} onClick={() => setDepositing(true)}>Setor ke Allocation</Button>
              <Button variant="secondary" disabled={locked || (snapshot?.savings.allocationBalance ?? 0) <= 0} onClick={() => setSpending('allocation')}>Pakai Allocation</Button></div>
          </Card></section>
          <GoalsPanel />
          <SavingsLedger />
        </motion.div>
      ) : (
        <motion.div
          key="hutang"
          className="savings-tab-panel"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          <DebtsPanel />
        </motion.div>
      )}
    </AnimatePresence>

    {spending && <SavingsExpenseDialog source={spending} onClose={closeForm} />}
    {depositing && <SavingsDepositDialog onClose={closeForm} />}
  </section>
}
