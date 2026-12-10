import {
  Baby, Banknote, Bike, BookOpen, Briefcase, Bus, Camera, Car, Coffee, Coins, CreditCard,
  Droplets, Dumbbell, Film, Flame, Fuel, Gamepad2, Gift, GraduationCap, HandHeart, Heart, Home,
  Laptop, MapPin, Music, PartyPopper, PawPrint, PenTool, PiggyBank, Pill, Plane, Receipt,
  Scissors, Shapes, Shield, Shirt, ShoppingBag, ShoppingCart, Smartphone, Sparkles, Stethoscope,
  Target, TrendingUp, Umbrella, Users, Utensils, Wallet, Wifi, Wrench, Zap,
  type LucideIcon, type LucideProps,
} from 'lucide-react'
import { extractEmoji, isEmojiIcon, type CategoryIconName } from '@/core/finance/category-options'

const icons: Record<CategoryIconName, LucideIcon> = {
  home: Home,
  utensils: Utensils,
  coffee: Coffee,
  'shopping-bag': ShoppingBag,
  'shopping-cart': ShoppingCart,
  flame: Flame,
  droplets: Droplets,
  zap: Zap,
  wifi: Wifi,
  wrench: Wrench,
  car: Car,
  bike: Bike,
  bus: Bus,
  fuel: Fuel,
  plane: Plane,
  'map-pin': MapPin,
  briefcase: Briefcase,
  laptop: Laptop,
  smartphone: Smartphone,
  'graduation-cap': GraduationCap,
  'book-open': BookOpen,
  'pen-tool': PenTool,
  'party-popper': PartyPopper,
  sparkles: Sparkles,
  'gamepad-2': Gamepad2,
  film: Film,
  music: Music,
  camera: Camera,
  dumbbell: Dumbbell,
  shirt: Shirt,
  scissors: Scissors,
  heart: Heart,
  'hand-heart': HandHeart,
  pill: Pill,
  stethoscope: Stethoscope,
  baby: Baby,
  'paw-print': PawPrint,
  gift: Gift,
  users: Users,
  'piggy-bank': PiggyBank,
  wallet: Wallet,
  banknote: Banknote,
  coins: Coins,
  'credit-card': CreditCard,
  receipt: Receipt,
  shield: Shield,
  target: Target,
  umbrella: Umbrella,
  'trending-up': TrendingUp,
  shapes: Shapes,
}

export function CategoryIcon({ name, size = 18, ...props }: LucideProps & { name?: string }) {
  if (name && isEmojiIcon(name)) {
    const px = typeof size === 'number' ? size : 18
    return (
      <span
        aria-hidden="true"
        className="ui-emoji-icon"
        style={{ fontSize: `${Math.max(14, px)}px`, lineHeight: 1 }}
      >
        {extractEmoji(name)}
      </span>
    )
  }
  const Icon = icons[name as keyof typeof icons] ?? Target
  return <Icon size={size} aria-hidden="true" {...props} />
}
