import { Pencil } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { api, type Lesson } from './api';
import { useData } from './use-data';

type ReadableLesson = Extract<Lesson, { locked: false }>;
type LessonHighlight = { block: string; start: number; end: number; text: string };
type SelectedHighlight = { highlight: LessonHighlight; range: Range };
const draftHighlightName = 'lesson-highlight-draft';

function selectedHighlights(root: HTMLDivElement, range: Range): SelectedHighlight[] {
  if (!root.contains(range.commonAncestorContainer)) return [];
  return Array.from(root.querySelectorAll<HTMLElement>('[data-highlight-block]')).flatMap((block) => {
    if (!range.intersectsNode(block)) return [];
    const source = block.textContent ?? '';
    const prefix = document.createRange();
    prefix.selectNodeContents(block);
    const clipped = prefix.cloneRange();
    let start = 0;
    let end = source.length;
    if (block.contains(range.startContainer)) {
      prefix.setEnd(range.startContainer, range.startOffset);
      start = prefix.toString().length;
      clipped.setStart(range.startContainer, range.startOffset);
    }
    if (block.contains(range.endContainer)) {
      prefix.setEnd(range.endContainer, range.endOffset);
      end = prefix.toString().length;
      clipped.setEnd(range.endContainer, range.endOffset);
    }
    const text = source.slice(start, end);
    return text.trim() ? [{ highlight: { block: block.dataset.highlightBlock!, start, end, text }, range: clipped }] : [];
  });
}

function HighlightedText({ block, text, highlights }: { block: string; text: string; highlights: LessonHighlight[] }) {
  const matching = highlights.filter(({ start, end, text: selected }) => text.slice(start, end) === selected)
    .sort((a, b) => a.start - b.start);
  const ranges: { start: number; end: number }[] = [];
  for (const { start, end } of matching) {
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }

  return <span data-highlight-block={block}>
    {ranges.map(({ start, end }, index) => <Fragment key={start}>
      {text.slice(ranges[index - 1]?.end ?? 0, start)}
      <mark className="lesson-highlight">{text.slice(start, end)}</mark>
    </Fragment>)}
    {text.slice(ranges.at(-1)?.end ?? 0)}
  </span>;
}

function LessonText({ lesson, highlights }: { lesson: ReadableLesson; highlights: LessonHighlight[] }) {
  const byBlock = new Map<string, LessonHighlight[]>();
  for (const highlight of highlights) {
    const blockHighlights = byBlock.get(highlight.block);
    if (blockHighlights) blockHighlights.push(highlight);
    else byBlock.set(highlight.block, [highlight]);
  }
  const inline = (block: string, text: string) =>
    <HighlightedText block={block} text={text} highlights={byBlock.get(block) ?? []} />;

  return <>
    <h2>Overview</h2><p>{inline('explanation', lesson.explanation)}</p>
    {lesson.guide ? <>
      {lesson.guide.sections.map(({ heading, explanation, points }, sectionIndex) => {
        const section = `guide.sections.${sectionIndex}`;
        return <section className="lesson-guide-section" key={heading}>
          <h2>{inline(`${section}.heading`, heading)}</h2>
          <p>{inline(`${section}.explanation`, explanation)}</p>
          <ul className="lesson-points">{points.map(({ label, detail }, pointIndex) => <li key={label}>
            <strong>{inline(`${section}.points.${pointIndex}.label`, label)}</strong>
            <p>{inline(`${section}.points.${pointIndex}.detail`, detail)}</p>
          </li>)}</ul>
        </section>;
      })}
      <h2>Worked example</h2>
      <ol className="lesson-steps">{lesson.guide.exampleSteps.map((step, index) =>
        <li key={index}>{inline(`guide.exampleSteps.${index}`, step)}</li>)}</ol>
      <h2>Practice</h2>
      <ol className="lesson-steps">{lesson.guide.practiceSteps.map((step, index) =>
        <li key={index}>{inline(`guide.practiceSteps.${index}`, step)}</li>)}</ol>
      <p className="lesson-check"><strong>Check your work</strong>{inline('guide.check', lesson.guide.check)}</p>
    </> : <>
      <h2>Worked example</h2><pre><code>{inline('example', lesson.example)}</code></pre>
      <h2>Practice</h2><p>{inline('practice', lesson.practice)}</p>
    </>}
  </>;
}

