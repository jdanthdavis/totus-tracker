/** The state and controls shared by every place a screenshot can be added. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import { MAX_NUMBER } from "../../shared/rules";
import type { Group, Task } from "../../shared/types";
import { proofs, useBoard } from "../app/context";
import { buildClaims, initialPicks } from "../app/claims";
import { shrink } from "../app/proofs";

const images = (list: FileList | undefined | null) =>
  [...(list ?? [])].filter((f) => f.type.startsWith("image/"));

/** Mounted drop zones, newest last, so a pasted screenshot lands in only one. */
const pasteTargets: ((files: File[]) => void)[] = [];

export function useUpload(group: Group, only?: string) {
  const { store, playerId } = useBoard();
  const [files, setFiles] = useState<File[]>([]);
  const [picked, setPicked] = useState(() => initialPicks(group, store.getValues(), only));
  // XP levels and counts the image shows; blank means it does not show that one.
  const [levels, setLevels] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const add = useRef((more: File[]) => setFiles((now) => [...now, ...more])).current;
  const claims = buildClaims(group, picked, levels);

  /** Resolves to true once every file is stored. */
  const save = async () => {
    setBusy(true);
    setMessage("");
    let left = files;
    while (left.length) {
      let outcome;
      try {
        outcome = await proofs.upload(playerId!, group.id, claims, await shrink(left[0]));
      } catch {
        outcome = { error: `Could not read ${left[0].name} as an image` };
      }
      if ("error" in outcome) {
        // Keep what has not been sent, so Save can be tried again.
        setFiles(left);
        setMessage(outcome.error);
        setBusy(false);
        return false;
      }
      store.confirm(outcome.values);
      left = left.slice(1);
    }
    setFiles([]);
    setBusy(false);
    return true;
  };

  return {
    files,
    add,
    drop: (index: number) => setFiles(files.filter((_, i) => i !== index)),
    picked,
    toggle(id: string) {
      const next = new Set(picked);
      if (!next.delete(id)) next.add(id);
      setPicked(next);
    },
    pick: (ids: string[]) => setPicked(new Set(ids)),
    levels,
    setLevel: (id: string, level: string) => setLevels((now) => ({ ...now, [id]: level })),
    claims,
    busy,
    message,
    save,
    ready: !busy && files.length > 0 && claims.length > 0,
  };
}

export type Upload = ReturnType<typeof useUpload>;

/** What is about to be sent, so a wrong screenshot is caught before saving. */
function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <img src={url} alt="" /> : null;
}

export function DropZone({ upload, title }: { upload: Upload; title: string }) {
  const { add, files, busy } = upload;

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

  const dropped = (event: DragEvent) => {
    event.preventDefault();
    add(images(event.dataTransfer.files));
  };

  return (
    <div className="drop-zone" onDragOver={(e) => e.preventDefault()} onDrop={dropped}>
      <strong>Drop a screenshot here</strong>
      <span className="note">or press Ctrl+V to paste</span>
      <label className="file-button">
        Choose file
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          aria-label={`Screenshots for ${title}`}
          onChange={(e) => {
            add(images(e.target.files));
            e.target.value = "";
          }}
        />
      </label>
      {files.length > 0 && (
        <ul className="chosen">
          {files.map((file, i) => (
            <li key={i}>
              <Preview file={file} />
              <span>{file.name}</span>
              <button type="button" disabled={busy} onClick={() => upload.drop(i)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What level or count the screenshot shows. Nothing for checkboxes. */
export function LevelInput({ task, upload }: { task: Task; upload: Upload }) {
  const value = upload.levels[task.id] ?? "";
  if (task.type === "dropdown") {
    return (
      <select value={value} onChange={(e) => upload.setLevel(task.id, e.target.value)}>
        <option value="">Not shown</option>
        {task.options.slice(1).map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    );
  }
  if (task.type === "number") {
    return (
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_NUMBER}
        step={1}
        placeholder="Count shown"
        value={value}
        onChange={(e) => upload.setLevel(task.id, e.target.value)}
      />
    );
  }
  return null;
}
