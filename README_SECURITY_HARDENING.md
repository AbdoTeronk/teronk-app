# Teronk v47 Hardened

Run the full CI pipeline before production:

- `npm ci`
- `npm run typecheck`
- `npm run lint`
- `npm run test:guards`
- `npm run test:rules`
- `npm run build`
- `npm run test:e2e`

Also run real staging payment/webhook tests and the backup/restore drill.
