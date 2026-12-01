# Iuran / Cicilan: Design Spec

Status: desain disetujui, siap direview sebelum rencana implementasi.
Tanggal: 1 Desember 2026.
Target rilis: Monee 1.0.

Dokumen ini menjadi acuan implementasi fitur Iuran / Cicilan. Sumber kebenaran perhitungan tetap `docs/08-data-model.md`; dokumen ini menetapkan tambahan aturan dan akan disalin ke sana saat implementasi.

## 1. Latar dan tujuan

Pengguna punya kewajiban potongan langsung dari gaji, misalnya iuran, arisan, atau cicilan. Uang ini bukan belanja kebutuhan, tetapi juga bukan tabungan. Saat ini semua pengeluaran harus masuk bucket, sehingga kewajiban seperti ini memaksa pengguna memakai jatah bucket yang seharusnya untuk kebutuhan.

Tujuan fitur:

- Mencatat pengeluaran iuran tanpa memakai bucket dan tanpa jatah persentase.
- Mengurangi dana bersih periode, sehingga jatah semua bucket ikut mengecil.
- Tetap muncul di total Belanja dan rincian kategori.
- Tidak otomatis berulang; dicatat manual seperti pengeluaran biasa.
- Data lama, backup, dan sinkronisasi tetap kompatibel.

## 2. Keputusan yang sudah disetujui

| # | Keputusan | Alasan |
|---|---|---|
| K1 | Iuran adalah potongan dari dana bersih, bukan bucket | Kewajiban wajib, bukan alokasi kebutuhan |
| K2 | Nominal bebas, boleh berkali-kali, boleh kosong dalam satu periode | Sama seperti pengeluaran biasa, tidak terjadwal |
| K3 | Masuk total Belanja dan rincian kategori | Sesuai permintaan pengguna, bukan ledger terpisah |
| K4 | Kategori sistem `cat-iuran`, default "Iuran / Cicilan", nama dan ikon bisa diubah | Fleksibel untuk arisan atau cicilan |
| K5 | Model data memakai tipe transaksi baru `iuran` | Aturan "tanpa bucket" dipaksa oleh tipe, tidak menyebar sebagai pengecualian |
| K6 | Bucket yang menjadi minus karena iuran diizinkan dan ditandai overbudget | Iuran wajib; memblokir pencatatan membuat data tidak sesuai kenyataan |
| K7 | Tidak ada carry-over jatah antar periode | Jatah tetap murni dari dana bersih periode berjalan |
| K8 | Tidak ada refund iuran | Koreksi lewat edit atau hapus; refund menambah cabang tanpa manfaat untuk v1.0 |
| K9 | Beranda tidak menampilkan baris "dana bersih" | Cukup lewat saldo, total Belanja, dan jatah bucket yang mengecil |
| K10 | Iuran tidak otomatis berulang | Konsepnya seperti pemasukan bonus: ada saat dicatat, tidak dijadwalkan |

## 3. Di luar cakupan

- Iuran berulang otomatis atau template iuran.
- Target, batas, atau persentase iuran.
- Refund iuran.
- Pencatatan iuran lewat suara atau scan struk.
- Ledger terpisah untuk iuran.
- Konversi massal transaksi lama menjadi iuran.

## 4. Model domain

### 4.1 Definisi

Iuran adalah transaksi keluar yang:

- bertipe `iuran`;
- tidak punya `bucketId`;
- memakai `categoryId = 'cat-iuran'`;
- mengurangi saldo periode;
- mengurangi dana bersih yang menjadi dasar jatah bucket;
- tidak punya jatah, progress, sisa, atau persentase alokasi.

Dana bersih adalah pemasukan periode dikurangi total iuran periode. Dana bersih adalah dasar perhitungan jatah bucket, menggantikan total pemasukan.

### 4.2 Rumus

```
income(P)     = Σ income.amount                              (deleted = false)
iuran(P)      = Σ iuran.amount                               (deleted = false)
expense(P)    = Σ (expense.amount − refundedAmount) + iuran(P)
deposit(P)    = Σ savings_deposit.amount
saldo(P)      = income(P) − expense(P) − deposit(P)
danaBersih(P) = max(0, income(P) − iuran(P))
jatah(b)      = floor((b.allocPercent × danaBersih(P) / 100) / 100) × 100
```

