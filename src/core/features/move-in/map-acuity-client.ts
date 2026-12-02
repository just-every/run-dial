import { foldEmail } from '../erasure';
import { stableId, type Accounting, type NativeValue } from './model';
import { validAcuityEmail, type AcuityClient } from './providers/acuity';

export function mapAcuityClient(client: AcuityClient, sourceId: string, claimed: Set<string>, asOf: string) {
  const email = foldEmail(client.email);
  const accounting: Accounting[] = [];
  const report = (outcome: Accounting['outcome'], reason: string) =>
    accounting.push({kind:'clients', sourceId, name:'Acuity client', outcome, reason});
  if (!validAcuityEmail(client.email) || !client.name.trim() || client.name.length > 160) {
    report('rejected','A client requires a valid email and a name of at most 160 characters.');
    return {accounting};
  }
  if (claimed.has(email)) {
    report('skipped','This email already has a Dial client or appeared in an earlier row. The existing record is retained.');
    return {accounting};
  }
  const id = stableId(sourceId);
  const tables: NativeValue['tables'] = {
    client_profiles:[{id, email, name:client.name, phone:client.phone || null, revision:0, created_at:asOf, updated_at:asOf}],
    client_aliases:[{email, client_id:id, created_at:asOf, updated_at:asOf}],
    client_notes:[],
    client_fields:[],
  };
  if (client.notes.length > 5000) {
    accounting.push({kind:'settings', sourceId, name:'Client notes', outcome:'skipped', reason:'The source note exceeds 5000 characters.'});
  } else if (client.notes) {
    tables.client_notes.push({id:stableId(`${sourceId}:note`), client_id:id, body:client.notes, operator_id:'acuity-import', created_at:asOf, updated_at:asOf});
  }
  if (client.email !== email) {
    accounting.push({kind:'settings', sourceId, name:'Client email', outcome:'changed', reason:'Dial uses its case-insensitive canonical email for client identity.'});
  }
  const mapped = /^(?:(?:client )?(?:name|first name|last name|email(?: address)?|phone(?: number)?|notes)|days since last appointment)$/iu;
  for (const [header, value] of Object.entries(client.original)) {
    if (value && (!mapped.test(header.trim()) || /^days since last appointment$/iu.test(header.trim()))) {
      accounting.push({kind:'settings', sourceId, name:header, outcome:'skipped', reason:'No matching client field. Relative appointment age is calculated from imported booking history.'});
    }
  }
  report('imported','Client record retained without creating an account or sending anything.');
  claimed.add(email);
  return {accounting,value:{tables} as NativeValue};
}
