import { Download, Headphones, Info, Loader2, RefreshCw, Smartphone, Sparkles } from 'lucide-react'
import { backendSwitchSupported, type ExtractionBackend } from '../api/youtube'
import { click, setHapticsEnabled } from '../haptics'
import type { UpdateInfo } from '../update'
import { GlassButton } from '../components/ui/GlassPrimitives'
import {
  SettingsNote,
  SettingsOptionRow,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from '../components/ui/SettingsList'

export function SettingsView({
  hapticsOn,
  setHapticsOn,
  bgPlayEnabled,
  onToggleBgPlay,
  backend,
  backendErr,
  onApplyBackend,
  appVersion,
  updateInfo,
  updateState,
  onCheckUpdate,
  onApplyUpdate,
}: {
  hapticsOn: boolean
  setHapticsOn: (next: boolean) => void
  bgPlayEnabled: boolean
  onToggleBgPlay: (next: boolean) => void
  backend: ExtractionBackend
  backendErr: string | null
  onApplyBackend: (b: ExtractionBackend) => void
  appVersion: string
  updateInfo: UpdateInfo | null
  updateState: 'idle' | 'checking' | 'latest' | 'error'
  onCheckUpdate: () => void
  onApplyUpdate: () => void
}) {
  return (
    <div className="page-enter mx-auto max-w-2xl space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-white">Settings</h1>
        <p className="text-sm text-[#8A8F98]">
          Playback engine, tactile feedback, and app updates.
        </p>
      </header>

      {updateInfo && (
        <div className="liquid-glass rounded-2xl border border-[#FF3B30]/35 bg-[#FF3B30]/10 p-4">
          <div className="flex items-center gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FF3B30] text-white shadow-[0_8px_20px_rgba(255,59,48,0.4)]">
              <Download className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">
                TubeOra v{updateInfo.version} available
              </p>
              <p className="mt-0.5 text-xs text-[#C8CDD6]">
                You are on v{appVersion || '…'} — tap Update to download the latest release.
              </p>
            </div>
            <GlassButton variant="primary" size="sm" onClick={onApplyUpdate}>
              Update
            </GlassButton>
          </div>
        </div>
      )}

      <SettingsSection title="Experience">
        <SettingsRow
          icon={<Smartphone className="h-4 w-4" />}
          label="Vibration feedback"
          hint="Subtle haptics when tapping buttons and switches."
          info="Follows your device reduce-motion preference automatically."
          right={
            <SettingsSwitch
              checked={hapticsOn}
              label="Vibration feedback"
              onToggle={() => {
                const next = !hapticsOn
                setHapticsEnabled(next)
                setHapticsOn(next)
                if (next) click()
              }}
            />
          }
        />
        <SettingsRow
          icon={<Headphones className="h-4 w-4" />}
          label="Background playback"
          hint="Keep songs and videos playing when minimized, switching apps, or locking the screen."
          info="Enables lock-screen media controls and keeps the Android background service active."
          right={
            <SettingsSwitch
              checked={bgPlayEnabled}
              label="Background playback"
              onToggle={() => {
                onToggleBgPlay(!bgPlayEnabled)
                click()
              }}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Video Engine">
        <SettingsOptionRow
          testId="backend-newpipe"
          label="NewPipe"
          hint="Recommended on Android — broadest format and stream support."
          selected={backend === 'newpipe'}
          disabled={!backendSwitchSupported}
          onSelect={() => onApplyBackend('newpipe')}
        />
        <SettingsOptionRow
          testId="backend-rust"
          label="Rust (RustyPipe)"
          hint="Fast native Rust extractor used on desktop and preview builds."
          selected={backend === 'rust'}
          disabled={!backendSwitchSupported}
          onSelect={() => onApplyBackend('rust')}
        />
        {!backendSwitchSupported && (
          <SettingsNote>
            Engine switching is available in the Android app; desktop and preview builds use Rust.
          </SettingsNote>
        )}
        {backendErr && (
          <p className="px-4 pb-2 text-xs text-rose-400">{backendErr}</p>
        )}
      </SettingsSection>

      <SettingsSection title="About & Updates">
        <SettingsRow
          icon={<Sparkles className="h-4 w-4" />}
          label="App updates"
          hint={
            updateState === 'checking'
              ? 'Checking GitHub Releases…'
              : updateState === 'latest'
                ? `You are on the latest version (v${appVersion || '…'}).`
                : updateState === 'error'
                  ? 'Could not check for updates — check your connection.'
                  : updateInfo
                    ? `v${updateInfo.version} is ready above.`
                    : `TubeOra v${appVersion || '…'}`
          }
          right={
            <GlassButton
              variant="tinted"
              size="sm"
              disabled={updateState === 'checking'}
              onClick={onCheckUpdate}
            >
              {updateState === 'checking' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Check
            </GlassButton>
          }
        />
        <SettingsRow
          icon={<Info className="h-4 w-4" />}
          label="TubeOra"
          value={appVersion ? `v${appVersion}` : 'v0.4.1'}
          hint="Liquid Glass YouTube client"
        />
      </SettingsSection>
    </div>
  )
}
