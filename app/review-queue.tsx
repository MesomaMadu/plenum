"use client";
import { useState } from "react";
import { workspaceFetch, type Session } from "@/lib/client";
import { chains, display, type Network } from "@/lib/networks";
type Queue = {
  revision: number;
  paused: boolean;
  frozen: string[];
  requests: { id: number; item: string; project: string; vendor: string; cents: number; prior: number; note: string }[];
};
export function ReviewQueue({session,n,id}:{session:Session;n:Network;id:string}) {
  const [owner, setOwner] = useState("");
  const [queue, setQueue] = useState<Queue>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function send(input:Record<string,unknown>) {
    setBusy(true);
    setMessage("");
    try {
      const res = await workspaceFetch(session,{
        method:"POST",headers:{"X-Plenum":"workspace","Content-Type":"application/json"},
        body:JSON.stringify({owner,...input}),
      },"/api/review",n);
      const data = await res.json();
      if (!res.ok) {
        setQueue(undefined);
        setMessage(data.error || "Reload the queue.");
      } else if (data.saved) {
        setQueue(undefined);
        setMessage("Decision recorded. Load the queue to check for other reviews.");
      } else setQueue(data);
    } catch {
      setQueue(undefined);
      setMessage("Connection interrupted. Load the queue before trying again.");
    } finally { setBusy(false); }
  }
  function actions(target:{address:string}|{id:number}) {
    if (!queue || queue.paused) return null;
    const supplier = "address" in target;
    return <form className="col" onSubmit={ev=>{
      ev.preventDefault();
      const note = String(new FormData(ev.currentTarget).get("note") || "").trim();
      if(!note) return;
      void send({action:supplier?"supplier":"purchase",...target,revision:queue.revision,note,
        approve:(ev.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="approve"});
    }}>
      <label>Decision note
        <input name="note" required maxLength={300} pattern={".*\\S.*"} placeholder={supplier?"How did you check the new address?":"Reason for your decision"}/>
      </label>
      <div className="two">
        <button disabled={busy} type="submit" value="reject" className="secondary">Reject</button>
        <button disabled={busy} type="submit" value="approve" className="primary">{supplier?"Verify address":"Approve purchase"}</button>
      </div>
    </form>;
  }
  return <>
    <section className="card-live col">
      <h2>Your review ID</h2>
      <p>Share this {chains[n].label} ID with your teammate. The owner adds the reviewer’s ID under Edit policy. The reviewer enters the owner’s ID in the review queue.</p>
      <code>{id}</code>
      <button className="secondary" onClick={()=>void navigator.clipboard.writeText(id).then(()=>setMessage("ID copied."),()=>setMessage("Select the ID above and copy it."))}>Copy my ID</button>
    </section>
    <section className="card-live col">
      <h2>Review for a teammate</h2>
      <label>Workspace owner’s ID
        <input value={owner} disabled={busy} onChange={e=>{setOwner(e.target.value.trim().toLowerCase());setQueue(undefined);setMessage("");}} placeholder="Paste the owner’s review ID" />
      </label>
      <button className="secondary" disabled={busy || owner===id || !/^[a-f0-9]{64}$/.test(owner)} onClick={()=>void send({action:"list"})}>{busy?"Checking…":"Load review queue"}</button>
      <p role="status">{owner===id?"A different account must review your workspace.":message}</p>
      {queue?.paused?<p>Reviews are paused.</p>:queue&&!queue.frozen.length&&!queue.requests.length?<p>No pending reviews.</p>:null}
      {queue?.frozen.map(address=><div className="line-live col" key={address+queue.revision}>
        <strong>Frozen recipient · {chains[n].label}</strong>
        <code>{address}</code>
        <p>Call the supplier on a previously known number and confirm the entire address. Verifying it updates policy and invalidates unpaid requests.</p>
        {actions({address})}
      </div>)}
      {queue?.requests.map(e=><div className="line-live col" key={e.id+"-"+queue.revision}>
        <strong>#{e.id} · {e.item} · {display(n,e.cents)}</strong>
        <p>{e.project} · Prior spending at submission {display(n,e.prior)}</p>
        <code>{e.vendor}</code><p>Owner’s note · {e.note}</p>
        {actions({id:e.id})}
      </div>)}
    </section>
  </>;
}
