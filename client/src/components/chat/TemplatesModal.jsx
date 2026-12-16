import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api.js';
import {
  MAX_TEMPLATE_CONTENT_LENGTH,
  MAX_TEMPLATE_TITLE_LENGTH,
  READY_TEMPLATES,
  fillTemplate,
  filterTemplates,
  findBlanks,
  groupByCategory,
  isLongBlank,
  templateProblems,
} from '../../lib/promptTemplates.js';
import ConfirmModal from '../ui/ConfirmModal.jsx';
import Spinner from '../ui/Spinner.jsx';

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-500 dark:border-slate-700 dark:bg-slate-800';
const quietButton =
  'rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800';
const mainButton =
  'rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50';
const errorClass = 'mt-1 text-xs text-red-600 dark:text-red-400';
const labelClass = 'block text-sm font-medium text-slate-700 dark:text-slate-200';

/** Focusing a box on a phone opens its keyboard over the list, so only with a mouse. */
const canHover = () => window.matchMedia('(hover: hover)').matches;

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });

/**
 * The template library: the user's own templates and the ready-made ones.
 * Choosing one asks for its blanks, then hands the finished text to `onUse`.
 * Nothing is sent from here.
 *
 * Mount it only while it is open. It is drawn in a portal because the message
 * box sits in a scrolling area below the sidebar.
 *
 * @param {object} props
 * @param {(text: string) => void} props.onUse
 * @param {() => void} props.onClose
 */
export default function TemplatesModal({ onUse, onClose }) {
  /** `{ name: 'list' }`, `{ name: 'fill', template }` or `{ name: 'edit', template|null }`. */
  const [view, setView] = useState({ name: 'list' });
  const [own, setOwn] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  /** True once something was typed in a form: it is then closed only by its buttons. */
  const dirty = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { templates } = await api.get('/prompt-templates');
      setOwn(Array.isArray(templates) ? templates : []);
    } catch (err) {
      setLoadError(err.message || 'Could not load your templates.');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const show = (next) => {
    dirty.current = false;
    setDeleteError(null);
    setView(next);
  };

  /** Escape or a click outside: one step back, never losing typed text. */
  const stepBack = () => {
    if (toDelete) return;
    if (view.name === 'list') onClose();
    else if (!dirty.current) show({ name: 'list' });
  };
  const stepBackRef = useRef(stepBack);
  stepBackRef.current = stepBack;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') stepBackRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (template) => {
    if (findBlanks(template.content).length) show({ name: 'fill', template });
    else onUse(template.content);
  };

  const save = async ({ title, content }) => {
    const editing = view.template;
    const { template } = editing
      ? await api.patch(`/prompt-templates/${editing.id}`, { title, content })
      : await api.post('/prompt-templates', { title, content });
    setOwn((list) => [...(list || []).filter((t) => t.id !== template.id), template].sort(byTitle));
    setQuery('');
    show({ name: 'list' });
  };

  const confirmDelete = async () => {
    const template = toDelete;
    setToDelete(null);
    setDeleteError(null);
    try {
      await api.delete(`/prompt-templates/${template.id}`);
    } catch (err) {
      // Already deleted in another tab: the result is what was asked for.
      if (err.status !== 404) {
        setDeleteError(err.message || 'Could not delete the template.');
        return;
      }
    }
    setOwn((list) => (list || []).filter((t) => t.id !== template.id));
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4" role="presentation">
      <div className="absolute inset-0 bg-black/40" onMouseDown={stepBack} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="templates-title"
        className="relative flex max-h-[88vh] w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white text-slate-800 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {view.name === 'list' && (
          <TemplateList
            own={own}
            loadError={loadError}
            deleteError={deleteError}
            query={query}
            onQuery={setQuery}
            onRetry={load}
            onChoose={choose}
            onNew={() => show({ name: 'edit', template: null })}
            onEdit={(template) => show({ name: 'edit', template })}
            onDelete={setToDelete}
            onClose={onClose}
          />
        )}
        {view.name === 'fill' && (
          <FillForm
            template={view.template}
            onDirty={() => {
              dirty.current = true;
            }}
            onBack={() => show({ name: 'list' })}
            onUse={onUse}
          />
        )}
        {view.name === 'edit' && (
          <EditForm
            template={view.template}
            templates={own || []}
            onDirty={() => {
              dirty.current = true;
            }}
            onBack={() => show({ name: 'list' })}
            onSave={save}
          />
        )}
      </div>

      <ConfirmModal
        open={Boolean(toDelete)}
        title="Delete this template?"
        message={toDelete ? `"${toDelete.title}" will be deleted. This cannot be undone.` : ''}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>,
    document.body,
  );
}