Catatan:

- `totalExpense` di `BalanceState` tetap berarti seluruh uang keluar untuk Belanja, sehingga sekarang mencakup iuran. Ini membuat beranda, riwayat, dan analitik konsisten tanpa penjumlahan tambahan di UI.
- `danaBersih` dibatasi minimal 0. Kasus di bawah 0 hanya mungkin terjadi lewat edit atau hapus pemasukan pada periode yang belum disweep, dan saldo periode itu sudah negatif. Jatah 0 lebih aman daripada jatah negatif.
- Pembulatan jatah tidak berubah: `floor` setelah perkalian persentase, lalu ke ratusan bawah.
- Iuran tidak memakai `refundedAmount`. Nilainya selalu 0 atau tidak ada.

### 4.3 Contoh

Pemasukan Rp10.000.000, iuran Rp500.000, tanpa setoran.

| Angka | Sebelum iuran | Sesudah iuran |
|---|---|---|
| Dana bersih | Rp10.000.000 | Rp9.500.000 |
| Jatah bucket 40% | Rp4.000.000 | Rp3.800.000 |
| Saldo | Rp10.000.000 | Rp9.500.000 |
| Belanja | Rp0 | Rp500.000 |

Kalau Kebutuhan Pokok sudah terpakai Rp3.900.000 sebelum iuran dicatat:

- Jatah turun menjadi Rp3.800.000.
- Sisa jatah menjadi minus Rp100.000.
- Bucket ditandai overbudget.
- Iuran tetap tersimpan.
- Pengeluaran baru di bucket itu tetap mengikuti aturan lama: ditolak bila `allowOverbudget = false`.

## 5. Perubahan data

### 5.1 Tipe transaksi

`TxType` bertambah `'iuran'`.

Aturan field untuk `iuran`:

| Field | Aturan |
|---|---|
| `amount` | Integer rupiah > 0 |
| `date` | Tanggal valid, tidak boleh masa depan |
| `categoryId` | Wajib `cat-iuran` |
| `bucketId` | Harus tidak ada |
| `refundedAmount` | 0 atau tidak ada |
| `savingsSource` | Tidak ada |
| `recurringId` | Tidak ada |
| `deleted` | Soft delete seperti transaksi lain |
| `note` | Opsional |

### 5.2 Kategori sistem

```
{
  id: 'cat-iuran',
  name: 'Iuran / Cicilan',
  icon: 'shield',
  color: '#DCE7EB',
  type: 'expense',
  isDefault: true
}
```

- `isDefault: true` memberi perlindungan hapus yang sudah ada di `deleteCategory`.
- Nama dan ikon boleh diubah lewat pengaturan. `type`, `color`, dan `isDefault` tidak boleh diubah dari UI.
- Nama mengikuti validasi kategori yang ada: wajib, maksimal 32 karakter, tidak boleh sama dengan kategori expense lain.
- Warna tetap `#DCE7EB` agar tidak bertabrakan dengan kategori bawaan lain.

### 5.3 Seed dan kompatibilitas

`DB_VERSION` tidak dinaikkan karena tidak ada store atau index baru. Kategori sistem ditambahkan sebagai seed idempoten.

- `DEFAULT_CATEGORIES` mendapat entri `cat-iuran`.
- `seedDefaultData` selalu memastikan `cat-iuran` ada, termasuk saat store kategori sudah berisi data. Cukup `get` berdasarkan ID, lalu `put` hanya bila belum ada. Data yang sudah diubah namanya tidak ditimpa.
- `seedDefaultData` dipanggil pada setiap `readLedger`, sehingga akun lama dan hasil tarikan sinkronisasi ikut mendapat kategori ini.
- Backup lama tanpa `cat-iuran` tetap bisa diimpor. Setelah impor, seed menambahkan kategori sistem.
- Transaksi lama tidak dimigrasi dan tidak berubah.

### 5.4 Derived state

`BalanceState` bertambah:

```ts
totalIuran: Rupiah
allocatable: Rupiah // max(0, totalIncome - totalIuran)
```

Tidak ada angka baru yang disimpan. Semua tetap dihitung dari transaksi.

