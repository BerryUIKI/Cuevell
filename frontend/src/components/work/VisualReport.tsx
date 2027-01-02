import type { Critique } from '../../api/agentWorkspace';
import { useUiText } from '../../i18n/useUiText';

export function VisualReport({ report }: { report: Critique }) {
  const ui = useUiText();
  return (
    <dl className="divide-y divide-line rounded-control border border-line bg-panel px-4">
      {(['subject', 'composition', 'style'] as const).map((axis) => {
        const { verdict, evidence } = report[axis];
        return <div key={axis} className="space-y-1 py-3">
          <dt className="flex justify-between gap-2 font-medium">
            {ui(`av_${axis}`)}
            <span className="rounded-full bg-hover px-2 py-1 text-xs">{ui(`av_${verdict}`)}</span>
          </dt>
          <dd className="break-words text-sm text-secondary">{evidence}</dd>
        </div>;
      })}
      {report.suggestion && <div className="space-y-1 py-3">
        <dt className="font-medium">{ui('av_suggestion')}</dt>
        <dd className="break-words">{report.suggestion}</dd>
      </div>}
    </dl>
  );
}