function TemplateList({
  own,
  loadError,
  deleteError,
  query,
  onQuery,
  onRetry,
  onChoose,
  onNew,
  onEdit,
  onDelete,
  onClose,
}) {
  const searchRef = useRef(null);
  useEffect(() => {
    if (canHover()) searchRef.current?.focus();
  }, []);

  const searching = Boolean(query.trim());
  const mine = filterTemplates(own || [], query);
  const groups = groupByCategory(filterTemplates(READY_TEMPLATES, query));
  const nothing = searching && own !== null && mine.length === 0 && groups.length === 0;

  return (
    <>
      <div className="flex items-center gap-2 px-5 pb-3 pt-4">
        <h2 id="templates-title" className="min-w-0 flex-1 text-base font-semibold">
          Prompt templates
        </h2>
        <button type="button" onClick={onNew} disabled={own === null} className={mainButton}>
          + New template
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          aria-label="Close templates"
          title="Close"
        >
          <Icon>
            <path d="M6 6l12 12M18 6L6 18" />
          </Icon>
        </button>
      </div>
      <div className="px-5 pb-3">
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search templates..."
          aria-label="Search templates"
          autoComplete="off"
          className={inputClass}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {deleteError && (
          <p role="alert" className="px-2 pb-2 text-xs text-red-600 dark:text-red-400">
            {deleteError}
          </p>
        )}
        {nothing && (
          <p className="px-2 py-6 text-center text-sm text-slate-400">
            No template matches &ldquo;{query.trim()}&rdquo;.
          </p>
        )}

        {(!searching || mine.length > 0 || loadError || own === null) && (
          <Section title="My templates">
            {loadError ? (
              <p role="alert" className="px-2 py-2 text-sm text-red-600 dark:text-red-400">
                {loadError}{' '}
                <button type="button" onClick={onRetry} className="font-medium underline underline-offset-2">
                  Try again
                </button>
              </p>
            ) : own === null ? (
              <div className="flex justify-center py-3" aria-label="Loading your templates">
                <Spinner size={18} />
              </div>
            ) : mine.length === 0 ? (
              <p className="px-2 py-2 text-sm text-slate-400">
                Save a prompt you use often, and it will be here next time.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {mine.map((t) => (
                  <TemplateRow key={t.id} template={t} onChoose={onChoose}>
                    <RowButton label={`Edit ${t.title}`} title="Edit" onClick={() => onEdit(t)}>
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                    </RowButton>
                    <RowButton label={`Delete ${t.title}`} title="Delete" onClick={() => onDelete(t)}>
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                    </RowButton>
                  </TemplateRow>
                ))}
              </ul>
            )}
          </Section>
        )}

        {groups.map(({ category, items }) => (
          <Section key={category} title={category}>
            <ul className="space-y-0.5">
              {items.map((t) => (
                <TemplateRow key={t.id} template={t} onChoose={onChoose} />
              ))}
            </ul>
          </Section>
        ))}
      </div>
    </>
  );
}

function Section({ title, children }) {
  return (
    <section className="mb-3">
      <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {title}
      </h3>
      {children}
    </section>
  );
}

function TemplateRow({ template, onChoose, children }) {
  return (
    <li className="flex items-center gap-1 rounded-xl pr-1 transition hover:bg-slate-100 dark:hover:bg-slate-800">
      <button
        type="button"
        onClick={() => onChoose(template)}
        className="min-w-0 flex-1 rounded-xl px-2 py-2 text-left"
      >
        <span className="block truncate text-sm font-medium" title={template.title}>
          {template.title}
        </span>
        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
          {template.content}
        </span>
      </button>
      {children}
    </li>
  );
}

function RowButton({ label, title, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title}
      className="flex-none rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
    >
      <Icon>{children}</Icon>
    </button>
  );
}

