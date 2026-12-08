import { memo, useId, type ReactNode } from "react";
import { earnedHours, isComplete, rank } from "../../shared/rules";
import type { Task, Value } from "../../shared/types";
import { useBoard, useStore } from "../app/context";
import { number } from "../app/format";

interface Props {
  task: Task;
  /** Replaces the row text, for views that need more context. */
  context?: string;
  proofUrl?: string | null;
  /** Extra controls at the end of the row. */
  children?: ReactNode;
}

function Hours({ task }: { task: Task }) {
  const earned = useStore((store) => earnedHours(task, store.getValue(task)));
  return (
    <span className="hours">
      {task.type === "dropdown" ? `${number(earned)} / ${number(task.hours)} h` : `${number(task.hours)} h`}
    </span>
  );
}

export const TaskRow = memo(function TaskRow({ task, context, proofUrl, children }: Props) {
  const id = useId();
  const { store, readOnly } = useBoard();
  const value = useStore((s) => s.getValue(task));
  const done = isComplete(task, value);
  // Rows only take progress away; adding it is done by uploading proof.
  const locked = readOnly || rank(task, value) <= 0;
  const hint = !readOnly && !done ? "Add a screenshot under its heading to complete this" : undefined;
  const lower = (next: Value) => {
    if (window.confirm("Take this back? Completing it again needs a new screenshot.")) {
      store.set(task, next);
    }
  };
  const lowerNumber = (input: HTMLInputElement) => {
    const next = Number(input.value || 0);
    if (Number.isInteger(next) && next >= 0 && next < (value as number)) lower(next);
    // Shows the stored count again if the change was refused.
    input.value = String(store.getValue(task));
  };

  return (
    <li className={`task${done ? " done" : ""}`}>
      {task.type === "checkbox" && (
        <input
          id={id}
          type="checkbox"
          disabled={locked}
          title={hint}
          checked={value === true}
          onChange={() => lower(false)}
        />
      )}
      <label htmlFor={id}>
        {task.text}
        {context && <small>{context}</small>}
      </label>
      {task.type === "number" && (
        <span className="field">
          <input
            key={String(value)}
            id={id}
            type="number"
            disabled={locked}
            title={hint}
            inputMode="numeric"
            min={0}
            step={1}
            defaultValue={String(value)}
            onBlur={(e) => lowerNumber(e.target)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span>/ {task.target}</span>
        </span>
      )}
      {task.type === "dropdown" && (
        <select id={id} disabled={locked} title={hint} value={String(value)} onChange={(e) => lower(e.target.value)}>
          {task.options.map((option, i) => (
            <option key={option} disabled={i > rank(task, value)}>
              {option}
            </option>
          ))}
        </select>
      )}
      <Hours task={task} />
      {proofUrl && <ProofLink url={proofUrl} />}
      {children}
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
