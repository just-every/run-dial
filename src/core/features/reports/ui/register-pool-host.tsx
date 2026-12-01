import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Select, noticeClassName } from "../../../app/ui/primitives";

export function RegisterPoolHost({ people, onRegistered }: {
  people: Array<{ id: string; name: string }>;
  onRegistered(): void;
}) {
  const [operatorId, setOperatorId] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      const response = await api.api.app["api-hosts"].$post({ json: { operatorId } });
      if (!response.ok) throw new Error(await errorMessage(response));
      setOperatorId("");
      onRegistered();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The host could not be registered.");
    } finally {
      setWorking(false);
    }
  }

  return <form onSubmit={register}>
    <fieldset disabled={working} className="flex flex-wrap items-end gap-3">
      <label className="grid gap-2 text-sm font-semibold">Workspace operator
        <Select required value={operatorId} onChange={event => setOperatorId(event.currentTarget.value)}>
          <option value="">Choose an active operator</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </Select>
      </label>
      <Button variant="secondary" type="submit" disabled={!operatorId}>Register host</Button>
    </fieldset>
    {error ? <p role="alert" className={noticeClassName("error", "mt-3")}>{error}</p> : null}
  </form>;
}
