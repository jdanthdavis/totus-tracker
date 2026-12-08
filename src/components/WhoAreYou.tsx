import { useState, type FormEvent } from "react";
import { NAME_PATTERN } from "../../shared/players";
import { pickPlayer, session, usePlayers } from "../app/context";

export function WhoAreYou() {
  const players = usePlayers();
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = name.trim();
    if (!NAME_PATTERN.test(wanted)) {
      setMessage("Use up to 24 letters, digits, spaces, hyphens or underscores.");
      return;
    }
    const result = await session.addPlayer(wanted);
    if ("error" in result) {
      setMessage(result.error);
      return;
    }
    pickPlayer(result.id);
    await session.loadPlayers();
  };

  return (
    <section className="who">
      <h2>Who are you?</h2>
      <p className="note">Pick your name to tick off your own list. This browser remembers it.</p>
      <div className="row">
        {players?.map((p) => (
          <button key={p.id} type="button" onClick={() => pickPlayer(p.id)}>
            {p.name}
          </button>
        ))}
        {!players && <span>Loading players…</span>}
      </div>
      <form className="row" onSubmit={add}>
        <input
          type="text"
          maxLength={24}
          placeholder="Not listed? Your name"
          aria-label="New player name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit">Add me</button>
      </form>
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
