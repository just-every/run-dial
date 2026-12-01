export const teamHandlePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const maxTeamHandleLength = 80;

export function validTeamHandle(value: string) {
  return value.length <= maxTeamHandleLength && teamHandlePattern.test(value);
}
