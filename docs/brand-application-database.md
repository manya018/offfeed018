# OFFFEED brand application database contract

## Supported audiences

Brand applications support exactly these audience keys:

- `her`
- `him`
- `home` (the LIVING collection)

The client form, authenticated server-function validator, and PostgreSQL
`brand_applications.audience` CHECK constraint must stay in sync.

## Required change procedure

When adding, renaming, or removing an audience:

1. Update the application form and server-side Zod validator.
2. Add a forward-only SQL migration that updates
   `brand_applications_audience_check`. Preserve the non-empty-array rule.
3. Update `.github/workflows/verify-brand-audience-schema.yml` if the
   supported audience contract changes.
4. Run the repository build and the audience parity workflow before merging.
5. Apply the SQL migration to the existing Lovable Cloud database and verify
   it there before asking brands to use the changed flow.

## Important deployment boundary

Merging a migration file into GitHub does **not** automatically apply it to
the managed Lovable Cloud database unless a separately verified migration
deployment mechanism is configured. The current audience workflow validates
repository source only; it does not connect to production or certify the live
database schema. Treat migration application and live-schema verification as
a required release step.

## Regression checks

The CI workflow fails if the canonical migration, form, or server validator
is missing, if the SQL constraint no longer permits all three supported
audiences, or if the non-empty-array condition is removed.
