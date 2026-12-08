import { useState, useSyncExternalStore, type ChangeEvent } from "react";
import { SCORING_MODES, isScoringMode } from "../../shared/scoring";
import { makeBackup, parseBackup } from "../../shared/transfer";
import type { ScoringMode } from "../../shared/types";
import { forgetPlayer, myStore, sync, useBoard, useMe, useMine } from "../app/context";
import type { SyncStatus } from "../app/sync";

const STATUS_TEXT: Record<SyncStatus, string> = {
  local: "Viewing only",
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Offline, will sync later",
  removed: "That player no longer exists",
  error: "Sync failed, retrying",
};

export function SyncBadge() {
  const status = useSyncExternalStore(sync.subscribe, sync.getStatus);
  const waiting = useMine(() => Object.keys(myStore.getPending()).length);
  const saveFailed = useMine(myStore.getSaveFailed);
  return (
    <p className={`sync ${status}`} role="status">
      {saveFailed ? "This browser could not save your progress" : STATUS_TEXT[status]}
      {waiting > 0 && status !== "syncing" && ` (${waiting} unsent)`}
    </p>
  );
}

export function Settings({ mode, onMode }: { mode: ScoringMode; onMode: (m: ScoringMode) => void }) {
  const { store, readOnly } = useBoard();
  const me = useMe();
  const [message, setMessage] = useState("");

  const switchPlayer = async () => {
    await sync.sync();
    const unsent = Object.keys(myStore.getPending()).length;
    if (unsent && !window.confirm(`${unsent} changes have not been saved yet. They are lost if you pick a different name. Switch anyway?`)) {
      return;
    }
    forgetPlayer();
  };

  const announce = async (wanted: boolean) => {
    const saved = await sync.setAnnounce(wanted);
    setMessage(saved ? "" : "Could not change that. Check your connection and try again.");
  };

  const exportFile = () => {
    const blob = new Blob([JSON.stringify(makeBackup(store.getValues()), null, 2)], {
      type: "application/json",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `totus-progress-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const { values, skipped } = parseBackup(JSON.parse(await file.text()));
      const count = Object.keys(values).length;
      if (window.confirm(`Replace your progress for ${count} tasks with the values in this file?`)) {
        store.importValues(values);
        setMessage(`Imported ${count} tasks${skipped ? `, skipped ${skipped} unrecognized` : ""}.`);
      }
    } catch {
      setMessage("That file is not a Totus progress backup.");
    }
    input.value = "";
  };

  return (
    <details className="settings">
      <summary>Settings and backup</summary>
      <label>
        Points calculation
        <select
          value={mode}
          onChange={(e) => isScoringMode(e.target.value) && onMode(e.target.value)}
        >
          {Object.entries(SCORING_MODES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button type="button" onClick={exportFile}>
          Export JSON
        </button>
        {!readOnly && (
          <label>
            Import JSON
            <input type="file" accept="application/json,.json" onChange={importFile} />
          </label>
        )}
      </div>
      {me && (
        <>
          <label>
            <input
              type="checkbox"
              checked={me.announce}
              onChange={(e) => void announce(e.target.checked)}
            />
            Post my milestones to Discord (leave off while ticking what you have already done)
          </label>
          <div className="row">
            <span>You are {me.name}.</span>
            <button type="button" onClick={() => void switchPlayer()}>
              Not you? Switch
            </button>
          </div>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
