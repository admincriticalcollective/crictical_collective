# Institution IP access

Institution access grants premium article access to authenticated Memberstack members while their request reaches Vercel from an active institution's approved public IP range. It does not create Memberstack accounts, grant a personal subscription, or authorize off-campus access.

## Data and activation

Apply the migration on the Neon `dev` branch:

```powershell
npm run db:migrate:institutions
```

The runner defaults to `dev`. For production, obtain the connection string from the Neon CLI for the `production` branch, verify its host matches that branch, then set `NEON_BRANCH=production` and `NEON_ALLOW_PRODUCTION_MIGRATION=true` for that one invocation. Never change only the branch label while retaining a dev connection URL.

The migration creates `institutions` and `institution_ip_ranges`, and seeds three inactive demo institutions using reserved documentation-only IP ranges. These rows cannot grant access. Replace the demo names and ranges with institution-provided public IPv4/IPv6 CIDRs before activation. Set `status = 'active'` only after confirming the contract dates and public ranges. Set a future `valid_until` for time-bounded agreements; `suspended` immediately disables access.

Do not use the example CIDRs for a real institution. Obtain and verify ranges with the institution's network administrator. This first version manages institution records through the Neon `dev` database workflow; it does not expose a public admin API or purchasing page.

## Request verification

`/api/article` and `/api/me` combine individual Chargebee/HDFC access with institution access. Institutional access requires a valid Memberstack login and a match from the Vercel-provided `x-forwarded-for` header against an enabled CIDR on an active, in-date institution. The IP is not accepted from request JSON, query parameters, or browser storage. Vercel documents that it overwrites `x-forwarded-for` to prevent IP spoofing; verify the observed client IP if an upstream proxy is introduced.

HDFC checkout and the personal billing portal remain unchanged. Institution invoicing, self-service purchasing, and administrative UI are not part of this implementation.