## 6. Perubahan perhitungan

| Modul | Perubahan |
|---|---|
| `balance.ts` | Akumulasi `totalIuran`; `totalExpense` mencakup iuran; isi `allocatable`; `balance` memakai rumus yang sama |
| `allocation.ts` | `calcBucketBudgets` menerima dana bersih, bukan total income; `spentForBucket` tidak berubah karena iuran tidak punya bucket |
| `guards.ts` | `bucketRemaining` memakai `allocatable`; iuran melewati cek jatah dan hanya kena cek saldo serta periode terkunci |
| `selectors.ts` | Jatah dihitung dari `balance.allocatable`; `MAIN_LEDGER_TYPES` bertambah `iuran` |
| `sweep.ts` | `perBucketDetail.jatah` memakai `allocatable`; nominal sweep tetap saldo akhir |
| `analytics.ts` | Proyeksi kategori mencakup `expense` dan `iuran`; proyeksi bucket hanya `expense` |
| `transaction-presentation.ts` | Menerima daftar kategori; iuran memakai nama dan ikon kategori, fallback "Iuran / Cicilan" dan ikon `shield`; pemanggil di riwayat dan beranda ikut diperbarui |
| `transaction-presentation.ts` (`defaultCategoryId`) | Tipe `iuran` mengembalikan `cat-iuran`; tipe lain tidak pernah memilih `cat-iuran` |
| `safe-totals.ts` | Iuran masuk akumulator pengeluaran |

Urutan validasi iuran:

1. Periode terkunci: tolak `ERR_PERIODE_TERKUNCI`.
2. Nominal bukan integer positif: tolak `ERR_AMOUNT_INVALID`.
3. Nominal melebihi saldo periode: tolak `ERR_SALDO_KURANG`.
4. Selain itu simpan.

Tidak ada cek `ERR_JATAH_HABIS` untuk iuran.

## 7. Penyimpanan, sinkronisasi, backup

### 7.1 `src/features/transactions/persistence.ts`

- Daftar tipe yang diterima bertambah `iuran`.
- Iuran wajib `categoryId = 'cat-iuran'`, tanpa `bucketId`, dan `refundedAmount` 0.
- Tipe selain iuran tidak boleh memakai `cat-iuran`.
- `validateTransaction` dipanggil dengan nominal penuh, bukan rumus refund.
- Edit dan hapus memakai aturan umum: revalidasi penuh, periode terkunci ditolak, total aman diperiksa.

### 7.2 Backup

`src/features/settings/backup.ts`:

- Validator transaksi menerima `iuran`.
- Iuran wajib `cat-iuran` bertipe expense, tanpa bucket, tanpa `refundedAmount`.
- Kategori yang hilang setelah impor ditambahkan seed.
- Export tidak berubah; transaksi iuran ikut sebagai record biasa.

### 7.3 Server

`server/accounts.ts`:

- Set tipe transaksi yang diizinkan bertambah `iuran`.
- Daftar field transaksi tidak berubah.
- Kategori tetap hanya `income` dan `expense`.

Tidak ada migrasi D1. Sinkronisasi mengirim record apa adanya.

### 7.4 Urutan rilis

1. Deploy validasi server yang menerima `iuran`.
2. Rilis klien baru.
3. Pastikan service worker memperbarui cache versi lama.

Alasan: klien baru dengan server lama akan gagal menyinkronkan iuran, sedangkan klien lama tidak pernah membuat iuran.

## 8. Perubahan UI

### 8.1 Form pengeluaran (`QuickAddDialog`)

- Saat tipe `expense`, daftar pilihan berisi bucket yang ada, lalu satu kartu khusus di akhir: nama dan ikon kategori iuran.
- Kartu iuran tidak menampilkan progress bar, sisa jatah, atau label penuh.
- Memilih kartu iuran melepas pilihan bucket dan menyembunyikan kategori.
- Kategori otomatis `cat-iuran`.
- Pindah ke Pemasukan atau Setoran menyembunyikan kartu iuran.
- Simpan memakai guard yang sama; error saldo dan periode terkunci tampil seperti transaksi lain.

### 8.2 Riwayat (`HistoryScreen`)

