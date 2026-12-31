import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../store/auth.js';
import { useChat } from '../store/chat.js';
import { useReadAloud } from '../store/readAloud.js';
import { useTheme } from '../context/ThemeContext.jsx';
import Spinner from '../components/ui/Spinner.jsx';
import { presentMode } from '../components/chat/ModePicker.jsx';
import {
  READ_ALOUD_SPEEDS,
  getReadAloudSpeed,
  getRecognitionCtor,
  hasVoiceConsent,
  revokeVoiceConsent,
  setReadAloudSpeed,
} from '../lib/speech.js';
import {
  MAX_NAME_LENGTH,
  THEME_OPTIONS,
  nameProblem,
  pickDefaultProfile,
  signInMethodLabel,
} from '../lib/settings.js';

const SAMPLE_ID = 'settings-sample';
const SAMPLE_TEXT = 'This is how answers will sound when they are read aloud.';

/**
 * Settings for the signed-in user.
 *
 * Name and the default answer mode are saved to the account. Theme, read-aloud
 * speed and the microphone notice are kept on this device, because they depend
 * on the screen and the voices this device has.
 */
export default function SettingsPage() {
  return (
    <div className="h-full overflow-y-auto bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
            Back to chat
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 pb-16 pt-6">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <ProfileSection />
        <AppearanceSection />
        <AnswerModeSection />
        <VoiceSection />
      </main>
    </div>
  );
}

