import { PromptTemplate } from '../models/PromptTemplate.js';
import { AppError } from '../utils/AppError.js';

export const MAX_TEMPLATES_PER_USER = 100;

/**
 * Saved prompt templates. Every query is scoped by `user`, so one user can
 * never see or change another user's templates.
 */

function toItem(template) {
  return {
    id: String(template._id),
    title: template.title,
    content: template.content,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

/** Titles are compared without regard to case or surrounding spaces. */
function titleKey(title) {
  return String(title || '').trim().toLowerCase();
}

async function assertTitleFree(userId, title, exceptId = null) {
  const existing = await PromptTemplate.find({ user: userId }).select('title').lean();
  const taken = existing.some(
    (t) => titleKey(t.title) === titleKey(title) && String(t._id) !== String(exceptId),
  );
  if (taken) {
    throw AppError.conflict('You already have a template with this name', {
      code: 'TEMPLATE_TITLE_TAKEN',
    });
  }
  return existing.length;
}

async function getOwnedTemplate(userId, templateId) {
  const template = await PromptTemplate.findOne({ _id: templateId, user: userId });
  if (!template) throw AppError.notFound('Template not found');
  return template;
}

/** The user's own templates, by title. */
export async function listTemplates(userId) {
  const templates = await PromptTemplate.find({ user: userId }).lean();
  return templates
    .map(toItem)
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

export async function createTemplate(userId, { title, content }) {
  const total = await assertTitleFree(userId, title);
  if (total >= MAX_TEMPLATES_PER_USER) {
    throw AppError.badRequest(`You can save up to ${MAX_TEMPLATES_PER_USER} templates.`, {
      code: 'TEMPLATE_LIMIT_REACHED',
    });
  }
  return toItem(await PromptTemplate.create({ user: userId, title, content }));
}

export async function updateTemplate(userId, templateId, { title, content }) {
  const template = await getOwnedTemplate(userId, templateId);
  if (title !== undefined) {
    await assertTitleFree(userId, title, template._id);
    template.title = title;
  }
  if (content !== undefined) template.content = content;
  await template.save();
  return toItem(template);
}

export async function deleteTemplate(userId, templateId) {
  const template = await getOwnedTemplate(userId, templateId);
  await template.deleteOne();
  return { id: String(template._id) };
}

export default { listTemplates, createTemplate, updateTemplate, deleteTemplate };
