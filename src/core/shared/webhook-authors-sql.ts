/** The operator behind each webhook. A webhook made through the API before Dial wrote this down is still known by the
 * answer kept for the credential that asked for it; `secretShown` is in no other kept answer. */
export const webhookAuthorsSql = `SELECT subject_id AS webhook_id,actor_id AS operator_id FROM api_credential_audit WHERE action='webhook_created'
  UNION SELECT json_extract(k.response_json,'$.id'),c.operator_id FROM api_request_keys k JOIN api_credentials c ON c.id=k.credential_id WHERE k.response_status=201 AND k.response_json LIKE '%"secretShown":false%'`;
