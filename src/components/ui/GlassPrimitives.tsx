import React, { useEffect, useState } from 'react'
import { ChevronLeft, Check, Info } from 'lucide-react'
import { haptic } from '../../haptics'

/* -------------------------------------------------------------------------- */
/*  GlassButton (Playora style)                                               */
/* -------------------------------------------------------------------------- */

interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'glass' | 'tinted' | 'primary'
  size?: 'sm' | 'md' | 'lg'
  children: React.ReactNode
}

const BUTTON_SIZES = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-sm gap-2',
}

export function GlassButton({
  variant = 'glass',
  size = 'md',
  className = '',
  children,
  onClick,
  ...rest
}: GlassButtonProps) {
  const base =
    variant === 'primary'
      ? 'bg-[#FF3B30] hover:bg-[#ff5147] text-white shadow-[0_10px_28px_rgba(255,59,48,0.4)] border border-white/15'
      : variant === 'tinted'
        ? 'bg-neutral-900/90 hover:bg-neutral-800/90 text-white border border-white/12 shadow-[0_10px_28px_rgba(0,0,0,0.45)]'
        : 'liquid-glass-pill text-white hover:bg-white/[0.12]'

  return (
    <button
      type="button"
      onClick={(e) => {
        haptic('tick')
        onClick?.(e)
      }}
      className={`pressable inline-flex items-center justify-center rounded-full font-semibold select-none cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${BUTTON_SIZES[size]} ${base} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  ProminentBackButton (Playora style)                                       */
/* -------------------------------------------------------------------------- */

export function ProminentBackButton({
  onBack,
  label = 'Back',
}: {
  onBack: () => void
  label?: string
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic('tick')
        onBack()
      }}
      data-testid="back-btn"
      aria-label={label}
      className="pressable liquid-glass-pill group inline-flex h-11 items-center gap-1.5 rounded-full pl-2.5 pr-4 text-sm font-medium text-white shadow-[0_10px_28px_rgba(0,0,0,0.5)]"
    >
      <ChevronLeft className="h-5 w-5 text-white/80 transition-transform duration-150 group-hover:-translate-x-0.5" />
      <span>{label}</span>
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  GlassTabs (Playora floating pill navigation)                              */
/* -------------------------------------------------------------------------- */

export type GlassTabOption<T extends string> = {
  value: T
  label: string
  icon?: React.ReactNode
  badge?: boolean
  'aria-label'?: string
}

export function GlassTabs<T extends string>({
  options,
  value,
  onValueChange,
  'aria-label': ariaLabel,
  showActiveLabelOnly = false,
  className = '',
}: {
  options: readonly GlassTabOption<T>[]
  value: T | null
  onValueChange: (val: T) => void
  'aria-label': string
  showActiveLabelOnly?: boolean
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center gap-1 rounded-full bg-[#0B0D12]/80 backdrop-blur-md border border-white/15 p-1 shadow-[0_14px_40px_rgba(0,0,0,0.55)] ${className}`}
    >
      {options.map((opt) => {
        const selected = opt.value === value
        const showLabel = opt.label && (!showActiveLabelOnly || selected)
        return (
          <button
            key={opt.value}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-current={selected ? 'page' : undefined}
            aria-label={opt['aria-label'] ?? opt.label}
            onClick={() => {
              haptic('click')
              onValueChange(opt.value)
            }}
            className={`pressable relative inline-flex h-10 items-center justify-center gap-2 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-colors duration-200 select-none cursor-pointer ${
              selected ? 'text-white' : 'text-[#8A8F98] hover:text-white'
            }`}
          >
            {selected && (
              <span
                aria-hidden="true"
                className="liquid-active-indicator absolute inset-0 rounded-full"
              />
            )}
            {opt.icon && <span className="relative z-10 flex shrink-0">{opt.icon}</span>}
            {showLabel && <span className="relative z-10">{opt.label}</span>}
            {opt.badge && (
              <span
                aria-hidden="true"
                className="relative z-10 h-2 w-2 rounded-full bg-[#FF3B30]"
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  LiquidSwitch (Playora Bencho-inspired switch)                             */
/* -------------------------------------------------------------------------- */

export function LiquidSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: () => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange()
      }}
      className={`relative inline-flex h-[26px] w-[48px] shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:opacity-40 ${
        checked
          ? 'border-[#FF3B30]/60 bg-[#FF3B30]'
          : 'border-white/15 bg-white/[0.12]'
      }`}
    >
      <span
        className={`pointer-events-none block h-[20px] w-[20px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.4)] transition-transform duration-200 ${
          checked ? 'translate-x-[24px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  GlassDropdownMenu                                                         */
/* -------------------------------------------------------------------------- */

export interface DropdownAction {
  label: string
  icon?: React.ReactNode
  danger?: boolean
  onSelect: () => void
}

export function GlassDropdownMenu({
  open,
  onClose,
  items,
  align = 'right',
  testId = 'card-menu',
}: {
  open: boolean
  onClose: () => void
  items: DropdownAction[]
  align?: 'left' | 'right'
  testId?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-40"
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
      />
      <div
        role="menu"
        data-testid={testId}
        className={`absolute top-full mt-1.5 z-50 w-52 overflow-hidden rounded-2xl border border-white/15 bg-[#12141A]/95 backdrop-blur-xl py-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.75)] ${
          align === 'right' ? 'right-0' : 'left-0'
        }`}
      >
        {items.map((item) => (
          <button
            key={item.label}
            role="menuitem"
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              haptic('click')
              item.onSelect()
              onClose()
            }}
            className={`flex min-h-[42px] w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13.5px] font-medium transition-colors hover:bg-white/[0.08] active:bg-white/[0.12] ${
              item.danger ? 'text-rose-300' : 'text-[#F7F8F8]'
            }`}
          >
            {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/* -------------------------------------------------------------------------- */
/*  InfoPill (compact tap-to-explain popover replacement)                     */
/* -------------------------------------------------------------------------- */

export function InfoTip({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={`About ${title}`}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        className="flex h-5 w-5 items-center justify-center rounded-full border border-white/20 text-[#8A8F98] hover:text-white"
      >
        <Info className="h-3 w-3" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-7 z-50 w-64 rounded-2xl border border-white/15 bg-[#12141A]/95 p-3.5 text-left shadow-[0_18px_48px_rgba(0,0,0,0.75)] backdrop-blur-xl">
            <p className="text-xs font-semibold text-white">{title}</p>
            <p className="mt-1 text-xs leading-relaxed text-[#8A8F98]">{text}</p>
          </div>
        </>
      )}
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/*  Lightweight Playora-style Toast system                                    */
/* -------------------------------------------------------------------------- */

type ToastItem = { id: number; message: string; tone?: 'default' | 'success' | 'error' }
type ToastListener = (items: ToastItem[]) => void

let nextToastId = 1
let toastQueue: ToastItem[] = []
const listeners = new Set<ToastListener>()

function notifyListeners() {
  for (const fn of listeners) fn([...toastQueue])
}

export const toast = {
  show(message: string, tone: ToastItem['tone'] = 'default') {
    const id = nextToastId++
    toastQueue = [...toastQueue.slice(-2), { id, message, tone }]
    notifyListeners()
    window.setTimeout(() => {
      toastQueue = toastQueue.filter((t) => t.id !== id)
      notifyListeners()
    }, 2400)
  },
  success(message: string) {
    this.show(message, 'success')
  },
  error(message: string) {
    this.show(message, 'error')
  },
}

export function ToastContainer() {
  const [items, setItems] = useState<ToastItem[]>([])
  useEffect(() => {
    listeners.add(setItems)
    return () => {
      listeners.delete(setItems)
    }
  }, [])

  if (!items.length) return null

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-4 z-[100] flex flex-col items-center gap-2 px-4 pt-[env(safe-area-inset-top)]"
    >
      {items.map((t) => (
        <div
          key={t.id}
          className="liquid-glass-pill pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium text-white shadow-[0_14px_40px_rgba(0,0,0,0.65)]"
        >
          {t.tone === 'success' && <Check className="h-3.5 w-3.5 text-emerald-400" />}
          {t.tone === 'error' && <span className="h-2 w-2 rounded-full bg-[#FF3B30]" />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}
