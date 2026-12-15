import React from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { InfoTip, LiquidSwitch } from './GlassPrimitives'

export function SettingsSwitch({
  checked,
  onToggle,
  label,
}: {
  checked: boolean
  onToggle: () => void
  label: string
}) {
  return <LiquidSwitch checked={checked} onChange={onToggle} label={label} />
}

export function SettingsRow({
  label,
  icon,
  hint,
  info,
  value,
  onClick,
  chevron,
  right,
  disabled,
}: {
  label: string
  icon?: React.ReactNode
  hint?: string
  info?: string
  value?: string
  onClick?: () => void
  chevron?: boolean
  right?: React.ReactNode
  disabled?: boolean
}) {
  const inner = (
    <>
      <span className="flex flex-1 min-w-0 items-center gap-3 text-left">
        {icon && (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-white/[0.08] bg-white/[0.06] text-zinc-200">
            {icon}
          </span>
        )}
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="block text-sm font-medium text-white">{label}</span>
            {info && !onClick && <InfoTip title={label} text={info} />}
          </span>
          {hint && (
            <span className="mt-0.5 block break-words text-xs leading-snug text-[#8A8F98]">
              {hint}
            </span>
          )}
        </span>
      </span>
      <span className="flex shrink-0 min-w-0 items-center gap-2">
        {value !== undefined && value !== '' && (
          <span className="max-w-[110px] truncate text-xs text-[#8A8F98] sm:max-w-[180px]">
            {value}
          </span>
        )}
        {right}
        {chevron && (
          <ChevronRight className="h-4 w-4 shrink-0 text-[#8A8F98] transition-transform duration-150 group-hover:translate-x-0.5" />
        )}
      </span>
    </>
  )

  const base =
    'group w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-4 rounded-xl transition-colors duration-150'

  if (onClick) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`${base} cursor-pointer hover:bg-white/[0.04] active:bg-white/[0.07] disabled:pointer-events-none disabled:opacity-40`}
      >
        {inner}
      </button>
    )
  }

  return <div className={base}>{inner}</div>
}

export function SettingsOptionRow({
  label,
  hint,
  selected,
  onSelect,
  disabled = false,
  testId,
}: {
  label: string
  hint?: string
  selected: boolean
  onSelect: () => void
  disabled?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onSelect}
      className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-4 rounded-xl px-4 py-2.5 text-left transition-colors duration-150 hover:bg-white/[0.04] active:bg-white/[0.07] disabled:pointer-events-none disabled:opacity-45"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-white">{label}</span>
        {hint && <span className="mt-0.5 block text-xs leading-snug text-[#8A8F98]">{hint}</span>}
      </span>
      {selected && <Check className="h-4 w-4 shrink-0 text-[#FF3B30]" />}
    </button>
  )
}

export function SettingsSection({
  title,
  children,
}: {
  title?: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-1.5">
      {title && (
        <h3 className="px-4 text-xs font-medium uppercase tracking-wider text-[#8A8F98]">
          {title}
        </h3>
      )}
      <div className="liquid-glass overflow-hidden rounded-2xl border border-white/[0.08] p-1">
        {children}
      </div>
    </section>
  )
}

export function SettingsNote({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pt-1 text-xs leading-relaxed text-[#8A8F98]">{children}</p>
}
