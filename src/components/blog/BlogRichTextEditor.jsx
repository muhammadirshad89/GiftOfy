import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { blogExtensions } from '../../blog/editorExtensions.js';
import { safeUrl } from '../../blog/html.js';

function Btn({ label, active, onClick, disabled, children }) {
  return (
    <button type="button" className={`be-btn${active ? ' on' : ''}`} aria-label={label} title={label} aria-pressed={active ?? undefined} disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} onClick={onClick}>{children}</button>
  );
}

/**
 * Rich-text editor (TipTap). Loaded lazily by the admin editor page only, so none of this ships to public pages.
 * value/onChange speak the editor's JSON document, the same format stored in the database and rendered by render.js.
 */
export default function BlogRichTextEditor({ value, onChange, onUploadImage, disabled = false }) {
  const fileRef = useRef(null);
  const lastEmitted = useRef(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [, force] = useState(0);

  const editor = useEditor({
    extensions: blogExtensions(),
    content: value,
    editable: !disabled,
    editorProps: { attributes: { class: 'be-content bp-body', 'aria-label': 'Article content', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: ed }) => { const json = ed.getJSON(); lastEmitted.current = JSON.stringify(json); onChange(json); },
    onSelectionUpdate: () => force((n) => n + 1),
    onTransaction: () => force((n) => n + 1),
  });

  // Accept content changes that come from outside (loading a post, or the H1 -> H2 normalisation after saving).
  useEffect(() => {
    if (!editor || value == null) return;
    const incoming = JSON.stringify(value);
    if (incoming !== lastEmitted.current && incoming !== JSON.stringify(editor.getJSON())) editor.commands.setContent(value, false);
  }, [value, editor]);

  useEffect(() => { editor?.setEditable(!disabled); }, [disabled, editor]);
  if (!editor) return <p role="status">Loading editor…</p>;

  const c = () => editor.chain().focus();
  const inTable = editor.isActive('table');
  const imgSelected = editor.isActive('image');

  const setLink = () => {
    const prev = editor.getAttributes('link').href || '';
    const raw = window.prompt('Link address (https://…, mailto:… or /page)', prev);
    if (raw === null) return;
    if (raw.trim() === '') { c().extendMarkRange('link').unsetLink().run(); return; }
    const href = safeUrl(raw);
    if (!href) { setNote('That link isn’t allowed. Use https://, http://, mailto: or a /path.'); return; }
    setNote('');
    c().extendMarkRange('link').setLink({ href }).run();
  };

  const pickImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setNote('');
    try {
      const { url, width, height } = await onUploadImage(file);
      c().setImage({ src: url, alt: '', caption: null, width, height }).run();
    } catch (err) { setNote(err.userMessage || 'The image could not be added.'); } finally { setBusy(false); }
  };
  const img = imgSelected ? editor.getAttributes('image') : null;

  return (
    <div className="be">
      <div className="be-bar" role="toolbar" aria-label="Formatting">
        <Btn label="Undo" onClick={() => c().undo().run()} disabled={!editor.can().undo()}>↶</Btn>
        <Btn label="Redo" onClick={() => c().redo().run()} disabled={!editor.can().redo()}>↷</Btn>
        <span className="be-sep" aria-hidden="true" />
        <Btn label="Heading 1" active={editor.isActive('heading', { level: 1 })} onClick={() => c().toggleHeading({ level: 1 }).run()}>H1</Btn>
        <Btn label="Heading 2" active={editor.isActive('heading', { level: 2 })} onClick={() => c().toggleHeading({ level: 2 }).run()}>H2</Btn>
        <Btn label="Heading 3" active={editor.isActive('heading', { level: 3 })} onClick={() => c().toggleHeading({ level: 3 }).run()}>H3</Btn>
        <Btn label="Paragraph" active={editor.isActive('paragraph')} onClick={() => c().setParagraph().run()}>¶</Btn>
        <span className="be-sep" aria-hidden="true" />
        <Btn label="Bold" active={editor.isActive('bold')} onClick={() => c().toggleBold().run()}><b>B</b></Btn>
        <Btn label="Italic" active={editor.isActive('italic')} onClick={() => c().toggleItalic().run()}><i>I</i></Btn>
        <Btn label="Link" active={editor.isActive('link')} onClick={setLink}>🔗</Btn>
        <span className="be-sep" aria-hidden="true" />
        <Btn label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => c().toggleBulletList().run()}>• List</Btn>
        <Btn label="Numbered list" active={editor.isActive('orderedList')} onClick={() => c().toggleOrderedList().run()}>1. List</Btn>
        <Btn label="Quote" active={editor.isActive('blockquote')} onClick={() => c().toggleBlockquote().run()}>❝</Btn>
        <span className="be-sep" aria-hidden="true" />
        <Btn label="Insert image" disabled={busy || disabled} onClick={() => fileRef.current?.click()}>{busy ? '…' : '🖼 Image'}</Btn>
        <Btn label="Insert table" onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>▦ Table</Btn>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pickImage} aria-label="Choose an image to insert" />
      </div>
      {inTable && (
        <div className="be-bar be-sub" role="toolbar" aria-label="Table">
          <Btn label="Add row below" onClick={() => c().addRowAfter().run()}>+ Row</Btn>
          <Btn label="Delete row" onClick={() => c().deleteRow().run()}>− Row</Btn>
          <Btn label="Add column right" onClick={() => c().addColumnAfter().run()}>+ Column</Btn>
          <Btn label="Delete column" onClick={() => c().deleteColumn().run()}>− Column</Btn>
          <Btn label="Toggle header row" onClick={() => c().toggleHeaderRow().run()}>Header row</Btn>
          <Btn label="Delete table" onClick={() => c().deleteTable().run()}>Delete table</Btn>
        </div>
      )}
      {img && (
        <div className="be-bar be-sub be-img" role="group" aria-label="Image details">
          <label>Alt text<input type="text" value={img.alt || ''} maxLength={200} onChange={(e) => c().updateAttributes('image', { alt: e.target.value }).run()} placeholder="Describe the image" /></label>
          <label>Caption<input type="text" value={img.caption || ''} maxLength={200} onChange={(e) => c().updateAttributes('image', { caption: e.target.value || null }).run()} placeholder="Optional caption shown under the image" /></label>
        </div>
      )}
      {note && <p className="err" role="alert">{note}</p>}
      <EditorContent editor={editor} />
    </div>
  );
}
