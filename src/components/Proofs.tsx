import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import type { Proof } from "../../shared/proofs";
import type { Group } from "../../shared/types";
import { proofs, useBoard } from "../app/context";
import { shrink } from "../app/proofs";

const images = (list: FileList | undefined | null) =>
  [...(list ?? [])].filter((f) => f.type.startsWith("image/"));

/** Open forms, newest last, so a pasted screenshot lands in only one. */
const pasteTargets: ((files: File[]) => void)[] = [];

function AddForm({ group, playerId, onDone }: { group: Group; playerId: number; onDone: () => void }) {
  const { store } = useBoard();
  const [files, setFiles] = useState<File[]>([]);
  const [picked, setPicked] = useState(() => new Set(group.children.map((t) => t.id)));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const add = useRef((more: File[]) => setFiles((now) => [...now, ...more])).current;

  useEffect(() => {
    pasteTargets.push(add);
    const paste = (event: ClipboardEvent) => {
      const found = images(event.clipboardData?.files);
      if (!found.length || pasteTargets.at(-1) !== add) return;
      event.preventDefault();
      add(found);
    };
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("paste", paste);
      pasteTargets.splice(pasteTargets.indexOf(add), 1);
    };
  }, [add]);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    add(images(event.dataTransfer.files));
  };

  const save = async () => {
    setBusy(true);
    setMessage("");
    const taskIds = group.children.filter((t) => picked.has(t.id)).map((t) => t.id);
    let left = files;
    while (left.length) {
      let error: string | null;
      try {
        error = await proofs.upload(playerId, group.id, taskIds, await shrink(left[0]));
      } catch {
        error = `Could not read ${left[0].name} as an image`;
      }
      if (error) {
        // Keep what has not been sent, so Save can be tried again.
        setFiles(left);
        setMessage(error);
        setBusy(false);
        return;
      }
      left = left.slice(1);
    }
    // XP levels and the collection log count are still entered by hand.
    for (const task of group.children) {
      if (picked.has(task.id) && task.type === "checkbox") store.set(task, true);
    }
    onDone();
  };

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <div className="proof-form" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <p className="note">Choose, paste (Ctrl+V) or drop screenshots here.</p>
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        aria-label={`Screenshots for ${group.title}`}
        onChange={(e) => {
          add(images(e.target.files));
          e.target.value = "";
        }}
      />
      {files.length > 0 && (
        <ul className="chosen">
          {files.map((file, i) => (
            <li key={i}>
              {file.name}
              <button type="button" disabled={busy} onClick={() => setFiles(files.filter((_, n) => n !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {group.children.length > 1 && (
        <fieldset disabled={busy}>
          <legend>
            Tasks shown ({picked.size} of {group.children.length})
          </legend>
          <div className="row">
            <button type="button" onClick={() => setPicked(new Set(group.children.map((t) => t.id)))}>
              All
            </button>
            <button type="button" onClick={() => setPicked(new Set())}>
              None
            </button>
          </div>
          {group.children.map((task) => (
            <label key={task.id} className="toggle">
              <input type="checkbox" checked={picked.has(task.id)} onChange={() => toggle(task.id)} />
              {task.text}
            </label>
          ))}
        </fieldset>
      )}
      <div className="row">
        <button type="button" disabled={busy || !files.length || !picked.size} onClick={() => void save()}>
          {busy ? "Uploading…" : "Save proof"}
        </button>
        <button type="button" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      {message && <p role="alert">{message}</p>}
    </div>
  );
}

export function Proofs({ group }: { group: Group }) {
  const { playerId, readOnly } = useBoard();
  const list = useSyncExternalStore(proofs.subscribe, () => proofs.forGroup(playerId, group.id));
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");

  const remove = async (proof: Proof) => {
    if (!window.confirm("Remove this screenshot?")) return;
    setMessage((await proofs.remove(playerId!, proof.id)) ?? "");
  };

  const covers = (proof: Proof) =>
    group.children.filter((t) => proof.taskIds.includes(t.id)).map((t) => t.text);

  if (readOnly && !list.length) return null;

  return (
    <div className="proofs">
      {list.length > 0 && (
        <ul className="thumbs">
          {list.map((proof, i) => (
            <li key={proof.id}>
              <a href={`/api/proofs/${proof.id}`} target="_blank" rel="noreferrer" title={covers(proof).join("\n")}>
                <img src={`/api/proofs/${proof.id}`} alt={`Proof ${i + 1} for ${group.title}`} loading="lazy" />
              </a>
              {group.children.length > 1 && (
                <small>
                  {covers(proof).length} of {group.children.length} tasks
                </small>
              )}
              {!readOnly && (
                <button type="button" onClick={() => void remove(proof)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly &&
        (adding ? (
          <AddForm group={group} playerId={playerId!} onDone={() => setAdding(false)} />
        ) : (
          <button type="button" onClick={() => setAdding(true)}>
            Add proof
          </button>
        ))}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
