import { Link } from 'react-router-dom';
import ThemeToggle from '../components/ui/ThemeToggle.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useAuth } from '../store/auth.js';
import { AtozasPlansList } from '../atozas/atozasPlansReact.js';
import { ATOZAS_APP, PLAN_ACCENT, planLabel, usePlan } from '../lib/plan.js';

/**
 * /plans — the ATOZAS price list of this app, the same list atozasindia.in
 * shows for it. Open to visitors and signed-in users.
 *
 * No payment is taken here: every plan button is a link to the checkout on
 * atozasindia.in, which sends the buyer back to this page afterwards
 * (`?atozas_billing=success`; `usePlan` then reads the new plan).
 */
export default function PlansPage() {
  const plan = usePlan();
  const user = useAuth((s) => s.user);
  const status = useAuth((s) => s.status);
  const { theme } = useTheme();

  const signedIn = status === 'authenticated';
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const messagesLeft = plan.left('ai_messages');
  const messagesLimit = plan.limit('ai_messages');

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-slate-950">
      <header className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <Link to="/" className="flex items-center gap-2">
          <img
            src="/logo.png"
            alt="AtozAS AI"
            className="h-8 w-8 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
          />
          <span className="text-sm font-semibold">AtozAS AI</span>
        </Link>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-slate-800">
          Plans
        </span>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          <Link
            to="/"
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Back to chat
          </Link>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 py-8">
          <h1 className="text-2xl font-bold tracking-tight">
            Plans for{' '}
            <span className="bg-gradient-to-r from-blue-600 to-violet-600 bg-clip-text text-transparent">
              AtozAS AI
            </span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
            AtozAS AI is free to use. A plan gives you more AI messages a day, more files and
            pictures, and extra tools for your chats. You pay on atozasindia.in and come straight
            back here.
          </p>

          {signedIn ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-900">
              <span className="text-slate-500 dark:text-slate-400">Your plan</span>
              <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">
                {plan.loading ? '…' : planLabel(plan)}
              </span>
              {messagesLeft !== null && typeof messagesLimit === 'number' && (
                <span className="text-slate-500 dark:text-slate-400">
                  {messagesLeft} of {messagesLimit} AI messages left today
                </span>
              )}
              {user?.email && (
                <span className="w-full text-xs text-slate-400">
                  Plans are linked to your email. Buy with {user.email} so the plan shows up here.
                </span>
              )}
            </div>
          ) : (
            status === 'anonymous' && (
              <p className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                <Link to="/login" className="font-semibold text-violet-600 hover:underline dark:text-violet-400">
                  Sign in
                </Link>{' '}
                with the email you buy with, and your plan is used here automatically.
              </p>
            )
          )}

          <AtozasPlansList
            className="mt-6"
            app={ATOZAS_APP}
            tier={signedIn && plan.me ? plan.tier : undefined}
            planCode={plan.planCode || undefined}
            theme={dark ? 'dark' : 'light'}
            accent={PLAN_ACCENT}
            heading=""
            compare="open"
          />
        </div>
      </main>
    </div>
  );
}