- Baris iuran memakai nama dan ikon kategori iuran.
- Filter riwayat mendapat opsi "Iuran / Cicilan" di samping filter bucket.
- Filter bucket tidak menampilkan transaksi iuran.
- Edit hanya untuk nominal, tanggal, dan catatan. Tipe, bucket, dan kategori tidak bisa diubah dari form edit.
- Pindah antara bucket dan iuran dilakukan dengan hapus lalu catat ulang.
- Tidak ada tombol refund.
- Ringkasan "Uang keluar" otomatis mencakup iuran karena memakai `totalExpense + totalSavingsDeposit`.

### 8.3 Pengaturan

- Baris baru "Iuran / Cicilan" di grup "Uang & Bucket".
- Membuka sheet baru berisi nama dan ikon saja.
- Simpan memakai `saveCategory` dengan snapshot `expected` untuk perlindungan tab ganda.
- Tidak ada tombol hapus.
- Warna dan tipe ditampilkan sebagai info, tidak bisa diubah.

### 8.4 Beranda

- Tidak ada baris "dana bersih" baru.
- Kartu Belanja otomatis mencakup iuran.
- Jatah bucket yang tampil otomatis memakai dana bersih.
- Bucket minus tetap memakai indikator overbudget yang ada.
- Daftar transaksi terakhir menampilkan iuran dengan label kategorinya.

## 9. Penanganan error

| Kondisi | Kode | Perilaku UI |
|---|---|---|
| Nominal tidak valid | `ERR_AMOUNT_INVALID` | Pesan di form, tidak menyimpan |
| Saldo tidak cukup | `ERR_SALDO_KURANG` | Pesan sisa saldo, tidak menyimpan |
| Periode sudah ditutup | `ERR_PERIODE_TERKUNCI` | Form terkunci, arahkan ke periode berjalan |
| Data berubah di tab lain | `ERR_TRANSACTION_STALE` | Minta buka ulang riwayat |
| Nama kategori duplikat | `ERR_CATEGORY_DUPLICATE` | Pesan di sheet pengaturan |
| Kategori berubah di tab lain | `ERR_CATEGORY_STALE` | Minta muat ulang |

Bucket minus bukan error. Itu state tampilan dan tetap mengikuti aturan bucket yang sudah ada.

## 10. Pengujian

### 10.1 Unit

1. `calcBalance` dengan income 10.000.000 dan iuran 500.000 menghasilkan `totalIuran = 500.000`, `allocatable = 9.500.000`, `totalExpense = 500.000`, `balance = 9.500.000`.
2. Dua iuran dalam satu periode dijumlahkan.
3. Iuran yang di-soft-delete tidak dihitung.
4. Iuran lebih besar dari income menghasilkan `allocatable = 0`.
5. `calcBucketBudgets` dengan dana bersih 9.500.000 dan bucket 40% menghasilkan 3.800.000.
6. `calcBucketProgress` mengabaikan iuran; bucket tidak mendapat pemakaian.
7. Guard iuran tanpa bucket tetap lolos saat saldo cukup.
8. Guard iuran melebihi saldo gagal `ERR_SALDO_KURANG`.
9. Guard iuran tidak pernah gagal `ERR_JATAH_HABIS`.
10. Guard expense memakai jatah dari dana bersih, bukan total income.
11. Analytics kategori mencakup iuran dan persentase memakai total Belanja termasuk iuran.
12. Analytics bucket tidak mencakup iuran.
13. `createSweep` memakai jatah dari dana bersih pada `perBucketDetail`.
14. `transactionPresentation` menampilkan nama kategori iuran dan ikon yang tersimpan.
15. `defaultCategoryId` mengembalikan `cat-iuran` untuk tipe iuran dan tidak memilih `cat-iuran` untuk tipe lain.
16. Validator backup menerima iuran yang valid dan menolak iuran dengan bucket atau kategori lain.
17. `seedDefaultData` menambahkan `cat-iuran` pada database lama dan tidak menimpa nama yang sudah diubah.
18. `hasSafeFinanceTotals` menghitung iuran pada akumulator pengeluaran.

### 10.2 Integrasi data

