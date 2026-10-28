# Backup and rollback

- The uploaded/original project ZIP is unchanged. Keep it in a separate folder.
- Use this ZIP as a separate working copy and test it before replacing any local project.
- To roll back source changes, stop the dev server and restore the original project folder from your untouched ZIP or backup.
- No database migration was executed while preparing this archive.
- If the category migration is later applied, do not drop the `categories` or `sf_category_seller_access` tables as a rollback shortcut. First inspect whether categories or assignments have been created since migration. A rollback should disable new admin UI/API usage and preserve records until a reviewed data plan is approved.
- Never roll back by deleting orders, customers, products, addresses, or payment records.
