import { useState, useSyncExternalStore } from "react";
import type { Proof } from "../../shared/proofs";
import type { Group } from "../../shared/types";
import { proofs, useBoard } from "../app/context";
import { ago } from "../app/format";
import { DropZone, LevelInput, useUpload } from "./upload";

export const useProofs = (group: Group) => {
  const { playerId } = useBoard();
  return useSyncExternalStore(proofs.subscribe, () => proofs.forGroup(playerId, group.id));
};

/** A whole upload in one block: drop zone, task picker and Save. */
export function AddForm({ group, only, onDone }: { group: Group; only?: string; onDone: () => void }) {
  const boxes = group.children.filter((t) => t.type === "checkbox");
  // A lone checkbox has no picker below: "Add proof" already said which task.
  const lone = group.children.length === 1 ? boxes[0]?.id : undefined;
  const upload = useUpload(group, only ?? lone);
  const { picked, claims, busy } = upload;

  return (
    <div className="proof-form">
      <DropZone upload={upload} title={group.title} />
      {(group.children.length > 1 || boxes.length === 0) && (
        <fieldset disabled={busy}>
          <legend>
            Tasks shown ({claims.length} of {group.children.length})
          </legend>
          {boxes.length > 1 && (
            <div className="row">
              <button type="button" onClick={() => upload.pick(boxes.map((t) => t.id))}>
                All
              </button>
              <button type="button" onClick={() => upload.pick([])}>
                None
              </button>
            </div>
          )}
          {group.children.map((task) => (
            <label key={task.id} className="toggle">
              {task.type === "checkbox" && (
                <input type="checkbox" checked={picked.has(task.id)} onChange={() => upload.toggle(task.id)} />
              )}
              {task.text}
              <LevelInput task={task} upload={upload} />
            </label>
          ))}
        </fieldset>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!upload.ready}
          onClick={() => void upload.save().then((saved) => saved && onDone())}
        >
          {busy ? "Uploading…" : claims.length ? "Save proof" : "Pick a task first"}
        </button>
        <button type="button" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      {upload.message && <p role="alert">{upload.message}</p>}
    </div>
  );
}

/** The screenshots of one heading, removable on your own list. */
export function ProofList({ group }: { group: Group }) {
  const { store, playerId, readOnly } = useBoard();
  const list = useProofs(group);
  const [message, setMessage] = useState("");

  const remove = async (proof: Proof) => {
    if (!window.confirm("Remove this screenshot? Anything only it shows becomes incomplete.")) return;
    const outcome = await proofs.remove(playerId!, proof.id);
    if ("error" in outcome) return setMessage(outcome.error);
    store.confirm(outcome.values);
    setMessage("");
  };

  const covers = (proof: Proof) =>
    group.children.filter((t) => proof.taskIds.includes(t.id)).map((t) => t.text);

  return (
    <>
      {list.length > 0 && (
        <ul className="thumbs">
          {list.map((proof, i) => (
            <li key={proof.id}>
              <a href={`/api/proofs/${proof.id}`} target="_blank" rel="noreferrer" title={covers(proof).join("\n")}>
                <img src={`/api/proofs/${proof.id}`} alt={`Proof ${i + 1} for ${group.title}`} loading="lazy" />
              </a>
              <small>
                {group.children.length > 1 &&
                  `Covers ${covers(proof).length} of ${group.children.length} tasks · `}
                added {ago(proof.createdAt)}
              </small>
              {!readOnly && (
                <button type="button" className="ghost" onClick={() => void remove(proof)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {message && <p role="alert">{message}</p>}
    </>
  );
}

/** Screenshots plus a button that opens the upload form, for expandable groups. */
export function Proofs({ group }: { group: Group }) {
  const { readOnly } = useBoard();
  const count = useProofs(group).length;
  const [adding, setAdding] = useState(false);

  if (readOnly && !count) return null;

  return (
    <div className="proofs">
      <ProofList group={group} />
      {!readOnly &&
        (adding ? (
          <AddForm group={group} onDone={() => setAdding(false)} />
        ) : (
          <button type="button" onClick={() => setAdding(true)}>
            Add proof
          </button>
        ))}
    </div>
  );
}