1. Simpan iuran, muat ulang database, angka saldo dan jatah tetap benar.
2. Edit nominal iuran menaikkan atau menurunkan saldo serta jatah sesuai selisih.
3. Edit iuran melebihi saldo ditolak.
4. Hapus iuran mengembalikan saldo dan jatah.
5. Rename kategori iuran mengubah label riwayat lama tanpa mengubah record transaksi.
6. Hapus kategori iuran ditolak `ERR_CATEGORY_PROTECTED`.
7. Import backup berisi iuran berhasil dan seluruh angka dihitung ulang.
8. Import backup tanpa `cat-iuran` berhasil, lalu kategori sistem ditambahkan.
9. Iuran pada periode yang sudah disweep ditolak.

### 10.3 UI

1. Kartu iuran muncul di form pengeluaran dan tidak muncul untuk pemasukan atau setoran.
2. Memilih iuran melepas bucket dan menyembunyikan progress.
3. Menyimpan iuran menampilkan baris di riwayat dengan label kategori.
4. Filter iuran hanya menampilkan transaksi iuran.
5. Form edit iuran tidak menampilkan pilihan bucket atau tipe.
6. Sheet pengaturan menyimpan nama dan ikon baru, lalu riwayat ikut berubah.
7. Bucket yang menjadi minus menampilkan penanda overbudget setelah iuran dicatat.

### 10.4 Regresi

1. Expense, setoran tabungan, pengeluaran tabungan, goal, sweep, dan refund berjalan seperti sebelumnya.
2. Backup tanpa iuran tetap lolos validasi dan impor.
3. Sinkronisasi dua perangkat dengan data lama tetap berjalan.
4. Test `DB_VERSION` tetap 2 dan jumlah seed kategori diperbarui bila ada assert yang menghitungnya.

## 11. Kriteria selesai

- Iuran bisa dicatat, diedit, dan dihapus tanpa memilih bucket.
- Jatah semua bucket memakai pemasukan dikurangi iuran.
- Saldo, total Belanja, dan analitik kategori konsisten dengan rumus di bagian 4.
- Kategori iuran bisa diganti nama dan ikon, tidak bisa dihapus.
- Data lama, backup, dan sinkronisasi tetap kompatibel.
- Seluruh pengujian di bagian 10 lulus, dan `LOCAL_REPORT.md` mencatat perintah serta hasilnya.

## 12. Risiko dan mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Klien lama membaca iuran | Saldo dan jatah terlalu besar sampai aplikasi diperbarui | Deploy server lebih dulu, pastikan update service worker saat rilis |
| Lupa memasukkan iuran ke salah satu agregat | Total Belanja atau analitik kurang | Semua agregat lewat `calcBalance`; test butir 1, 11, 12 |
| Kategori sistem terhapus tidak sengaja | Data iuran kehilangan label | `isDefault: true`; tombol hapus tidak disediakan |
| Jatah minus membingungkan | Pengguna tidak tahu kenapa bucket overbudget | Penanda overbudget yang sudah ada, tanpa pesan baru di beranda |
| Seed menimpa rename pengguna | Nama kategori kembali default | Seed hanya `put` bila ID belum ada |

## 13. Dampak file

Perkiraan file yang disentuh:

- `src/core/finance/types.ts`
- `src/core/finance/balance.ts`
- `src/core/finance/allocation.ts`
- `src/core/finance/guards.ts`
- `src/core/finance/selectors.ts`
- `src/core/finance/sweep.ts`
- `src/core/finance/analytics.ts`
- `src/core/finance/transaction-presentation.ts`
- `src/core/finance/safe-totals.ts`
- `src/core/db/repositories.ts`
- `src/features/transactions/persistence.ts`
- `src/features/transactions/QuickAddDialog.tsx`
- `src/features/transactions/quick-add.css`
- `src/features/history/HistoryScreen.tsx`
- `src/features/settings/SettingsScreen.tsx`
- `src/features/settings/settings.css`
- `src/features/settings/backup.ts`
- `src/features/onboarding/WelcomeDashboard.tsx`
- `server/accounts.ts`
- `docs/08-data-model.md`
- `docs/02-ia-user-flow.md`
- `docs/03-ux-interaction.md`
- `docs/task.md`
- test unit, integrasi, dan UI terkait

Dokumen produk dan desain lain hanya diperbarui bila ada aturan baru yang benar-benar bertentangan.
