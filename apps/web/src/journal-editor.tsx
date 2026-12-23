import Quill, { Delta } from 'quill';
import 'quill/dist/quill.snow.css';
import { useEffect, useRef, type RefObject } from 'react';
import type { DiaryFormat } from './api';

const formats = ['bold', 'italic', 'list'];

export interface JournalContent {
  note: string;
  format?: DiaryFormat;
}

export function JournalEditor({ content, onChange, editorRef, label, disabled }: {
  content: JournalContent;
  onChange: (content: JournalContent) => void;
  editorRef: RefObject<HTMLDivElement | null>;
  label: string;
  disabled: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Quill>(null);
  const onEdit = useRef(onChange);
  useEffect(() => { onEdit.current = onChange; }, [onChange]);

  useEffect(() => {
    const wrapper = host.current;
    if (!wrapper) return;
    const container = wrapper.appendChild(document.createElement('div'));
    const quill = new Quill(container, {
      theme: 'snow', formats, placeholder: 'What did you learn today?',
      modules: { toolbar: [['bold', 'italic', { list: 'bullet' }]] },
    });
    instance.current = quill;
    editorRef.current = quill.root;
    quill.root.setAttribute('role', 'textbox');
    quill.root.setAttribute('aria-multiline', 'true');
    quill.root.dir = 'auto';
    wrapper.querySelector('.ql-toolbar')?.setAttribute('aria-label', 'Entry formatting');
    wrapper.querySelector('.ql-bold')?.setAttribute('aria-label', 'Bold');
    wrapper.querySelector('.ql-italic')?.setAttribute('aria-label', 'Italic');
    wrapper.querySelector('.ql-list')?.setAttribute('aria-label', 'Bullet list');

    const change = () => {
      const ops: DiaryFormat = [];
      for (const { insert, attributes } of quill.getContents().ops) {
        if (typeof insert !== 'string') continue;
        const format: NonNullable<DiaryFormat[number]['attributes']> = {};
        if (attributes?.bold === true) format.bold = true;
        if (attributes?.italic === true) format.italic = true;
        if (attributes?.list === 'ordered') format.list = 'ordered';
        else if (attributes?.list) format.list = 'bullet';
        ops.push(Object.keys(format).length ? { insert, attributes: format } : { insert });
      }
      onEdit.current({
        note: quill.getText().slice(0, -1),
        format: ops.some(({ attributes }) => attributes) ? ops : undefined,
      });
    };
    quill.on('text-change', change);
    return () => {
      quill.off('text-change', change);
      quill.scroll.detach();
      instance.current = null;
      editorRef.current = null;
      wrapper.replaceChildren();
    };
  }, [editorRef]);

  useEffect(() => {
    const quill = instance.current;
    if (!quill) return;
    const value = content.format ? new Delta(content.format) : new Delta().insert(`${content.note}\n`);
    if (quill.getContents().diff(value).ops.length) {
      quill.setContents(value, 'silent');
      quill.history.clear();
    }
  }, [content.note, content.format]);

  useEffect(() => {
    const quill = instance.current;
    if (!quill) return;
    quill.enable(!disabled);
    quill.root.setAttribute('aria-label', label);
    quill.root.setAttribute('aria-disabled', String(disabled));
    host.current?.querySelectorAll('button').forEach((button) => { button.disabled = disabled; });
  }, [disabled, label]);

  return <div className="journal-editor" ref={host} />;
}

export function FormattedEntry({ format }: { format: DiaryFormat }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrapper = host.current;
    if (!wrapper) return;
    const container = wrapper.appendChild(document.createElement('div'));
    const quill = new Quill(container, { readOnly: true, formats, modules: { toolbar: false } });
    quill.root.dir = 'auto';
    quill.setContents(format, 'silent');
    return () => {
      quill.scroll.detach();
      wrapper.replaceChildren();
    };
  }, [format]);
  return <div className="journal-entry-body" ref={host} />;
}
