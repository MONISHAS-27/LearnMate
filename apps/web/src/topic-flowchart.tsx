import { BookOpen, Check, Lock } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CourseTopic, Detail } from './api';

const cardWidth = 196;
const cardHeight = 72;
const columnGap = 48;
const rowGap = 16;
const padding = 20;

function layoutTopics(topics: CourseTopic[]) {
  const children = new Map<string | null, CourseTopic[]>();
  for (const topic of topics) {
    const siblings = children.get(topic.parentId) ?? [];
    siblings.push(topic);
    children.set(topic.parentId, siblings);
  }

  let rows = 0;
  let columns = 0;
  const positions = new Map<string, { x: number; y: number }>();
  function place(topic: CourseTopic, depth: number) {
    columns = Math.max(columns, depth + 1);
    const childrenY = children.get(topic.id)?.map((child) => place(child, depth + 1));
    const y: number = childrenY?.length
      ? (childrenY[0] + childrenY[childrenY.length - 1]) / 2
      : padding + rows++ * (cardHeight + rowGap) + cardHeight / 2;
    positions.set(topic.id, { x: padding + depth * (cardWidth + columnGap), y });
    return y;
  }
  const roots = children.get(null) ?? [];
  for (const root of roots) place(root, 1);
  return {
    positions,
    coursePosition: { x: padding, y: positions.get(roots[0].id)!.y },
    width: 2 * padding + columns * cardWidth + (columns - 1) * columnGap,
    height: 2 * padding + rows * cardHeight + (rows - 1) * rowGap,
  };
}

export default function TopicFlowchart({ classroom, topics }: { classroom: Detail; topics: CourseTopic[] }) {
  const { positions, coursePosition, width, height } = layoutTopics(topics);
  const topicTitles = new Map(topics.map(({ id, title }) => [id, title]));
  const readable = new Set(classroom.lessons.filter(({ locked }) => !locked).map(({ id }) => id));
  const completed = new Set(classroom.completedIds);

  return <section className="panel topic-roadmap" aria-labelledby="topic-flowchart-title">
    <div className="section-heading">
      <div><h2 id="topic-flowchart-title">Topic flowchart</h2><p>{topics.length} topics · Follow each branch to see its subtopics.</p></div>
      <div className="topic-legend" aria-label="Lesson status">
        <span><BookOpen size={14} /> Available</span>
        <span><Check size={14} /> Completed</span>
        <span><Lock size={14} /> Locked</span>
      </div>
    </div>
    <div className="topic-viewport" tabIndex={0} role="region" aria-label="Scrollable topic flowchart">
      <div className="topic-canvas" style={{ width, height }}>
        <svg className="topic-connectors" width={width} height={height} aria-hidden="true">
          {topics.map(({ id, parentId }) => {
            const parent = parentId ? positions.get(parentId)! : coursePosition;
            const child = positions.get(id)!;
            const start = parent.x + cardWidth;
            const middle = start + columnGap / 2;
            const end = child.x - 5;
            return <g key={id}>
              <path d={`M ${start} ${parent.y} C ${middle} ${parent.y}, ${middle} ${child.y}, ${end} ${child.y}`} />
              <polygon points={`${end - 3},${child.y - 4} ${child.x},${child.y} ${end - 3},${child.y + 4}`} />
            </g>;
          })}
        </svg>
        <div className="topic-position" style={{
          left: coursePosition.x, top: coursePosition.y - cardHeight / 2, width: cardWidth, height: cardHeight,
        }}>
          <h3 className="topic-course">{classroom.subject.title}</h3>
        </div>
        <ol className="topic-list">
          {topics.map(({ id, title, parentId }) => {
            const { x, y } = positions.get(id)!;
            const done = completed.has(id);
            const available = readable.has(id);
            const Icon = done ? Check : available ? BookOpen : Lock;
            const label = <>
              <span>{title}<span className="sr-only">
                {parentId && `, subtopic of ${topicTitles.get(parentId)}`}, {done ? 'Completed' : available ? 'Available' : 'Locked'}
              </span></span>
              <Icon size={15} aria-hidden="true" />
            </>;
            return <li key={id} className="topic-position" style={{ left: x, top: y - cardHeight / 2, width: cardWidth, height: cardHeight }}>
              {available ? <Link className={`topic-node${done ? ' topic-done' : ' topic-current'}`} to={`lessons/${id}`}>{label}</Link>
                : <span className="topic-node">{label}</span>}
            </li>;
          })}
        </ol>
      </div>
    </div>
  </section>;
}
