# Default categories (LM-247)

Every newly registered account starts with nine ready-to-use categories, matching the
`is_default` column in the Prisma `categories` table:

| Category | Colour |
| --- | --- |
| Personal | `#6366f1` |
| Family | `#f43f5e` |
| Friends | `#ec4899` |
| Travel | `#0ea5e9` |
| Education | `#8b5cf6` |
| Work | `#14b8a6` |
| Ideas | `#f59e0b` |
| Goals | `#22c55e` |
| Important Events | `#ef4444` |

## Behaviour

- `auth.service.register()` calls `seedDefaultCategories(user.id)` after creating the user, so a
  new account has the defaults immediately on its first `/api/categories` request.
- Seeded rows carry `isDefault: true`; categories created through `POST /api/categories` do not
  (the schema is `.strict()`, so clients cannot set the flag themselves).
- Seeding is **idempotent** and case-insensitive: an existing category with the same name is never
  overwritten or duplicated. Users can rename or delete defaults like any other category.
- Seeding a new account never touches another account's categories — all reads and writes are
  scoped by `userId`.

## Backfilling existing accounts

For accounts created before this feature:

```bash
npm run db:seed:categories -w @life-memory/backend
# or for a specific store file:
STORE_FILE=/path/to/db.json node backend/scripts/seed-default-categories.js
```

The script prints how many rows were created and is safe to re-run (second run creates 0).

## Tests

`npm test -w @life-memory/backend` includes `backend/test/default-categories.test.js`: registration
gets all nine defaults with `isDefault: true`, custom categories stay non-default, accounts are
isolated, and re-seeding skips existing names case-insensitively.
