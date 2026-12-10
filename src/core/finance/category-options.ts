export const CATEGORY_ICONS = [
  // Harian & Rumah
  'home', 'utensils', 'coffee', 'shopping-bag', 'shopping-cart', 'flame', 'droplets', 'zap', 'wifi', 'wrench',
  // Transport & Perjalanan
  'car', 'bike', 'bus', 'fuel', 'plane', 'map-pin',
  // Kerja, Belajar & Komunikasi
  'briefcase', 'laptop', 'smartphone', 'graduation-cap', 'book-open', 'pen-tool',
  // Hiburan & Gaya Hidup
  'party-popper', 'sparkles', 'gamepad-2', 'film', 'music', 'camera', 'dumbbell', 'shirt', 'scissors',
  // Kesehatan, Sosial & Keluarga
  'heart', 'hand-heart', 'pill', 'stethoscope', 'baby', 'paw-print', 'gift', 'users',
  // Keuangan & Target
  'piggy-bank', 'wallet', 'banknote', 'coins', 'credit-card', 'receipt', 'shield', 'target', 'umbrella', 'trending-up', 'shapes',
] as const

export type CategoryIconName = typeof CATEGORY_ICONS[number]

export interface IconOption {
  name: CategoryIconName
  label: string
  category: 'harian' | 'transport' | 'kerja' | 'hiburan' | 'kesehatan' | 'keuangan'
}

export const ICON_CATEGORIES = [
  { id: 'all', label: 'Semua' },
  { id: 'harian', label: 'Harian' },
  { id: 'transport', label: 'Transport' },
  { id: 'hiburan', label: 'Gaya & Hobi' },
  { id: 'kerja', label: 'Kerja & Belajar' },
  { id: 'kesehatan', label: 'Sosial & Sehat' },
  { id: 'keuangan', label: 'Keuangan' },
] as const

export type IconCategoryId = typeof ICON_CATEGORIES[number]['id']

export const ICON_CATALOG: readonly IconOption[] = [
  { name: 'home', label: 'Rumah', category: 'harian' },
  { name: 'utensils', label: 'Makan', category: 'harian' },
  { name: 'coffee', label: 'Kopi & Jajan', category: 'harian' },
  { name: 'shopping-bag', label: 'Belanja', category: 'harian' },
  { name: 'shopping-cart', label: 'Groceries', category: 'harian' },
  { name: 'zap', label: 'Listrik', category: 'harian' },
  { name: 'droplets', label: 'Air', category: 'harian' },
  { name: 'wifi', label: 'Internet', category: 'harian' },
  { name: 'flame', label: 'Gas & Dapur', category: 'harian' },
  { name: 'wrench', label: 'Perbaikan', category: 'harian' },

  { name: 'car', label: 'Mobil', category: 'transport' },
  { name: 'bike', label: 'Motor / Sepeda', category: 'transport' },
  { name: 'bus', label: 'Transport Umum', category: 'transport' },
  { name: 'fuel', label: 'Bensin', category: 'transport' },
  { name: 'plane', label: 'Perjalanan', category: 'transport' },
  { name: 'map-pin', label: 'Destinasi', category: 'transport' },

  { name: 'briefcase', label: 'Kerja', category: 'kerja' },
  { name: 'laptop', label: 'Perangkat', category: 'kerja' },
  { name: 'smartphone', label: 'Pulsa & HP', category: 'kerja' },
  { name: 'graduation-cap', label: 'Pendidikan', category: 'kerja' },
  { name: 'book-open', label: 'Buku', category: 'kerja' },
  { name: 'pen-tool', label: 'Alat Tulis', category: 'kerja' },

  { name: 'party-popper', label: 'Hiburan', category: 'hiburan' },
  { name: 'sparkles', label: 'Self-reward', category: 'hiburan' },
  { name: 'gamepad-2', label: 'Game', category: 'hiburan' },
  { name: 'film', label: 'Nonton', category: 'hiburan' },
  { name: 'music', label: 'Musik', category: 'hiburan' },
  { name: 'camera', label: 'Foto & Hobi', category: 'hiburan' },
  { name: 'dumbbell', label: 'Olahraga', category: 'hiburan' },
  { name: 'shirt', label: 'Pakaian', category: 'hiburan' },
  { name: 'scissors', label: 'Perawatan', category: 'hiburan' },

  { name: 'heart', label: 'Keluarga', category: 'kesehatan' },
  { name: 'hand-heart', label: 'Sedekah & Sosial', category: 'kesehatan' },
  { name: 'pill', label: 'Obat', category: 'kesehatan' },
  { name: 'stethoscope', label: 'Kesehatan', category: 'kesehatan' },
  { name: 'baby', label: 'Anak', category: 'kesehatan' },
  { name: 'paw-print', label: 'Hewan Peliharaan', category: 'kesehatan' },
  { name: 'gift', label: 'Hadiah', category: 'kesehatan' },
  { name: 'users', label: 'Komunitas', category: 'kesehatan' },

  { name: 'piggy-bank', label: 'Tabungan', category: 'keuangan' },
  { name: 'wallet', label: 'Dompet', category: 'keuangan' },
  { name: 'banknote', label: 'Tunai', category: 'keuangan' },
  { name: 'coins', label: 'Koin & Receh', category: 'keuangan' },
  { name: 'credit-card', label: 'Tagihan Kartu', category: 'keuangan' },
  { name: 'receipt', label: 'Cicilan / Struk', category: 'keuangan' },
  { name: 'shield', label: 'Dana Darurat', category: 'keuangan' },
  { name: 'target', label: 'Target', category: 'keuangan' },
  { name: 'umbrella', label: 'Asuransi', category: 'keuangan' },
  { name: 'trending-up', label: 'Investasi', category: 'keuangan' },
  { name: 'shapes', label: 'Lainnya', category: 'keuangan' },
] as const

export const ICON_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ICON_CATALOG.map(item => [item.name, item.label]),
)

export const EMOJI_PRESETS = [
  '🏠', '🍽️', '☕', '🛒', '🚗', '⛽', '✈️', '📱',
  '💼', '🎓', '🎮', '🎬', '💪', '👕', '🎁', '❤️',
  '🏥', '🐾', '🐷', '💰', '🛡️', '🎯', '🧾', '✨',
] as const

const ICON_SET = new Set<string>(CATEGORY_ICONS)

export function isEmojiIcon(value: string): boolean {
  return value.startsWith('emoji:') && value.length > 6 && value.length <= 24
}

export function extractEmoji(value: string): string {
  return value.slice(6)
}

export function isValidIconValue(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (ICON_SET.has(value)) return true
  if (isEmojiIcon(value)) {
    const emoji = extractEmoji(value).trim()
    return emoji.length > 0 && emoji.length <= 16 && !/[\u0000-\u001F<>]/.test(emoji)
  }
  return false
}

export function iconDisplayLabel(value?: string): string {
  if (!value) return 'Pilih ikon'
  if (isEmojiIcon(value)) return `Emoji ${extractEmoji(value)}`
  return ICON_LABEL_MAP[value] ?? value.split('-').join(' ')
}

export const CATEGORY_COLORS = [
  '#E6EFDB', '#F3E3D3', '#FBE3CE', '#E4DFF5', '#F7DCD6',
  '#F8E9CE', '#DCEEE0', '#DDE9F7', '#ECE6DC', '#DCE7EB',
  '#F4DFEA', '#DFECEA',
] as const