function Section({ title, description, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {description && (
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>
      )}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function ErrorText({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
      {children}
    </p>
  );
}

/** Segmented choice: one of a few options, shown side by side. */
function ChoiceRow({ label, options, value, onChange, disabled }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`rounded-xl border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              selected
                ? 'border-violet-500 bg-violet-50 text-violet-700 dark:border-violet-500 dark:bg-violet-950/40 dark:text-violet-300'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function ProfileSection() {
  const user = useAuth((s) => s.user);
  const updateProfile = useAuth((s) => s.updateProfile);
  const [name, setName] = useState(user?.name || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  const trimmed = name.trim();
  const changed = trimmed !== (user?.name || '');
  const problem = changed ? nameProblem(name) : null;
  const method = signInMethodLabel(user);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!changed || problem || saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const next = await updateProfile({ name: trimmed });
      setName(next?.name || trimmed);
      setSaved(true);
    } catch (err) {
      setError(err.details?.[0]?.message || err.message || 'Could not save your name.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Profile">
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="settings-name" className="text-sm font-medium">
          Name
        </label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input
            id="settings-name"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            autoComplete="name"
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
              setError(null);
            }}
            aria-invalid={Boolean(problem)}
            aria-describedby="settings-name-help"
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-500 dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            disabled={!changed || Boolean(problem) || saving}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:from-blue-700 hover:to-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Spinner size={14} />}
            Save
          </button>
        </div>
        <p id="settings-name-help" className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Shown in the sidebar and in the greeting.
        </p>
        <ErrorText>{problem || error}</ErrorText>
        {saved && !changed && (
          <p role="status" className="mt-2 text-sm text-emerald-600 dark:text-emerald-400">
            Name saved.
          </p>
        )}
      </form>

      <dl className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-sm dark:border-slate-800">
        <div className="flex flex-wrap gap-x-3">
          <dt className="w-24 flex-none text-slate-500 dark:text-slate-400">Email</dt>
          <dd className="min-w-0 break-all">{user?.email}</dd>
        </div>
        {method && (
          <div className="flex flex-wrap gap-x-3">
            <dt className="w-24 flex-none text-slate-500 dark:text-slate-400">Sign-in</dt>
            <dd>{method}</dd>
          </div>
        )}
      </dl>
    </Section>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  return (
    <Section title="Appearance" description="Saved on this device.">
      <ChoiceRow label="Theme" options={THEME_OPTIONS} value={theme} onChange={setTheme} />
    </Section>
  );
}

function AnswerModeSection() {
  const user = useAuth((s) => s.user);
  const updateProfile = useAuth((s) => s.updateProfile);
  const profiles = useChat((s) => s.profiles);
  const fallback = useChat((s) => s.defaultProfile);
  const loadModels = useChat((s) => s.loadModels);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState(null);

  // Opening /settings directly (a reload) arrives before the chat page has
  // fetched the list of modes.
  useEffect(() => {
    if (!profiles.length) loadModels();
  }, [profiles.length, loadModels]);

  const current = pickDefaultProfile(profiles, user?.settings?.defaultProfile, fallback);

  const choose = async (id) => {
    if (id === current || savingId) return;
    setSavingId(id);
    setError(null);
    try {
      await updateProfile({ defaultProfile: id });
      // The chat page reads this when it starts a new chat.
      useChat.setState({ defaultProfile: id });
    } catch (err) {
      setError(err.message || 'Could not save the answer mode.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Section
      title="Default answer mode"
      description="The mode a new chat starts in. You can still change it for any message from the box where you type."
    >
      {profiles.length === 0 ? (
        <div className="flex justify-center py-4">
          <Spinner size={20} />
        </div>
      ) : (
        <ul role="radiogroup" aria-label="Default answer mode" className="space-y-2">
          {profiles.map((profile) => {
            const mode = presentMode(profile);
            const selected = mode.id === current;
            const saving = savingId === mode.id;
            return (
              <li key={mode.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={Boolean(savingId)}
                  onClick={() => choose(mode.id)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition disabled:cursor-not-allowed ${
                    selected
                      ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/40'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                  }`}
                >
                  <mode.Icon className="h-5 w-5 flex-none text-slate-500 dark:text-slate-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{mode.label}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {mode.description}
                    </span>
                  </span>
                  {saving ? (
                    <Spinner size={16} />
                  ) : (
                    selected && (
                      <span className="flex-none text-xs font-semibold text-violet-600 dark:text-violet-400">
                        Default
                      </span>
                    )
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

function VoiceSection() {
  const voice = useReadAloud((s) => s.voice);
  const speakingId = useReadAloud((s) => s.speakingId);
  const initReadAloud = useReadAloud((s) => s.init);
  const toggle = useReadAloud((s) => s.toggle);
  const stop = useReadAloud((s) => s.stop);
  const [speed, setSpeed] = useState(() => getReadAloudSpeed());
  const [consent, setConsent] = useState(() => hasVoiceConsent());
  const canListen = Boolean(getRecognitionCtor());
  const playing = speakingId === SAMPLE_ID;

  useEffect(() => {
    initReadAloud();
    // Leaving the page must not leave the sample playing.
    return () => {
      if (useReadAloud.getState().speakingId === SAMPLE_ID) stop();
    };
  }, [initReadAloud, stop]);

  const chooseSpeed = (id) => {
    setReadAloudSpeed(id);
    setSpeed(getReadAloudSpeed());
    // A sample that is playing keeps its old speed; stop it so the next one is right.
    if (playing) stop();
  };

  const forgetConsent = () => {
    revokeVoiceConsent();
    setConsent(hasVoiceConsent());
  };

  return (
    <Section title="Voice" description="Saved on this device.">
      <h3 className="text-sm font-medium">Read aloud speed</h3>
      {voice ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ChoiceRow
            label="Read aloud speed"
            options={READ_ALOUD_SPEEDS.map((s) => ({ value: s.id, label: s.label }))}
            value={speed}
            onChange={chooseSpeed}
          />
          <button
            type="button"
            onClick={() => toggle(SAMPLE_ID, SAMPLE_TEXT)}
            aria-pressed={playing}
            className="rounded-xl px-3 py-2 text-sm font-medium text-violet-600 transition hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/40"
          >
            {playing ? 'Stop sample' : 'Play sample'}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Read aloud is not available on this device: it has no built-in English voice.
        </p>
      )}

      <h3 className="mt-5 text-sm font-medium">Voice input</h3>
      {!canListen ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Voice input is not available in this browser.
        </p>
      ) : consent ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-slate-600 dark:text-slate-300">
            You accepted the microphone notice on this device.
          </p>
          <button
            type="button"
            onClick={forgetConsent}
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Ask me again
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          You will be asked before the microphone is used for the first time.
        </p>
      )}
    </Section>
  );
}
