import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { kvs, Filter, FilterConditions as condition } from "@forge/kvs";
import { handle, ReviewError } from "./review";
const resolver = new Resolver();
const entityName = "payment-review";
const store = {
  async get(key) {
    return (await kvs.entity(entityName).get(key))?.details;
  },
  async commit(key, revision, details, claim) {
    const guard = (test) => ({
      entityName,
      conditions: new Filter().and("revision", test),
    });
    const tx = kvs.transact().set(
      key,
      {
        revision: details.revision,
        details: JSON.parse(JSON.stringify(details)),
      },
      guard(revision ? condition.equalTo(revision) : condition.notExists()),
    );
    for (const item of claim ? [claim].flat() : [])
      tx.set(
        item,
        { revision: 1, details: { issue: key } },
        guard(condition.notExists()),
      );
    await tx.execute();
  },
};
async function permissions(id) {
  const jira = api.asUser();
  const issue = await jira.requestJira(
    route`/rest/api/3/issue/${id}?fields=summary`,
  );
  if (!issue.ok || (await issue.json()).id !== id)
    throw new ReviewError("Issue access required.");
  const response = await jira.requestJira(
    route`/rest/api/3/mypermissions?issueId=${id}&permissions=BROWSE_PROJECTS,EDIT_ISSUES,ADMINISTER_PROJECTS`,
  );
  if (!response.ok) throw new ReviewError("Unable to verify Jira permissions.");
  const { permissions: p } = await response.json();
  return {
    read: p.BROWSE_PROJECTS?.havePermission === true,
    edit: p.EDIT_ISSUES?.havePermission === true,
    admin: p.ADMINISTER_PROJECTS?.havePermission === true,
  };
}
resolver.define("review", async ({ context, payload }) => {
  try {
    return await handle(context, payload, permissions, store);
  } catch (err) {
    return {
      error:
        err instanceof ReviewError
          ? err.message
          : "Review unavailable. Refresh and try again.",
    };
  }
});
export const handler = resolver.getDefinitions();

import { authenticate, sync } from "./sync";
export async function receive(req) {
  try {
    const payload = authenticate(req, process.env.PLENUM_SYNC_SECRET);
    const project = process.env.PLENUM_PROJECT_ID,
      type = process.env.PLENUM_ISSUE_TYPE_ID;
    if (!/^\d+$/.test(project) || !/^\d+$/.test(type)) throw Error();
    const result = await sync(payload, store, async (id) => {
      const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: {
            project: { id: project },
            issuetype: { id: type },
            summary: "Review Plenum payment #" + id,
          },
        }),
      });
      if (!res.ok) throw Error();
      return res.json();
    });
    return {
      statusCode: 200,
      headers: { "Content-Type": ["application/json"] },
      body: JSON.stringify(result),
    };
  } catch {
    return { statusCode: 403, body: "Sync unavailable" };
  }
}