function AnnotatedLesson({ lesson, path }: { lesson: ReadableLesson; path: string }) {
  const saved = useData<LessonHighlight[]>(path);
  const content = useRef<HTMLDivElement>(null);
  const previousSelections = useRef<SelectedHighlight[]>([]);
  const activeSelection = useRef<{ anchor: Node | null; offset: number; pieces: SelectedHighlight[] } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [pending, setPending] = useState<LessonHighlight[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!selecting) return;
    function capture() {
      const selection = window.getSelection();
      const pieces = content.current && selection && !selection.isCollapsed && selection.rangeCount
        ? selectedHighlights(content.current, selection.getRangeAt(0)) : [];
      const previous = activeSelection.current;
      // A drag can emit many updates with the same anchor. Keep its latest range until a new selection starts.
      if (previous && (!pieces.length || previous.anchor !== selection?.anchorNode || previous.offset !== selection?.anchorOffset)) {
        previousSelections.current.push(...previous.pieces);
      }
      activeSelection.current = pieces.length && selection
        ? { anchor: selection.anchorNode, offset: selection.anchorOffset, pieces } : null;
      const drafts = new Map([...previousSelections.current, ...pieces].map((item) => [
        JSON.stringify(item.highlight), item,
      ]));
      setPending([...drafts.values()].map(({ highlight }) => highlight));
      // Paint the drafts without changing the text nodes used by the browser's native selection.
      if (typeof Highlight === 'function') {
        CSS.highlights?.set(draftHighlightName, new Highlight(...[...drafts.values()].map(({ range }) => range)));
      }
    }
    document.addEventListener('selectionchange', capture);
    capture();
    return () => {
      document.removeEventListener('selectionchange', capture);
      CSS.highlights?.delete(draftHighlightName);
    };
  }, [selecting]);

  function endSelection() {
    setSelecting(false);
    setPending([]);
    previousSelections.current = [];
    activeSelection.current = null;
    const selection = window.getSelection();
    if (selection?.anchorNode && content.current?.contains(selection.anchorNode)) selection.removeAllRanges();
  }

  async function saveHighlight() {
    setSaving(true);
    setError('');
    try {
      saved.update(await api<LessonHighlight[]>(path, { method: 'POST', body: { highlights: pending } }));
      endSelection();
      setStatus('Highlights saved.');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <>
    <div className="lesson-highlight-tools">
      <button className="button secondary" aria-pressed={selecting} disabled={!saved.data || saving} onClick={() => {
        setError('');
        setStatus('');
        if (selecting) endSelection();
        else setSelecting(true);
      }}>
        <Pencil size={16} aria-hidden="true" /> Highlight
      </button>
      {selecting && <>
        <button className="button primary" disabled={!pending.length || saving} onClick={saveHighlight}>
          {saving ? 'Saving…' : 'Save highlights'}
        </button>
        <button className="button secondary" disabled={saving} onClick={() => { endSelection(); setError(''); }}>Cancel</button>
        <p className="highlight-instruction">Select words or sentences, then save them together.</p>
      </>}
      {status && <p className="highlight-instruction" role="status">{status}</p>}
      {error && <p className="error highlight-instruction" role="alert">{error}</p>}
      {saved.error && <p className="highlight-instruction" role="status">Couldn’t load highlights.{' '}
        <button className="text-link" onClick={saved.retry}>Retry</button>
      </p>}
    </div>
    <div className="lesson-content" ref={content}><LessonText lesson={lesson} highlights={saved.data ?? []} /></div>
  </>;
}

export default function LessonHighlights({ lesson, path }: { lesson: ReadableLesson; path?: string }) {
  return path ? <AnnotatedLesson key={path} lesson={lesson} path={path} />
    : <div className="lesson-content"><LessonText lesson={lesson} highlights={[]} /></div>;
}
