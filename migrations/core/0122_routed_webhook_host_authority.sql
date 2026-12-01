-- Polls and matched routing submissions follow their event's host partition.
DROP TRIGGER webhook_poll_created;
DROP TRIGGER webhook_poll_closed;
DROP TRIGGER webhook_poll_voted;
DROP TRIGGER webhook_routing_submitted;

CREATE TRIGGER webhook_poll_created AFTER INSERT ON meeting_polls BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,'poll:' || NEW.id || ':created','poll.created.v1',NULL,
 json_object('id','poll:' || NEW.id || ':created','type','poll.created.v1','occurredAt',NEW.created_at,'data',json(json_object('pollId',NEW.id,'eventTypeId',NEW.event_type_id))),
 NEW.created_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.created_at,'+24 hours'),NEW.created_at,NEW.created_at
 FROM webhook_subscriptions s
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='poll.created.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=(SELECT host_id FROM event_api_host_ownership WHERE id=NEW.event_type_id)) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=NEW.event_type_id))))
 AND (1);
END;

CREATE TRIGGER webhook_poll_closed AFTER UPDATE OF state ON meeting_polls WHEN NEW.state='closed' AND OLD.state<>'closed' BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,'poll:' || NEW.id || ':closed','poll.closed.v1',NULL,
 json_object('id','poll:' || NEW.id || ':closed','type','poll.closed.v1','occurredAt',NEW.updated_at,'data',json(json_object('pollId',NEW.id,'eventTypeId',NEW.event_type_id))),
 NEW.updated_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at,'+24 hours'),NEW.updated_at,NEW.updated_at
 FROM webhook_subscriptions s
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='poll.closed.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=(SELECT host_id FROM event_api_host_ownership WHERE id=NEW.event_type_id)) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=NEW.event_type_id))))
 AND (1);
END;

CREATE TRIGGER webhook_poll_voted AFTER UPDATE OF revision ON poll_participants WHEN NEW.revision>OLD.revision BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,'vote:' || NEW.id || ':' || NEW.revision,'poll.voted.v1',NULL,
 json_object('id','vote:' || NEW.id || ':' || NEW.revision,'type','poll.voted.v1','occurredAt',NEW.updated_at,'data',json(json_object('pollId',NEW.poll_id,'revision',NEW.revision))),
 NEW.updated_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at,'+24 hours'),NEW.updated_at,NEW.updated_at
 FROM webhook_subscriptions s JOIN meeting_polls p ON p.id=NEW.poll_id
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='poll.voted.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=(SELECT host_id FROM event_api_host_ownership WHERE id=p.event_type_id)) OR (s.scope='team' AND (s.scope_id=NULL OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=p.event_type_id))))
 AND (1);
END;

CREATE TRIGGER webhook_routing_submitted AFTER INSERT ON routing_submissions BEGIN
INSERT OR IGNORE INTO webhook_deliveries(id,subscription_id,event_id,event_type,booking_id,body_json,next_attempt_at,retry_until,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.id,NEW.id,'routing.submitted.v1',NULL,
 json_object('id',NEW.id,'type','routing.submitted.v1','occurredAt',NEW.created_at,'data',json(json_object('submissionId',NEW.id,'formId',NEW.form_id,'ruleId',NEW.rule_id,'eventTypeId',NEW.event_type_id,'state',NEW.state))),
 NEW.created_at,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.created_at,'+24 hours'),NEW.created_at,NEW.created_at
 FROM webhook_subscriptions s
 WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(s.events_json) WHERE value='routing.submitted.v1')
 AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=CASE WHEN NEW.event_type_id IS NULL THEN NEW.host_id ELSE (SELECT host_id FROM event_api_host_ownership WHERE id=NEW.event_type_id) END) OR (s.scope='team' AND (s.scope_id=NEW.team_id OR EXISTS(SELECT 1 FROM team_event_types te WHERE te.team_id=s.scope_id AND te.event_type_id=NEW.event_type_id))))
 AND (1);
END;
