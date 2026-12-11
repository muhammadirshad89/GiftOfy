// The editor's feature set. Kept apart from the React component so tests can run the REAL configuration headlessly.
// Every node/mark here must also be handled by the allow-list renderer (src/blog/render.js); anything not listed
// there is dropped on output, so adding a feature here without teaching the renderer would silently lose it.
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import { safeUrl } from './html.js';

/** Image block with a caption (rendered as <figure>/<figcaption>) and intrinsic size (prevents layout shift). */
export const BlogImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), caption: { default: null }, width: { default: null }, height: { default: null } };
  },
});

export function blogExtensions({ placeholder = 'Write your article…' } = {}) {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, strike: false, code: false, codeBlock: false, horizontalRule: false }),
    Link.configure({ openOnClick: false, autolink: false, linkOnPaste: true, validate: (href) => safeUrl(href) !== '' }),
    BlogImage.configure({ inline: false, allowBase64: false }),
    Table.configure({ resizable: false }), TableRow, TableHeader, TableCell,
    Placeholder.configure({ placeholder }),
  ];
}