/** Asks for the blanks of a template. Any of them may be left empty. */
function FillForm({ template, onDirty, onBack, onUse }) {
  const blanks = findBlanks(template.content);
  const [values, setValues] = useState({});
  const firstRef = useRef(null);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const submit = (e) => {
    e.preventDefault();
    onUse(fillTemplate(template.content, values));
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <div className="px-5 pt-4">
        <h2 id="templates-title" className="truncate text-base font-semibold" title={template.title}>
          {template.title}
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Fill in the blanks. You can still change the text before you send it.
        </p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {blanks.map(({ key, label }, i) => {
          const Field = isLongBlank(label) ? 'textarea' : 'input';
          return (
            <div key={key}>
              <label htmlFor={`template-blank-${i}`} className={labelClass}>
                {label[0].toUpperCase() + label.slice(1)}
              </label>
              <Field
                id={`template-blank-${i}`}
                ref={i === 0 ? firstRef : undefined}
                {...(Field === 'textarea' ? { rows: 4 } : { type: 'text', autoComplete: 'off' })}
                value={values[key] || ''}
                onChange={(e) => {
                  onDirty();
                  setValues((v) => ({ ...v, [key]: e.target.value }));
                }}
                className={`mt-1 ${inputClass}`}
              />
            </div>
          );
        })}
      </div>
      <FormButtons onBack={onBack} backLabel="Back" submitLabel="Use template" />
    </form>
  );
}

function EditForm({ template, templates, onDirty, onBack, onSave }) {
  const [title, setTitle] = useState(template?.title || '');
  const [content, setContent] = useState(template?.content || '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const titleRef = useRef(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const problems = templateProblems({ title, content }, templates, template?.id || null);
  const blanks = findBlanks(content);

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (problems.title || problems.content || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), content: content.trim() });
    } catch (err) {
      setError(err.message || 'Could not save the template.');
      setSaving(false);
    }
  };
  const change = (setter) => (e) => {
    onDirty();
    setError(null);
    setter(e.target.value);
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <h2 id="templates-title" className="px-5 pt-4 text-base font-semibold">
        {template ? 'Edit template' : 'New template'}
      </h2>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <div>
          <label htmlFor="template-name" className={labelClass}>
            Name
          </label>
          <input
            id="template-name"
            ref={titleRef}
            value={title}
            maxLength={MAX_TEMPLATE_TITLE_LENGTH}
            onChange={change(setTitle)}
            placeholder="For example: Weekly report"
            autoComplete="off"
            aria-invalid={Boolean(touched && problems.title)}
            className={`mt-1 ${inputClass}`}
          />
          {touched && problems.title && (
            <p role="alert" className={errorClass}>
              {problems.title}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="template-text" className={labelClass}>
            Text
          </label>
          <textarea
            id="template-text"
            rows={8}
            value={content}
            maxLength={MAX_TEMPLATE_CONTENT_LENGTH}
            onChange={change(setContent)}
            placeholder="For example: Write a weekly report about {project} for {reader}."
            aria-describedby="template-text-help"
            aria-invalid={Boolean(touched && problems.content)}
            className={`mt-1 ${inputClass}`}
          />
          {touched && problems.content && (
            <p role="alert" className={errorClass}>
              {problems.content}
            </p>
          )}
          <p id="template-text-help" className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Write a word in braces, like {'{topic}'}, to be asked for it each time you use the
            template.
          </p>
          {blanks.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              Blanks:
              {blanks.map((b) => (
                <span
                  key={b.key}
                  className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
                >
                  {b.label}
                </span>
              ))}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
      <FormButtons
        onBack={onBack}
        backLabel="Cancel"
        submitLabel={saving ? 'Saving…' : 'Save'}
        busy={saving}
      />
    </form>
  );
}

function FormButtons({ onBack, backLabel, submitLabel, busy = false }) {
  return (
    <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
      <button type="button" onClick={onBack} disabled={busy} className={quietButton}>
        {backLabel}
      </button>
      <button type="submit" disabled={busy} className={mainButton}>
        {submitLabel}
      </button>
    </div>
  );
}

function Icon({ children }) {
  return (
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
      {children}
    </svg>
  );
}
