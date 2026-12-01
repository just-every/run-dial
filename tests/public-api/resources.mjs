import assert from "node:assert/strict";

export async function resourceJourney({call,json,issue,fixture,week,profile,db}) {
  const manager=await issue(["event-types:manage","bookings:read","routing:manage","webhooks:manage"]);
  const options={secret:manager.secret};
  assert.equal((await json("/api/v1/hosts",options)).data[0].id,profile.id);
  assert.ok((await json("/api/v1/event-types",options)).data.some(row=>row.id===fixture.eventId));
  const editor=await issue(["event-types:manage"]),editOptions={secret:editor.secret};
  const windows=Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440}));
  const draft={slug:"synthetic-api-event",title:"Synthetic API event",description:"A native API-authored event.",durationMinutes:30,color:"#176b5a",locationType:"in_person",locationLabel:"Meeting room",locationValue:"Synthetic meeting room",listed:true,alternativeRequestsEnabled:false,slotIncrementMinutes:30,minimumNoticeMinutes:0,bookingHorizonDays:90,beforeBufferMinutes:0,afterBufferMinutes:0,hostDayBookingLimit:null,questions:[],availability:windows};
  const authored=await json("/api/v1/event-types",{...editOptions,key:"synthetic-dial-author-event",body:draft},201);
  assert.equal((await json(`/api/v1/event-types/${authored.id}`,editOptions)).title,draft.title);
  assert.equal((await call("/api/v1/bookings",editOptions)).status,403,"event configuration authority grants no booking data access");
  await json(`/api/v1/event-types/${authored.id}`,{...editOptions,key:"synthetic-dial-update-event",method:"PUT",body:{...draft,title:"Revised synthetic event"}});
  const published=await json(`/api/v1/event-types/${authored.id}/publish`,{...editOptions,key:"synthetic-dial-publish-event",body:{}});
  assert.equal(published.status,"published");
  const publicEvent=await json("/api/public/events/dial-host/synthetic-api-event");assert.equal(publicEvent.eventType.title,"Revised synthetic event");
  assert.equal((await json(`/api/v1/event-types/${authored.id}/disable`,{...editOptions,key:"synthetic-dial-disable-event",body:{}})).status,"disabled");
  assert.equal((await call("/api/public/events/dial-host/synthetic-api-event")).status,404);
  assert.equal((await json(`/api/v1/event-types/${authored.id}`,{...editOptions,key:"synthetic-dial-delete-event",method:"DELETE"})).deleted,true);
  const deletedAgain=await call(`/api/v1/event-types/${authored.id}`,{...editOptions,key:"synthetic-dial-delete-event",method:"DELETE"});assert.equal(deletedAgain.status,200);assert.equal(deletedAgain.headers.get("Idempotent-Replay"),"true");
  const team=await json("/api/v1/teams",{...options,key:"synthetic-dial-team-once",body:{name:"Synthetic Dial team",eventTypeIds:[fixture.eventId]}},201);
  assert.ok((await json("/api/v1/teams",options)).data.some(row=>row.id===team.id));
  const form=await json("/api/v1/routing-forms",{...options,key:"synthetic-dial-route-once",body:{title:"Synthetic Dial routing",questions:[{key:"purpose",label:"Purpose",required:true}],rules:[{id:"discussion",questionKey:"purpose",equals:"review",eventTypeId:fixture.eventId,teamId:team.id}],defaultMessage:"Please contact the host."}},201);
  assert.ok((await json("/api/v1/routing-forms",options)).data.some(row=>row.id===form.id));
  const {title,questions,rules,defaultMessage}=form;
  const attemptedPublication=await call("/api/v1/routing-forms",{...options,key:"synthetic-dial-hosted-route",body:{title,questions,rules,defaultMessage,hosted:{carryUtm:true}}});
  assert.equal(attemptedPublication.status,400,"machine routing creation preserves its existing form schema");
  assert.equal((await json("/api/v1/routing-forms",options)).data.filter(row=>row.title===title).length,1);
  const captures=async()=>({submissions:(await db.prepare("SELECT id FROM routing_submissions ORDER BY id").all()).results,capabilities:(await db.prepare("SELECT id FROM routing_capabilities ORDER BY id").all()).results});
  const before=JSON.stringify(await captures());
  assert.equal((await call("/api/v1/routing-submissions",{...options,key:"synthetic-dial-route-invalid",body:{formId:form.id,answers:{}}})).status,400);
  assert.equal(JSON.stringify(await captures())===before,true,"missing routing answers issue no capability or submission");
  const submitted=await json("/api/v1/routing-submissions",{...options,key:"synthetic-dial-submit-once",body:{formId:form.id,answers:{purpose:"review"}}},201);
  assert.equal(submitted.eventTypeId,fixture.eventId);assert.ok(submitted.bookingPath.startsWith("/book/"));
  const settled=JSON.stringify(await captures());
  const replay=await call("/api/v1/routing-submissions",{...options,key:"synthetic-dial-submit-once",body:{formId:form.id,answers:{purpose:"review"}}});
  assert.equal(replay.status,201);assert.equal(replay.headers.get("Idempotent-Replay"),"true");assert.deepEqual(await replay.json(),submitted);assert.equal(JSON.stringify(await captures())===settled,true);
  const outsider=await json("/api/v1/teams",{...options,key:"synthetic-dial-empty-team",body:{name:"Other synthetic team",eventTypeIds:[]}},201);
  const teamReader=await issue(["bookings:read"],{teamId:team.id}),otherReader=await issue(["bookings:read"],{teamId:outsider.id});
  const ownBookings=(await json("/api/v1/bookings",{secret:teamReader.secret})).data;assert.ok(ownBookings.length>0);
  assert.equal((await json(`/api/v1/bookings/${ownBookings[0].id}`,{secret:teamReader.secret})).id,ownBookings[0].id);
  const hidden=await call(`/api/v1/bookings/${ownBookings[0].id}`,{secret:otherReader.secret}),absent=await call("/api/v1/bookings/01K00000000000000000000999",{secret:otherReader.secret});
  assert.equal(hidden.status,404);assert.equal(absent.status,404);assert.equal((await hidden.json()).error.code,(await absent.json()).error.code);
  assert.deepEqual((await json("/api/v1/bookings",{secret:otherReader.secret})).data,[],"foreign team credentials read no bookings");
  const restricted=await issue(["routing:manage"],{teamId:outsider.id});
  const restrictedOptions={secret:restricted.secret};
  const unrouted=await json("/api/v1/routing-forms",{...options,key:"synthetic-dial-unscoped-form",body:{title:"Workspace-only form",questions,rules:[],defaultMessage}},201);
  assert.deepEqual((await json("/api/v1/routing-forms",restrictedOptions)).data,[]);
  assert.equal((await call("/api/v1/routing-submissions",{...restrictedOptions,key:"synthetic-dial-foreign-route",body:{formId:form.id,answers:{purpose:"review"}}})).status,404);
  assert.equal((await call("/api/v1/routing-submissions",{...restrictedOptions,key:"synthetic-dial-foreign-fallback",body:{formId:form.id,answers:{purpose:"unmatched"}}})).status,404);
  assert.equal((await call("/api/v1/routing-submissions",{...restrictedOptions,key:"synthetic-dial-unscoped-fallback",body:{formId:unrouted.id,answers:{purpose:"unmatched"}}})).status,404);
  assert.equal((await call("/api/v1/routing-forms",{...restrictedOptions,key:"synthetic-dial-unscoped-create",body:{title,questions,rules:[],defaultMessage}})).status,404);
  assert.equal(JSON.stringify(await captures())===settled,true,"foreign team submissions create nothing");
  assert.ok((await json("/api/v1/routing-submissions",options)).data.some(row=>row.id===submitted.submissionId));
  const teamRouter = await issue(["routing:manage"], { teamId: team.id });
  const teamRouting = { secret: teamRouter.secret };
  const conditional = {
    title: "Team intake", questions: [{ key: "purpose", label: "Purpose", required: true }], rules: [],
    fallback: { kind: "event", eventTypeId: fixture.eventId, teamId: team.id },
  };
  assert.equal((await call("/api/v1/routing-forms", {
    ...teamRouting, key: "synthetic-dial-route-foreign-fallback",
    body: { ...conditional, fallback: { ...conditional.fallback, teamId: outsider.id } },
  })).status, 404, "the fallback must lie within the caller's team scope");
  const teamForm = await json("/api/v1/routing-forms", { ...teamRouting, key: "synthetic-dial-conditional-team", body: conditional }, 201);
  assert.ok((await json("/api/v1/routing-forms", teamRouting)).data.some(row => row.id === teamForm.id));
  assert.deepEqual((await json("/api/v1/routing-forms", { secret: restricted.secret })).data, []);
  const fallbackSubmission = { formId: teamForm.id, answers: { purpose: "review" } };
  assert.equal((await call("/api/v1/routing-submissions", { secret: restricted.secret, key: "synthetic-dial-foreign-fallback", body: fallbackSubmission })).status, 404);
  assert.deepEqual(await captures(), JSON.parse(settled), "foreign fallback submission issues no authority");
  const fallbackResult = await json("/api/v1/routing-submissions", { ...teamRouting, key: "synthetic-dial-team-fallback", body: fallbackSubmission }, 201);
  assert.equal(fallbackResult.eventTypeId, fixture.eventId);
  assert.deepEqual((await json("/api/v1/routing-submissions", { secret: restricted.secret })).data, []);
  const day=new Date(week+"T00:00:00Z");
  const poll=await json("/api/v1/polls",{...options,key:"synthetic-dial-poll-once",body:{eventTypeId:fixture.eventId,title:"Synthetic Dial poll",participants:[{name:"Synthetic participant",email:`synthetic-dial-902${String.fromCharCode(64)}example.test`}],starts:[new Date(+day+3*86400000).toISOString(),new Date(+day+4*86400000).toISOString()],closesAt:new Date(+day+86400000).toISOString()}},201);
  assert.ok((await json("/api/v1/polls",options)).data.some(row=>row.id===poll.id));
  assert.equal((await json(`/api/v1/polls/${poll.id}`,options)).id,poll.id);
  assert.equal((await json(`/api/v1/polls/${poll.id}/close`,{...options,key:"synthetic-dial-close-poll",body:{}})).closed,true);
  const prior=(await db.prepare("SELECT id FROM webhook_subscriptions ORDER BY id").all()).results;
  assert.equal((await call("/api/v1/webhook-subscriptions",{...options,key:"synthetic-dial-private-hook",body:{endpoint:"https://127.0.0.1/private",events:["booking.created.v1"]}})).status,422);
  assert.deepEqual((await db.prepare("SELECT id FROM webhook_subscriptions ORDER BY id").all()).results,prior);
  const hookInput={endpoint:"https://receiver.synthetic.test/api-proof",events:["booking.created.v1"]};
  const hook=await json("/api/v1/webhook-subscriptions",{...options,key:"synthetic-dial-webhook-once",body:hookInput},201);assert.ok(hook.secret);
  const hookReplay=await json("/api/v1/webhook-subscriptions",{...options,key:"synthetic-dial-webhook-once",body:hookInput},201);assert.equal(hookReplay.id,hook.id);assert.equal(hookReplay.secret,undefined);
  assert.ok(!JSON.stringify(await json("/api/v1/webhook-subscriptions",options)).includes(hook.secret));
  assert.equal((await json(`/api/v1/webhook-subscriptions/${hook.id}`,{...options,key:"synthetic-dial-delete-hook",method:"DELETE"})).deleted,true);
  const repeatedDelete=await call(`/api/v1/webhook-subscriptions/${hook.id}`,{...options,key:"synthetic-dial-delete-hook",method:"DELETE"});assert.equal(repeatedDelete.status,200);assert.equal(repeatedDelete.headers.get("Idempotent-Replay"),"true");
}
