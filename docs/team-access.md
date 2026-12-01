# Team access

An owner manages invitations in **Settings → Workspace access**. Choose the person's access level before inviting them.

| Access level | What the person can use |
| --- | --- |
| Owner | Shared operator workspace, bookings, settings, invitations, erasure and backup. |
| API administrator | **API access** for credentials and connected apps. The authenticated API also allows host partition administration and move-in. Workspace settings, the operator booking list, booking CSVs, full backups, erasure and role changes stay owner-only. |

Use **API administrator** for a trusted integration maintainer. They can issue scoped credentials, including credentials that read or change bookings when granted those actions. Host-scoped API access is a separate decision. The role does not provide a reception or practitioner view of the booking diary.

## Invite and sign in

1. As owner, enter the person's own email, choose **API administrator**, and select **Invite operator**.
2. On a hosted installation, the person opens their invitation and confirms sign-in. If needed, they can request a new link from `/signin` while the installation's email sender is working.
3. In local `rer dev`, use the private `RER_OPEN` link on the same computer to enter the checkout. Return to `/signin` in that browser and select the invited email in the local account picker. Mail is suppressed. The local entry link is a checkout credential and must stay private.
4. The API administrator lands on `/app/api-access`. **Create API access** lets them choose the actions, host scope and expiry. For an integration that only reads bookings, choose **Read bookings** and store the one-time value in the integration's secret store.

After a restore, people sign in again. Credentials and authorizations must be reissued. To end access, the owner can remove the operator from **Workspace access**. See [API credentials and connected apps](API-CREDENTIALS.md) for grant and revocation behavior.

See [Backups and export](backups.md) for archive access and what is restored.
