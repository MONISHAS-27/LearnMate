import { useEffect, useRef } from 'react';
import { init, use } from 'echarts/core';
import { GraphChart, type GraphSeriesOption } from 'echarts/charts';
import { GraphicComponent, GridComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { Detail } from './api';

use([GraphChart, GraphicComponent, GridComponent, SVGRenderer]);

const rowHeight = 80;
const nodeHeight = 56;
const chartPadding = 47;
const nodeShape = 'path://M10 0H370Q380 0 380 10V46Q380 56 370 56H10Q0 56 0 46V10Q0 0 10 0Z';
const colors = {
  Completed: { color: '#e2f2e7', borderColor: '#5a9377' },
  'Up next': { color: '#fff2d7', borderColor: '#bd842e' },
  Locked: { color: '#f0f3f1', borderColor: '#c9d7ce' },
};

export default function CourseFlowchart({ classroom, openLesson }: {
  classroom: Detail; openLesson: (lessonId: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const { lessons, completedIds, dailyMinutes, quizLocked, isComplete, archived } = classroom;
  const height = lessons.length * rowHeight + chartPadding * 2;

  useEffect(() => {
    const host = element.current;
    if (!host) return;
    const chart = init(host, undefined, { renderer: 'svg' });
    const render = () => {
      const width = host.clientWidth;
      if (!width) return;
      const nodeWidth = Math.min(380, width - 16);
      const nodes = lessons.map(({ id, title, locked }, index) => {
        const state = completedIds.includes(id) ? 'Completed' : locked ? 'Locked' : 'Up next';
        return {
          id, name: title, value: [0.5, index], cursor: locked ? 'default' : 'pointer',
          itemStyle: colors[state],
          label: { formatter: 'Day ' + (index + 1) + ' · ' + dailyMinutes + ' min · ' + state + '\n' + title },
        };
      });
      const assessment = isComplete ? 'Completed' : quizLocked ? 'Locked' : 'Up next';
      nodes.push({
        id: 'quiz', name: 'Course quiz', value: [0.5, lessons.length], cursor: quizLocked || archived ? 'default' : 'pointer',
        itemStyle: colors[assessment],
        label: { formatter: 'Assessment · ' + assessment + '\n' + (classroom.modules ? 'Final quiz' : 'Course quiz') },
      });
      const series: GraphSeriesOption = {
        type: 'graph', layout: 'none', coordinateSystem: 'cartesian2d', animation: false,
        symbol: nodeShape, symbolSize: [nodeWidth, nodeHeight], data: nodes,
        itemStyle: { borderWidth: 1 },
        label: { show: true, position: 'inside', color: '#243a31', fontSize: 13, lineHeight: 18, width: nodeWidth - 14, overflow: 'truncate' },
      };
      const arrowLength = rowHeight - nodeHeight - 6;
      chart.resize({ width, height });
      chart.setOption({
        grid: { left: 0, right: 0, top: chartPadding, bottom: chartPadding },
        xAxis: { type: 'value', min: 0, max: 1, show: false },
        yAxis: { type: 'value', min: 0, max: lessons.length, inverse: true, show: false },
        graphic: lessons.map((_, index) => ({
          type: 'group', x: width / 2, y: chartPadding + index * rowHeight + nodeHeight / 2 + 3, silent: true,
          children: [
            { type: 'line', shape: { x1: 0, y1: 0, x2: 0, y2: arrowLength - 4 }, style: { stroke: '#50816c', lineWidth: 1.5 } },
            { type: 'polygon', shape: { points: [[-4, arrowLength - 5], [4, arrowLength - 5], [0, arrowLength]] },
              style: { fill: '#50816c' } },
          ],
        })),
        series,
      });
    };
    chart.on('click', (event) => {
      if (event.dataType !== 'node') return;
      const id = (event.data as { id?: string }).id;
      if (id === 'quiz' ? !quizLocked && !archived : lessons.some((lesson) => lesson.id === id && !lesson.locked)) {
        if (id) openLesson(id);
      }
    });
    const observer = new ResizeObserver(render);
    observer.observe(host);
    render();
    return () => { observer.disconnect(); chart.dispose(); };
  }, [lessons, completedIds, dailyMinutes, quizLocked, isComplete, archived, height, openLesson, classroom.modules]);

  return <section className="panel planner" aria-labelledby="course-flowchart-title">
    <div className="section-heading">
      <div>
        <h2 id="course-flowchart-title">Complete study plan</h2>
        <p>{lessons.length} daily sessions · {dailyMinutes} minutes each · {lessons.length * dailyMinutes} minutes total</p>
      </div>
    </div>
    <div ref={element} style={{ height }} className="course-flowchart" aria-hidden="true" />
  </section>;
}
