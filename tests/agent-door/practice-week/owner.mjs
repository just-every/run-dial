// The owner's part of the practice: what waits for them, their answers, and the lasting yeses they gave.
import assert from "node:assert/strict";

export function ownerDesk({ call, runtime, say }) {
  const page = async (path, body) => {
    const response = await runtime.api(`/agents/api/${path}`, body ? { method: "POST", body: JSON.stringify(body) } : {});
    return { status: response.status, ...await response.json() };
  };
  const standing = async () => (await page("standing")).standing.filter(row => !row.revoked_at);
  /** The agent asks for something that waits for the owner, who then reads it. */
  const asked = async (tool, args) => {
    const { answer } = await call(tool, args), held = answer.result?._meta?.["com.runeditrun/approval"];
    assert.ok(held, `${tool} waits for the owner: ${JSON.stringify(answer.result ?? answer.body)}`);
    const { approval } = await page(`approvals/${held.id}`);
    say(`The owner reads: ${JSON.stringify(approval.summary.items)}\n${approval.summary.text}`);
    const decide = async (action, more) => {
      const answered = await page(`approvals/${held.id}/${action}`, { revision: approval.revision, summary_sha256: approval.summary_sha256, ...more });
      return answered.approval ?? (await page(`approvals/${held.id}`)).approval;
    };
    return { ...approval, yes: yes => decide("approve", { yes }), no: () => decide("reject") };
  };
  return {
    asked, standing,
    waits: () => runtime.db.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE state='pending'").first("n"),
    async takeBack(surface) {
      const row = (await standing()).find(given => given.surface === surface);
      assert.equal((await page(`standing/${row.id}/take-back`, {})).status, 200);
    },
  };
}
