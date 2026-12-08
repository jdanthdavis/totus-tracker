import { memo, useId } from "react";
import { earnedHours, isComplete, MAX_NUMBER } from "../../shared/rules";
import type { Task } from "../../shared/types";
import { useBoard, useStore } from "../app/context";
import { number } from "../app/format";

interface Props {
  task: Task;
  /** Replaces the row text, for views that need more context. */
  context?: string;
  proofUrl?: string | null;
}

function Hours({ task }: { task: Task }) {
  const earned = useStore((store) => earnedHours(task, store.getValue(task)));
  return (
    <span className="hours">
      {task.type === "dropdown" ? `${number(earned)} / ${number(task.hours)} h` : `${number(task.hours)} h`}
    </span>
  );
}

export const TaskRow = memo(function TaskRow({ task, context, proofUrl }: Props) {
  const id = useId();
  const { store, readOnly } = useBoard();
  const value = useStore((s) => s.getValue(task));
  const done = isComplete(task, value);

  return (
    <li className={`task${done ? " done" : ""}`}>
      {task.type === "checkbox" && (
        <input
          id={id}
          type="checkbox"
          disabled={readOnly}
          checked={value === true}
          onChange={(e) => store.set(task, e.target.checked)}
        />
      )}
      <label htmlFor={id}>
        {task.text}
        {context && <small>{context}</small>}
      </label>
      {task.type === "number" && (
        <span className="field">
          <input
            id={id}
            type="number"
            disabled={readOnly}
            inputMode="numeric"
            min={0}
            max={MAX_NUMBER}
            step={1}
            value={value === 0 ? "" : String(value)}
            placeholder="0"
            onChange={(e) => store.set(task, e.target.value === "" ? 0 : Number(e.target.value))}
          />
          <span>/ {task.target}</span>
        </span>
      )}
      {task.type === "dropdown" && (
        <select id={id} disabled={readOnly} value={String(value)} onChange={(e) => store.set(task, e.target.value)}>
          {task.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      )}
      <Hours task={task} />
      {proofUrl && <ProofLink url={proofUrl} />}
    </li>
  );
});

export function ProofLink({ url }: { url: string }) {
  return (
    <a className="proof" href={url} target="_blank" rel="noreferrer">
      Example proof
    </a>
  );
}
