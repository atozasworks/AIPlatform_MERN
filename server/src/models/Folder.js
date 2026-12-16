import mongoose from 'mongoose';

const { Schema, model } = mongoose;

/**
 * A user's folder for grouping chats in the sidebar.
 *
 * A chat points at its folder by id (`Conversation.folder`), so renaming a
 * folder is one write and never touches the chats inside it.
 */
const folderSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
  },
  { timestamps: true },
);

folderSchema.index({ user: 1, name: 1 });

folderSchema.set('toJSON', { virtuals: true, versionKey: false });

export const Folder = model('Folder', folderSchema);
export default Folder;
