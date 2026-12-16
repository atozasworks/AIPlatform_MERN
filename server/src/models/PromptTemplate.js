import mongoose from 'mongoose';

const { Schema, model } = mongoose;

/**
 * A prompt a user saved to use again. `content` may hold blanks written as
 * `{topic}`; the client asks for them when the template is used, so the server
 * stores the text exactly as it was written.
 *
 * The ready-made templates everyone sees are part of the client, not stored here.
 */
const promptTemplateSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    content: { type: String, required: true, maxlength: 4000 },
  },
  { timestamps: true },
);

promptTemplateSchema.set('toJSON', { virtuals: true, versionKey: false });

export const PromptTemplate = model('PromptTemplate', promptTemplateSchema);
export default PromptTemplate;
