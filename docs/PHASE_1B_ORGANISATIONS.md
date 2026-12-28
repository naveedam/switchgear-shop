# Phase 1b — Organisations, members, roles and permissions

Additive only. `companies.id = auth.uid()` keeps working everywhere; existing policies are unchanged.

## Model
| Table | Purpose |
|---|---|
| `organisations` | One per company (same id). Types: platform, supplier, buyer, contractor, developer, fm, interior, resident_household. Kept in sync from `companies` by trigger; a buyer re-typed to developer/fm/etc. keeps its new type. |
| `permissions`, `roles`, `role_permissions` | Data-driven RBAC. 20 permissions, 14 roles, each role limited to the organisation types it makes sense for. |
| `organisation_members` | Many users per organisation, many organisations per user. Each company's user is its owner. A "Platform" organisation (`…0000f0`) holds all active `admin_users`. |
| `scope_grants` | Limits a member to particular projects / sites / buildings / communities. No grants of a type = whole organisation. |
| `organisation_invitations` | Email invitations (14 days) with role and scopes. Accepting requires signing in with the invited email. |
| `org_audit_log` | Invites, joins, role changes, removals, scope changes. |
| `supplier_bank_accounts` | Copy of bank details, readable only by members with `billing.manage` and platform admins. Legacy copy stays in sync with `companies`. |
| `projects.organisation_id` | Every project linked to its buyer's organisation. |

## Functions (call from the app with `supabase.rpc`)
- `my_organisations()` — organisations, role and permissions of the signed-in user.
- `has_permission(org, 'rfq.create')`, `is_org_member(org)`, `has_scope(org, 'project', id)` — use in RLS and UI.
- `invite_member(org, email, role, scopes)`, `accept_invitation(token)`, `change_member_role(member, role)`,
  `remove_member(member)`, `set_member_scopes(member, 'project', ids[])`.

Rules enforced in the database: only `members.manage` can invite or change; only owners can grant/demote owners;
an organisation always keeps one owner; roles must fit the organisation type; members/scopes/invitations
cannot be written directly from the browser.

## Projects
Extra (additive) policies let team members view/edit their organisation's projects within their scope.
Creating a project for an organisation needs `projects.manage` there.

## Not changed yet (next increments)
- `companies` still holds bank columns; the app will switch to `supplier_bank_accounts` in the Team/Billing UI,
  after which the old columns can be locked down.
- `project-documents` storage: app still stores public URLs. Moving to signed URLs needs a UI change first.

## Tested
Local Postgres 16 on top of Phase 1a: back-fill, invite → accept (wrong email refused), scope-limited engineer sees
only Tower A and cannot edit or invite, promotion to project manager + clearing scopes gives full access, last
owner can't be removed, role/org-type mismatch refused, outsiders see nothing and can't insert members, bank
details hidden from non-billing users, companies → organisations sync, check 10/10, undo, re-apply, run twice.
